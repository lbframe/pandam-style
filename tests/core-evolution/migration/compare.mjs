/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Comparisons of a migrated page with its reference page: screenshots, boxes
// and computed styles of every element, and the cascade of both stylesheets.
// The corpus assertions are not judged here: check-references.mjs measures
// them and reference-judge.mjs gives their verdict.

import { counterfactualPixels, decodePng } from '../check-references.mjs';
import { INDICATOR_MIN_PIXELS, TOLERANCE } from '../reference-judge.mjs';

export const SHOT = Object.freeze({ animations: 'disabled', caret: 'hide' });

/** Pixels that differ in any channel, by any amount. */
export function differentPixels(shotA, shotB) {
  const a = decodePng(shotA);
  const b = decodePng(shotB);
  if (a.width !== b.width || a.height !== b.height)
    return { different: null, total: a.width * a.height, reason: 'size' };
  let different = 0;
  for (let i = 0; i < a.width * a.height; i++)
    for (let k = 0; k < 3; k++)
      if (a.pixels[i * a.channels + k] !== b.pixels[i * b.channels + k]) {
        different += 1;
        break;
      }
  return { different, total: a.width * a.height };
}

// ---------------------------------------------------------------------------
// In the page: every element with its box and its whole computed style.

function snapshotInPage() {
  // The name of a keyframes rule is compared through its frames.
  const frames = new Map();
  for (const sheet of document.styleSheets)
    for (const rule of sheet.cssRules)
      if (rule instanceof CSSKeyframesRule)
        frames.set(
          rule.name,
          [...rule.cssRules].map(
            (r) =>
              `${r.keyText}{${r.style.cssText.replace(
                /var\((--[\w-]+)\)/g,
                (_, name) =>
                  getComputedStyle(document.documentElement).getPropertyValue(
                    name,
                  ),
              )}}`,
          ),
        );
  const read = (e, pseudo) => {
    const style = getComputedStyle(e, pseudo);
    const out = {};
    for (const property of style) {
      if (property.startsWith('--')) continue;
      const value = style.getPropertyValue(property);
      out[property] =
        property === 'animation-name' && frames.has(value)
          ? JSON.stringify(frames.get(value))
          : value;
    }
    return out;
  };
  return [document.documentElement, ...document.body.querySelectorAll('*')]
    .toSpliced(1, 0, document.body)
    .map((e) => {
      const r = e.getBoundingClientRect();
      const styles = { '': read(e, null) };
      if (e.matches('input, textarea'))
        styles['::placeholder'] = read(e, '::placeholder');
      if (e.matches('input[type=file]'))
        styles['::file-selector-button'] = read(e, '::file-selector-button');
      return {
        tag: e.localName,
        id: e.getAttribute('data-testid'),
        box: [r.left, r.top, r.width, r.height],
        styles,
      };
    });
}

const nameOf = (e, i) => (e.id ? `${e.tag}[${e.id}]` : `${e.tag}#${i}`);

/** Boxes (sameBoxAsReference) and computed styles (computedUnchanged). */
export async function compareElements(reference, migrated) {
  const [a, b] = await Promise.all(
    [reference, migrated].map((p) => p.evaluate(snapshotInPage)),
  );
  if (
    JSON.stringify(a.map((e) => [e.tag, e.id])) !==
    JSON.stringify(b.map((e) => [e.tag, e.id]))
  )
    return {
      elements: a.length,
      structure: 'different',
      boxes: [],
      styles: [],
    };
  const boxes = [];
  const styles = [];
  a.forEach((e, i) => {
    if (e.box.some((v, k) => Math.abs(v - b[i].box[k]) > TOLERANCE))
      boxes.push({
        element: nameOf(e, i),
        reference: e.box,
        migrated: b[i].box,
      });
    for (const [pseudo, values] of Object.entries(e.styles))
      for (const [property, value] of Object.entries(values)) {
        const other = b[i].styles[pseudo]?.[property];
        if (other !== value)
          styles.push({
            element: `${nameOf(e, i)}${pseudo}`,
            property,
            reference: value,
            migrated: other ?? null,
          });
      }
  });
  return { elements: a.length, structure: 'same', boxes, styles };
}

// ---------------------------------------------------------------------------
// forcedColorsVisible: with forced colors, the boundary of the target (its
// border box grown by 8px, without its content box) must be painted. The
// counterfactual is the same page with the target hidden.

