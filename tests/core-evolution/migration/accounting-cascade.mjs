/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The cascade of one reference page and of its migrated page, declaration by
// declaration (CE-14.1). The browser matches selectors and expands values; the
// order, the media conditions, var() and the logical sides are resolved here.

import postcss from 'postcss';
import { sha256 } from './build.mjs';

const PSEUDO = /::[\w-]+/;
const DYNAMIC = /:(hover|active|focus-visible|visited)(?![\w-])/g;
const SCRIPTED = /:(hover|active|focus-visible|visited|checked)(?![\w-])/;

const flat = (text) => text.replace(/\s+/g, ' ').trim();

/** Ids, then classes, attributes and pseudo-classes, then types. */
export function specificity(selector) {
  const total = [0, 0, 0];
  const add = (weight) => weight.forEach((n, k) => (total[k] += n));
  const strongest = (inner) =>
    postcss.list
      .comma(inner)
      .map(specificity)
      .sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2])[0];
  let text = selector.replace(
    /:(not|is|has|where)\(((?:[^()]|\([^()]*\))*)\)/g,
    (_, name, inner) => {
      // `:where()` weighs nothing.
      if (name !== 'where') add(strongest(inner));
      return '';
    },
  );
  for (const [pattern, k] of [
    [/\[[^\]]*\]/g, 1],
    [/::[\w-]+/g, 2],
    [/:[\w-]+(\([^)]*\))?/g, 1],
    [/#(?:\\.|[\w-])+/g, 0],
    [/\.(?:\\.|[\w-])+/g, 1],
    [/[a-z][\w-]*/gi, 2],
  ])
    text = text.replace(pattern, () => {
      total[k] += 1;
      return ' ';
    });
  return total;
}

/**
 * The rules of a stylesheet, one for each selector, and its keyframes.
 * `readAsset` gives the bytes of a `url()`.
 */
