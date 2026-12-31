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
import {
  expandInPage,
  matchInPage,
  readStylesheet,
  selectorsFor,
  walkCascades,
} from './accounting-cascade.mjs';
import { sha256 } from './build.mjs';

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
      if (e.matches('li')) styles['::marker'] = read(e, '::marker');
      if (getComputedStyle(e, '::after').content !== 'none')
        styles['::after'] = read(e, '::after');
      return {
        tag: e.localName,
        id: e.getAttribute('data-testid'),
        box: [r.left, r.top, r.width, r.height],
        styles,
      };
    });
}

const nameOf = (e, i) => (e.id ? `${e.tag}[${e.id}]` : `${e.tag}#${i}`);

const files = new Map();
/** `value` with the bytes of each image instead of its address. */
async function withoutAddresses(value) {
  let out = value;
  for (const [text, , url] of value.matchAll(/url\((["'])(http[^"']+)\1\)/g)) {
    if (!files.has(url)) {
      const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
      files.set(url, `url(${sha256(bytes).slice(0, 16)})`);
    }
    out = out.replace(text, files.get(url));
  }
  return out;
}

/** Every element of a page, for compareElements. */
export const elementsOf = (page) => page.evaluate(snapshotInPage);

/**
 * Boxes (sameBoxAsReference) and computed styles (computedUnchanged) of two
 * lists of elementsOf. The servers of both pages still answer.
 */
export async function compareElements(a, b) {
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
  for (const [i, e] of a.entries()) {
    if (e.box.some((v, k) => Math.abs(v - b[i].box[k]) > TOLERANCE))
      boxes.push({
        element: nameOf(e, i),
        reference: e.box,
        migrated: b[i].box,
      });
    for (const [pseudo, values] of Object.entries(e.styles))
      for (const [property, value] of Object.entries(values)) {
        const other = b[i].styles[pseudo]?.[property];
        if (
          other !== value &&
          (other == null ||
            (await withoutAddresses(other)) !== (await withoutAddresses(value)))
        )
          styles.push({
            element: `${nameOf(e, i)}${pseudo}`,
            property,
            reference: value,
            migrated: other ?? null,
          });
      }
  }
  return { elements: a.length, structure: 'same', boxes, styles };
}

// ---------------------------------------------------------------------------
// forcedColorsVisible: with forced colors, the boundary of the target (its
// border box grown by 8px, without its content box) must be painted. A target
// without border and padding, such as a table row or an icon, has no boundary
// but what it paints: there the whole box counts. The counterfactual is the
// same page with the target hidden.

export async function forcedColorsBoundary(page, target) {
  const { box, inner } = await page.evaluate((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`);
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    const px = (side) =>
      parseFloat(s[`border${side}Width`]) + parseFloat(s[`padding${side}`]);
    const edges = ['Left', 'Top', 'Right', 'Bottom'].some((s) => px(s) > 0);
    return {
      box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      inner: edges && {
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
  return counterfactualPixels(shotA, shotB, clip, [
    { outer, inner: inner || { left: 0, top: 0, right: -1, bottom: -1 } },
  ]);
}

export const boundaryVisible = (pixels) => pixels >= INDICATOR_MIN_PIXELS;

// ---------------------------------------------------------------------------
// ORC-CSS: the winning declaration of every longhand on every element, in
// every state and under every set of media conditions of the two stylesheets.

/**
 * `different` holds the longhands of the reference that the migrated page does
 * not declare, or declares with another value; `extra` the ones that only the
 * migrated page declares. `css` has the text of a stylesheet, `assets` gives
 * the bytes of an address in it.
 */
export async function compareCascade(reference, migrated) {
  const read = async ({ page, css, assets }) => {
    const sheet = readStylesheet(css, assets);
    return {
      sheet,
      page: await page.evaluate(matchInPage, selectorsFor(sheet.rules)),
    };
  };
  const different = new Map();
  const extra = new Map();
  const conditions = new Set();
  const note = (map, row, under) => {
    const key = JSON.stringify(row);
    // The first set has the fewest conditions for that value.
    if (!(map.get(key)?.under.length <= under.length))
      map.set(key, { ...row, under });
  };
  const a = await read(reference);
  await walkCascades({
    reference: a,
    migrated: await read(migrated),
    expandAll: (pairs) => reference.page.evaluate(expandInPage, pairs),
    visit({ name: element, under, want, got }) {
      under.forEach((condition) => conditions.add(condition));
      for (const [property, { value }] of want) {
        const other = got.get(property)?.value ?? null;
        if (other !== value)
          note(
            different,
            { element, property, reference: value, migrated: other },
            under,
          );
      }
      for (const [property, { value }] of got)
        if (!want.has(property))
          note(extra, { element, property, migrated: value }, under);
    },
  });
  return {
    conditions: [...conditions].sort(),
    elements: a.page.elements.length,
    different: [...different.values()],
    extra: [...extra.values()],
  };
}