export async function forcedColorsBoundary(page, target) {
  const { box, inner } = await page.evaluate((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`);
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    const px = (side) =>
      parseFloat(s[`border${side}Width`]) + parseFloat(s[`padding${side}`]);
    return {
      box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      inner: {
        left: r.left + px('Left'),
        top: r.top + px('Top'),
        right: r.right - px('Right'),
        bottom: r.bottom - px('Bottom'),
      },
    };
  }, target);
  const outer = {
    left: box.left - 8,
    top: box.top - 8,
    right: box.right + 8,
    bottom: box.bottom + 8,
  };
  const x = Math.max(0, Math.floor(outer.left));
  const y = Math.max(0, Math.floor(outer.top));
  const clip = {
    x,
    y,
    width: Math.ceil(outer.right) - x,
    height: Math.ceil(outer.bottom) - y,
  };
  const shotA = await page.screenshot({ ...SHOT, clip });
  await page.evaluate((id) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `[data-testid="${id}"] { visibility: hidden !important; }`,
    );
    document.adoptedStyleSheets = [sheet];
  }, target);
  const shotB = await page.screenshot({ ...SHOT, clip });
  await page.evaluate(() => {
    document.adoptedStyleSheets = [];
  });
  return counterfactualPixels(shotA, shotB, clip, [{ outer, inner }]);
}

export const boundaryVisible = (pixels) => pixels >= INDICATOR_MIN_PIXELS;

// ---------------------------------------------------------------------------
// ORC-CSS: the winning declaration of every longhand on every element, in
// every combination of the media conditions and of :hover, :active and
// :focus-visible that the two stylesheets name.

function cascadeInPage(css) {
  // var() is substituted in the text: a shorthand that holds one has no
  // longhands in the CSSOM.
  const vars = new Map(
    [...css.matchAll(/(--[\w-]+):([^;}]*)/g)].map((m) => [m[1], m[2]]),
  );
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css.replace(/var\((--[\w-]+)\)/g, (_, n) => vars.get(n)));
  const DYNAMIC = /:(hover|active|focus-visible)(?![\w-])/g;
  const PSEUDO = /::[\w-]+/g;
  const split = (text) => {
    const out = [''];
    let depth = 0;
    for (const c of text) {
      if ('(['.includes(c)) depth += 1;
      if (')]'.includes(c)) depth -= 1;
      if (c === ',' && depth === 0) out.push('');
      else out[out.length - 1] += c;
    }
    return out.map((s) => s.trim());
  };
  // Specificity of the selectors of the two stylesheets: ids, then classes,
  // attributes and pseudo-classes, then types and pseudo-elements.
  const specificity = (selector) => {
    const total = [0, 0, 0];
    const rest = selector.replace(
      /:(not|is)\(((?:[^()]|\([^()]*\))*)\)/g,
      (_, _name, inner) => {
        const best = split(inner)
          .map(specificity)
          .sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2])[0];
        best.forEach((n, k) => (total[k] += n));
        return '';
      },
    );
    const count = (re, k, text) =>
      text.replace(re, () => {
        total[k] += 1;
        return ' ';
      });
    let text = count(/\[[^\]]*\]/g, 1, rest);
    text = count(PSEUDO, 2, text);
    text = count(/#(?:\\.|[\w-])+/g, 0, text);
    text = count(/\.(?:\\.|[\w-])+/g, 1, text);
    text = count(/:[\w-]+/g, 1, text);
    count(/[a-z][\w-]*/gi, 2, text);
    return total;
  };
  const frames = {};
  const rules = [];
  const walk = (list, media) => {
    for (const rule of list) {
      if (rule instanceof CSSMediaRule)
        walk(rule.cssRules, [...media, rule.conditionText]);
      else if (rule instanceof CSSKeyframesRule)
        frames[rule.name] = [...rule.cssRules]
          .map((r) => `${r.keyText}{${r.style.cssText}}`)
          .join('');
      else if (rule instanceof CSSStyleRule)
        for (const selector of split(rule.selectorText)) {
          const pseudo = selector.match(PSEUDO)?.[0] ?? '';
          const plain = selector.replace(PSEUDO, '').replace(DYNAMIC, '');
          rules.push({
            media,
            pseudo,
            dynamic: [...selector.matchAll(DYNAMIC)].map((m) => m[0]),
            matches: plain.trim() === '' ? '*' : plain,
            weight: specificity(selector),
            order: rules.length,
            style: Object.fromEntries(
              [...rule.style]
                .filter((p) => !p.startsWith('--'))
                .map((p) => [p, rule.style.getPropertyValue(p)]),
            ),
          });
        }
    }
  };
  walk(sheet.cssRules, []);
  // `initial` and the initial value itself are one value.
  const probe = document.createElement('ce-probe');
  const reset = new CSSStyleSheet();
  reset.replaceSync('ce-probe { all: initial }');
  document.adoptedStyleSheets = [reset];
  document.body.append(probe);
  const initial = Object.fromEntries(
    [...new Set(rules.flatMap((r) => Object.keys(r.style)))].map((p) => [
      p,
      getComputedStyle(probe).getPropertyValue(p),
    ]),
  );
  probe.remove();
  document.adoptedStyleSheets = [];
  const elements = [
    document.documentElement,
    document.body,
    ...document.body.querySelectorAll('*'),
  ];
  return elements.map((e, i) => ({
    name: e.getAttribute('data-testid')
      ? `${e.localName}[${e.getAttribute('data-testid')}]`
      : `${e.localName}#${i}`,
    rules: rules
      .filter((r) => e.matches(r.matches))
      .map(({ matches: _matches, ...r }) => ({
        ...r,
        style: Object.fromEntries(
          Object.entries(r.style).map(([p, v]) => [
            p,
            p === 'animation-name' && v in frames
              ? frames[v]
              : v === 'initial'
                ? initial[p]
                : v,
          ]),
        ),
      })),
  }));
}