export function readStylesheet(css, readAsset) {
  const rules = [];
  const frames = new Map();
  const declarations = [];
  postcss.parse(css).walkDecls((node) => {
    const rule = node.parent;
    const at = [];
    for (let n = rule.parent; n.type !== 'root'; n = n.parent) at.unshift(n);
    const strange = at.find((n) => !['media', 'keyframes'].includes(n.name));
    if (strange != null || node.important)
      throw new Error(`not read by the accounting: ${strange ?? node}`);
    const declaration = {
      index: declarations.length,
      property: node.prop,
      raw: flat(node.value),
      // An image is compared by its bytes, not by its address.
      value: flat(node.value).replace(
        /url\((["']?)([^"')]+)\1\)/g,
        (_, _quote, url) => `url("${sha256(readAsset(url)).slice(0, 16)}")`,
      ),
      line: node.source.start.line,
      selector: rule.selector,
    };
    declarations.push(declaration);
    const keyframes = at.find((n) => n.name === 'keyframes');
    if (keyframes != null) {
      declaration.frame = {
        name: keyframes.params,
        key: rule.selector.replace(/\bfrom\b/, '0%').replace(/\bto\b/, '100%'),
      };
      const list = frames.get(keyframes.params) ?? [];
      frames.set(keyframes.params, [...list, declaration]);
      return;
    }
    declaration.media = at.map((n) => flat(n.params));
    if (rule.ruleIds == null)
      rule.ruleIds = rule.selectors.map((selector) => {
        rules.push({
          index: rules.length,
          selector,
          media: declaration.media,
          pseudo: selector.match(PSEUDO)?.[0] ?? '',
          weight: specificity(selector),
          declarations: [],
        });
        return rules.length - 1;
      });
    for (const id of rule.ruleIds) rules[id].declarations.push(declaration);
  });
  return { rules, frames, declarations };
}

/** What the browser needs to match one selector in any state. */
export const selectorsFor = (rules) =>
  rules.map(({ selector }) => ({
    dynamic: SCRIPTED.test(selector),
    text:
      flat(selector.replace(PSEUDO, '')).replace(
        DYNAMIC,
        (_, name) => `[data-ce-${name}]`,
      ) || '*',
  }));

// In the page: which rules match each element, at rest and in every state of
// every element. A state is written as an attribute, so that `:hover` of an
// ancestor and `:focus-visible` of a sibling are matched by the browser too.
export function matchInPage(selectors) {
  const elements = [
    document.documentElement,
    document.body,
    ...document.body.querySelectorAll('*'),
  ];
  const position = new Map(elements.map((e, i) => [e, i]));
  const match = (dynamic) => {
    const out = {};
    selectors.forEach((selector, i) => {
      if (selector.dynamic !== dynamic) return;
      for (const e of document.querySelectorAll(selector.text))
        if (position.has(e)) (out[position.get(e)] ??= []).push(i);
    });
    return out;
  };
  const rest = match(false);
  const states = [];
  const attribute = (name) => `data-ce-${name}`;
  const scenario = (e, i, names) => {
    const marked = [];
    const set = (target, name) => {
      target.setAttribute(attribute(name), '');
      marked.push([target, name]);
    };
    for (const name of names)
      if (name === 'checked') e.checked = !e.checked;
      else if (name === 'hover' || name === 'active')
        for (let n = e; n != null; n = n.parentElement) set(n, name);
      else set(e, name);
    states.push({ element: i, names, matched: match(true) });
    if (names.includes('checked')) e.checked = !e.checked;
    for (const [target, name] of marked)
      target.removeAttribute(attribute(name));
  };
  states.push({ element: 0, names: [], matched: match(true) });
  elements.forEach((e, i) => {
    const more = [[]];
    if (e.matches('a[href]')) more.push(['visited']);
    if (e.matches('input[type=checkbox], input[type=radio]'))
      more.push(['checked']);
    const focus = e.matches('a[href], button, input, textarea, [tabindex]')
      ? [[], ['focus-visible']]
      : [[]];
    for (const pointer of [[], ['hover'], ['hover', 'active']])
      for (const f of focus)
        for (const m of more)
          if (pointer.length + f.length + m.length > 0)
            scenario(e, i, [...pointer, ...f, ...m]);
  });
  return {
    elements: elements.map((e) => {
      const { direction, writingMode } = getComputedStyle(e);
      const id = e.getAttribute('data-testid');
      return {
        tag: e.localName,
        id,
        classes: [...e.classList],
        parent: position.get(e.parentElement) ?? null,
        direction,
        writingMode,
      };
    }),
    rest,
    states,
  };
}

// In the page: the longhands of `property: value`, in the form of the CSSOM.
// `initial` and the initial value itself are one value.
export function expandInPage(pairs) {
  const probe = document.createElement('ce-probe');
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('ce-probe { all: initial }');
  document.adoptedStyleSheets = [sheet];
  document.body.append(probe);
  const initial = getComputedStyle(probe);
  const rule = new CSSStyleSheet();
  rule.replaceSync('a {}');
  const { style } = rule.cssRules[0];
  const out = pairs.map(([property, value]) => {
    style.cssText = '';
    style.setProperty(property, value);
    return Object.fromEntries(
      [...style].map((p) => {
        const v = style.getPropertyValue(p);
        return [p, v === 'initial' ? initial.getPropertyValue(p) : v];
      }),
    );
  });
  probe.remove();
  document.adoptedStyleSheets = [];
  return out;
}

const BLOCK = { 'horizontal-tb': ['top', 'bottom'] };
const BLOCK_VERTICAL = {
  'vertical-rl': ['right', 'left'],
  'vertical-lr': ['left', 'right'],
};

/** The physical name of a logical longhand on one element. */
export function physical(property, { direction, writingMode }) {
  const horizontal = writingMode === 'horizontal-tb';
  const block = BLOCK[writingMode] ?? BLOCK_VERTICAL[writingMode];
  const inline = horizontal ? ['left', 'right'] : ['top', 'bottom'];
  if (direction === 'rtl') inline.reverse();
  const corner = property.match(/^border-(start|end)-(start|end)-radius$/);
  if (corner != null) {
    const at = (list, name) => list[name === 'start' ? 0 : 1];
    const sides = [at(block, corner[1]), at(inline, corner[2])];
    const vertical = sides.find((s) => s === 'top' || s === 'bottom');
    const lateral = sides.find((s) => s === 'left' || s === 'right');
    return `border-${vertical}-${lateral}-radius`;
  }
  const size = property.match(/^((?:min|max)-)?(inline|block)-size$/);
  if (size != null)
    return `${size[1] ?? ''}${(size[2] === 'inline') === horizontal ? 'width' : 'height'}`;
  if (!/^(inset|margin|padding|border|scroll-(margin|padding))-/.test(property))
    return property;
  return property
    .replace(
      /-(inline|block)-(start|end)(?=-|$)/,
      (_, axis, side) =>
        `-${(axis === 'inline' ? inline : block)[side === 'start' ? 0 : 1]}`,
    )
    .replace(/^inset-/, '');
}

const beats = (a, b) =>
  a.weight[0] - b.weight[0] ||
  a.weight[1] - b.weight[1] ||
  a.weight[2] - b.weight[2] ||
  a.index - b.index;

const key = (property, value) => `${property}:${value}`;

/** One stylesheet over one page. `expand` is filled between two readings. */
class Cascade {
  constructor({ rules, frames }, page, expand) {
    this.rules = rules;
    this.frames = frames;
    this.page = page;
    this.expand = expand;
    this.held = new Map();
  }

  rulesOf(state, element) {
    return [
      ...(this.page.rest[element] ?? []),
      ...(state.matched[element] ?? []),
    ];
  }

  /** The custom properties of an element. No state changes a theme. */
  variables(element, media) {
    const name = `${element}|${[...media].join('|')}`;
    if (this.held.has(name)) return this.held.get(name);
    const { parent } = this.page.elements[element];
    const out = new Map(parent == null ? [] : this.variables(parent, media));
    const own = this.active(this.page.rest[element] ?? [], '', media);
    for (const rule of own)
      for (const { property, value } of rule.declarations)
        if (property.startsWith('--')) out.set(property, value);
    this.held.set(name, out);
    return out;
  }

  active(ids, pseudo, media) {
    return ids
      .map((id) => this.rules[id])
      .filter((r) => r.pseudo === pseudo && r.media.every((m) => media.has(m)))
      .sort(beats);
  }

  resolve(value, variables) {
    return value.replace(/var\((--[\w-]+)\)/g, (_, name) => {
      if (!variables.has(name)) throw new Error(`no value of ${name}`);
      return this.resolve(variables.get(name), variables);
    });
  }

  longhands(property, value) {
    const name = key(property, value);
    if (!this.expand.known.has(name)) {
      this.expand.wanted.set(name, [property, value]);
      return {};
    }
    return this.expand.known.get(name);
  }

  /** The frames of an animation, which stand for its name. */
  framesOf(name, variables) {
    return (this.frames.get(name) ?? [])
      .map(({ property, value, frame }) => {
        const own = this.longhands(property, this.resolve(value, variables));
        return `${frame.key}{${JSON.stringify(own)}}`;
      })
      .sort()
      .join('');
  }

  winners(ids, pseudo, media, element) {
    const variables = this.variables(element, media);
    const won = new Map();
    for (const rule of this.active(ids, pseudo, media))
      for (const declaration of rule.declarations) {
        const { property } = declaration;
        if (property.startsWith('--')) continue;
        const resolved = this.resolve(declaration.value, variables);
        const own = this.longhands(property, resolved);
        for (const [longhand, text] of Object.entries(own)) {
          const value =
            longhand === 'animation-name' && this.frames.has(text)
              ? this.framesOf(text, variables)
              : text;
          won.set(physical(longhand, this.page.elements[element]), {
            value,
            rule,
            declaration,
            resolved,
          });
        }
      }
    return won;
  }
}

function subsets(list) {
  return Array.from(
    { length: 2 ** list.length },
    (_, bits) => new Set(list.filter((_item, k) => (bits >> k) & 1)),
  );
}

/**
 * Walks every element, pseudo-element, state and set of media conditions once
 * and calls `visit` with the two sets of winning longhands. The same rules on
 * the same element are visited one time.
 */
export async function walkCascades({ reference, migrated, expandAll, visit }) {
  const name = ({ tag, id }) => `${tag}[${id}]`;
  const shape = (page) => page.elements.map(name).join(' ');
  if (shape(reference.page) !== shape(migrated.page))
    throw new Error('the two pages do not have the same elements');
  const expand = { known: new Map(), wanted: new Map() };
  const a = new Cascade(reference.sheet, reference.page, expand);
  const b = new Cascade(migrated.sheet, migrated.page, expand);
  const cells = new Map();
  reference.page.states.forEach((state, s) => {
    const other = migrated.page.states[s];
    for (const element of reference.page.elements.keys()) {
      const left = a.rulesOf(state, element);
      const right = b.rulesOf(other, element);
      const id = `${element}|${left}|${right}`;
      if (cells.has(id)) continue;
      cells.set(id, { element, state, left, right });
    }
  });
  const themes = [a, b].flatMap(({ rules }) =>
    rules
      .filter((r) => r.declarations.some((d) => d.property.startsWith('--')))
      .flatMap((r) => r.media),
  );
  // The values of the first pass are expanded in one call, then those that
  // only their frames need.
  const pass = (task) => {
    for (const { element, state, left, right } of cells.values()) {
      const own = [
        ...left.map((id) => a.rules[id]),
        ...right.map((id) => b.rules[id]),
      ];
      const pseudos = new Set(own.map((r) => r.pseudo));
      const media = [...new Set([...themes, ...own.flatMap((r) => r.media)])];
      for (const active of subsets(media.sort()))
        for (const pseudo of pseudos)
          task({
            element,
            name: name(reference.page.elements[element]) + pseudo,
            pseudo,
            under: [...active, ...state.names.map((n) => `:${n}`)],
            want: a.winners(left, pseudo, active, element),
            got: b.winners(right, pseudo, active, element),
            resolve: (value) => b.resolve(value, b.variables(element, active)),
          });
    }
  };
  for (;;) {
    expand.wanted.clear();
    pass(() => {});
    if (expand.wanted.size === 0) break;
    const wanted = [...expand.wanted];
    const values = await expandAll(wanted.map(([, pair]) => pair));
    wanted.forEach(([id], i) => expand.known.set(id, values[i]));
  }
  pass(visit);
  return { cells: cells.size, cascades: { reference: a, migrated: b } };
}