// The reference pages are left-to-right and horizontal.
const PHYSICAL = [
  ['block-start', 'top'],
  ['block-end', 'bottom'],
  ['inline-start', 'left'],
  ['inline-end', 'right'],
];
function physical(property) {
  if (property === 'min-inline-size') return 'min-width';
  for (const [logical, side] of PHYSICAL) {
    if (property === `inset-${logical}`) return side;
    if (
      /^(margin|padding|border)-/.test(property) &&
      property.includes(logical)
    )
      return property.replace(logical, side);
  }
  return property;
}

const beats = (a, b) =>
  a.weight[0] - b.weight[0] ||
  a.weight[1] - b.weight[1] ||
  a.weight[2] - b.weight[2] ||
  a.order - b.order;

function winners(rules, active, pseudo) {
  const won = new Map();
  for (const rule of rules) {
    if (rule.pseudo !== pseudo) continue;
    if (![...rule.media, ...rule.dynamic].every((c) => active.has(c))) continue;
    for (const [property, value] of Object.entries(rule.style)) {
      const key = physical(property);
      const held = won.get(key);
      if (held == null || beats(rule, held.rule) >= 0)
        won.set(key, { rule, value });
    }
  }
  return won;
}

const media = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * Compares the cascade of the reference stylesheet with the one of `sheets`.
 * `different` holds the longhands of the reference that the migrated page
 * does not declare, or declares with another value; `extra` the longhands
 * that only the migrated page declares.
 */
export async function compareCascade(reference, referenceCss, migrated, css) {
  const [a, b] = await Promise.all([
    reference.evaluate(cascadeInPage, referenceCss),
    migrated.evaluate(cascadeInPage, css),
  ]);
  const conditions = [
    ...new Set(
      [...a, ...b].flatMap((e) =>
        e.rules.flatMap((r) => {
          r.media = r.media.map(media);
          return [...r.media, ...r.dynamic];
        }),
      ),
    ),
  ].sort();
  const different = new Map();
  const extra = new Map();
  for (let bits = 0; bits < 2 ** conditions.length; bits++) {
    const on = conditions.filter((_, k) => (bits >> k) & 1);
    const active = new Set(on);
    // A pressed element is also hovered.
    if (active.has(':active') && !active.has(':hover')) continue;
    a.forEach((e, i) => {
      const pseudos = new Set([...e.rules, ...b[i].rules].map((r) => r.pseudo));
      for (const pseudo of pseudos) {
        const want = winners(e.rules, active, pseudo);
        const got = winners(b[i].rules, active, pseudo);
        const note = (map, property, row) => {
          const key = `${e.name}${pseudo} ${property} ${row.reference} ${row.migrated}`;
          // The first combination has the fewest conditions for that value.
          const held = map.get(key);
          if (held == null || held.under.length > on.length)
            map.set(key, {
              element: `${e.name}${pseudo}`,
              property,
              ...row,
              under: on,
              combinations: (held?.combinations ?? 0) + 1,
            });
          else held.combinations += 1;
        };
        for (const [property, { value }] of want) {
          const other = got.get(property)?.value ?? null;
          if (other !== value)
            note(different, property, { reference: value, migrated: other });
        }
        for (const [property, { value }] of got)
          if (!want.has(property))
            note(extra, property, { reference: null, migrated: value });
      }
    });
  }
  return {
    conditions,
    elements: a.length,
    different: [...different.values()],
    extra: [...extra.values()],
  };
}
