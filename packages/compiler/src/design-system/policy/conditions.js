/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { tokenize } from '@csstools/css-tokenizer';
import { inspectAuthorText } from './value-safety';
import { MARKER_RELATIONS, markerSelector } from './markers';
import { MAX_CONDITIONS, selectorProduct } from './condition-names';
import { unitsOfType } from '../../targets/units';

const ORDER = { container: 0, media: 1, supports: 2, selector: 3 };
const PSEUDOS = new Set(
  'active any-link autofill blank checked default defined disabled empty enabled first-child first-of-type focus focus-visible focus-within fullscreen hover indeterminate in-range invalid last-child last-of-type link only-child only-of-type open popover-open optional out-of-range placeholder-shown read-only read-write required root target user-invalid user-valid valid visited'.split(
    ' ',
  ),
);
const ELEMENTS = new Set(
  'after backdrop before file-selector-button first-letter first-line marker placeholder selection thumb -webkit-scrollbar -webkit-slider-thumb -moz-range-thumb -ms-thumb'.split(
    ' ',
  ),
);
// From light to heavy, the features and the keywords of each one: this is also
// the order of two media conditions of equal weight (CE-07.3,
// engine/ordering/condition-order.js). First what the device is, then what its
// user asks for.
export const MEDIA_KEYWORDS = Object.freeze({
  orientation: 'portrait landscape',
  'any-hover': 'none hover',
  hover: 'none hover',
  'any-pointer': 'none coarse fine',
  pointer: 'none coarse fine',
  update: 'none slow fast',
  scripting: 'none initial-only enabled',
  'display-mode':
    'browser minimal-ui standalone window-controls-overlay fullscreen picture-in-picture',
  'color-gamut': 'srgb p3 rec2020',
  'dynamic-range': 'standard high',
  'prefers-reduced-data': 'no-preference reduce',
  'prefers-color-scheme': 'light dark',
  'prefers-reduced-transparency': 'no-preference reduce',
  'prefers-reduced-motion': 'no-preference reduce',
  'prefers-contrast': 'no-preference custom less more',
  'inverted-colors': 'none inverted',
  'forced-colors': 'none active',
});
const DIMENSIONS =
  /^(?:(?:min|max)-)?(?:width|height|inline-size|block-size|aspect-ratio|resolution|color|color-index|monochrome)$/;
const LENGTH_UNITS = new Set(unitsOfType('length'));
const NUMBER = /^\+?(\d+(?:\.\d+)?|\.\d+)([a-z]+)?$/;
const ATTRIBUTE =
  /^((?:--|-?[a-z_])[\w-]*)(?:\s*(?:[~|^$*]?=)\s*(?:"[^"]*"|'[^']*'|(?:--|-?[a-z_])[\w-]*)(?:\s+i)?)?$/i;
const NAME = /^-?[a-z_][\w-]*/i;

const TRIVIA = new Set(['whitespace-token', 'EOF-token']);
const CLOSE = new Set([')-token', ']-token']);
const OPEN = new Set(['(-token', '[-token', 'function-token']);

// S1 has already checked balance and token kinds. Keep CSS groups intact while
// reading lists and qualifiers, including commas and whitespace in strings.
function groups(tokens) {
  const out = [];
  const stack = [out];
  for (const [type, text] of tokens) {
    if (type === 'EOF-token') continue;
    if (CLOSE.has(type)) {
      stack.pop();
      continue;
    }
    const node = { type, text };
    stack[stack.length - 1].push(node);
    if (OPEN.has(type)) {
      node.items = [];
      stack.push(node.items);
    }
  }
  return out;
}

function textOf(nodes) {
  return nodes
    .map(({ type, text, items }) =>
      items == null
        ? text
        : text + textOf(items) + (type === '[-token' ? ']' : ')'),
    )
    .join('');
}

function splitList(nodes) {
  const list = [[]];
  for (const node of nodes) {
    if (node.type === 'comma-token') list.push([]);
    else list[list.length - 1].push(node);
  }
  return list;
}

function compact(nodes) {
  return nodes.filter(({ type }) => !TRIVIA.has(type));
}

function functionalPseudo(node, element, depth, inHas) {
  const name = node.text.slice(0, -1).toLowerCase();
  const arg = textOf(node.items).trim();
  if (element) return false;
  if (['has', 'is', 'not', 'where'].includes(name)) {
    const has = name === 'has';
    // `:has()` does not nest, and only its arguments start with a combinator.
    if (has && inHas) return false;
    return selectorList(node.items, true, depth + 1, has, has || inHas);
  }
  if (name === 'dir') return /^(ltr|rtl)$/i.test(arg);
  if (name === 'lang')
    return splitList(node.items).every((item) =>
      /^[\w*-]+$/.test(textOf(item).trim()),
    );
  return (
    /^(?:nth|nth-last)-(?:child|of-type)$/.test(name) &&
    /^(?:odd|even|[+-]?\d+|[-+]?(?:\d+)?n(?:\s*[+-]\s*\d+)?)(?:\s+of\s+.+)?$/i.test(
      arg,
    ) &&
    (!/\sof\s/i.test(arg) ||
      selectorList(
        node.items.slice(
          node.items.findIndex((part) => part.text.toLowerCase() === 'of') + 1,
        ),
        true,
        depth + 1,
        false,
        inHas,
      ))
  );
}

const isCombinator = (text) => /^[>~+]$/.test(text);

// A type selector or `*` opens its compound.
function opensCompound(arm, node) {
  const before = arm[arm.indexOf(node) - 1];
  return (
    before == null ||
    before.type === 'whitespace-token' ||
    isCombinator(before.text)
  );
}

function selectorList(
  nodes,
  relative = false,
  depth = 1,
  leading = false,
  inHas = false,
) {
  const arms = splitList(nodes);
  if (
    depth > MAX_CONDITIONS ||
    arms.length > MAX_CONDITIONS ||
    new Set(arms.map((arm) => textOf(arm).trim())).size !== arms.length
  )
    return false;
  return arms.every((arm) => {
    const terms = compact(arm);
    if (terms.length === 0) return false;
    // Whitespace between top-level tokens is a descendant combinator.
    // Inside a function it can qualify the subject without changing it.
    if (
      !relative &&
      arm
        .slice(arm.indexOf(terms[0]), arm.lastIndexOf(terms.at(-1)) + 1)
        .some((node) => node.type === 'whitespace-token')
    )
      return false;
    if (!relative && !['colon-token', '[-token'].includes(terms[0].type))
      return false;
    for (let index = 0; index < terms.length; index += 1) {
      const { type, text, items } = terms[index];
      if (type === '[-token' && ATTRIBUTE.test(textOf(items).trim())) continue;
      if (type === 'colon-token') {
        const element = terms[index + 1]?.type === 'colon-token';
        // A feature query can test a complete selector. A nested argument
        // of :is(), :not(), :has() or :where() cannot contain pseudo-elements.
        if (element && (depth > 1 || index + 3 !== terms.length)) return false;
        index += element ? 2 : 1;
        const term = terms[index];
        if (
          term?.type === 'ident-token' &&
          (element ? ELEMENTS : PSEUDOS).has(term.text.toLowerCase())
        )
          continue;
        if (
          term?.type === 'function-token' &&
          functionalPseudo(term, element, depth, inHas)
        )
          continue;
        return false;
      }
      if (relative && type === 'hash-token') continue;
      if (
        relative &&
        (type === 'ident-token' || text === '*') &&
        opensCompound(arm, terms[index])
      )
        continue;
      if (
        relative &&
        text === '.' &&
        terms[index + 1]?.type === 'ident-token'
      ) {
        index += 1;
        continue;
      }
      if (
        relative &&
        isCombinator(text) &&
        (leading || index > 0) &&
        index < terms.length - 1 &&
        !isCombinator(terms[index + 1].text)
      )
        continue;
      return false;
    }
    return true;
  });
}

function featureValue(name, value) {
  const feature = name.replace(/^(min|max)-/, '');
  if (feature === 'aspect-ratio') {
    const terms = value.split('/').map((term) => term.trim());
    return (
      terms.length <= 2 &&
      terms.every((term) => /^\d+(?:\.\d+)?$/.test(term)) &&
      (terms.length === 1 || Number(terms[1]) > 0)
    );
  }
  if (['color', 'color-index', 'monochrome'].includes(feature))
    return /^\d+$/.test(value);
  const match = NUMBER.exec(value);
  if (match == null) return false;
  const [, number, unit] = match;
  if (feature === 'resolution')
    return ['dpi', 'dpcm', 'dppx', 'x'].includes(unit);
  return LENGTH_UNITS.has(unit) || (unit == null && Number(number) === 0);
}

function featureAtom(text, kind) {
  const [whole, name, value] =
    /^(?:([\w-]+)(?:\s*:\s*(.+))?)$/.exec(text) ?? [];
  if (kind === 'supports')
    return name != null && value != null && !name.startsWith('--');
  if (Object.hasOwn(MEDIA_KEYWORDS, name))
    return (
      (kind === 'media' || name === 'orientation') &&
      (value == null || MEDIA_KEYWORDS[name].split(' ').includes(value))
    );
  if (whole != null && DIMENSIONS.test(name))
    return value == null
      ? !/^(?:min|max)-/.test(name)
      : featureValue(name, value);
  const sides = text.split(/\s*(?:<=|>=|[=<>])\s*/);
  const operators = text.match(/<=|>=|[=<>]/g) ?? [];
  const feature = sides.find(
    (side) => DIMENSIONS.test(side) && !/^(?:min|max)-/.test(side),
  );
  return (
    sides.length >= 2 &&
    sides.length <= 3 &&
    feature != null &&
    sides.filter((side) => DIMENSIONS.test(side)).length === 1 &&
    sides.every((side) => feature === side || featureValue(feature, side)) &&
    (sides.length !== 3 ||
      (feature === sides[1] &&
        operators[0] !== '=' &&
        operators[0][0] === operators[1][0]))
  );
}

function queryArm(nodes, kind, depth) {
  const terms = compact(nodes);
  let index = 0;
  if (depth > MAX_CONDITIONS || terms.length === 0) return false;
  const prefix = terms[0].text.toLowerCase();
  if (['not', 'only'].includes(prefix)) {
    if (prefix === 'only' && kind !== 'media') return false;
    index += 1;
  }
  const head = terms[index]?.text.toLowerCase();
  if (prefix === 'only' && !['all', 'print', 'screen'].includes(head))
    return false;
  if (kind === 'media' && ['all', 'print', 'screen'].includes(head)) {
    index += 1;
    if (index === terms.length) return true;
    if (terms[index++].text.toLowerCase() !== 'and') return false;
  } else if (
    kind === 'container' &&
    terms[index]?.type === 'ident-token' &&
    NAME.test(head)
  ) {
    index += 1;
    if (terms[index]?.text.toLowerCase() === 'not') index += 1;
  }
  let connector;
  const seen = new Set();
  for (; index < terms.length; index += 2) {
    const node = terms[index];
    const name = node.text.toLowerCase();
    const test =
      node.items == null ? '' : textOf(node.items).trim().toLowerCase();
    const id = name + test.replace(/\s+/g, '');
    if (seen.has(id)) return false;
    seen.add(id);
    if (node.type === '(-token') {
      if (!featureAtom(test, kind) && !queryArm(node.items, kind, depth + 1))
        return false;
    } else if (kind === 'supports' && name === 'selector(') {
      // `selector()` takes one complex selector; a list never matches.
      if (splitList(node.items).length > 1 || !selectorList(node.items, true))
        return false;
    } else if (kind === 'container' && name === 'style(') {
      if (!/^--[\w-]+(?:\s*:\s*[^:]+)?$/.test(test)) return false;
    } else if (kind === 'container' && name === 'scroll-state(') {
      if (!/^(?:stuck|snapped|scrollable)\s*:\s*[\w-]+$/.test(test))
        return false;
    } else {
      return false;
    }
    if (index + 1 === terms.length) return true;
    const next = terms[index + 1].text.toLowerCase();
    if (
      !['and', 'or'].includes(next) ||
      (connector != null && connector !== next)
    )
      return false;
    connector = next;
  }
  return false;
}

function fail(reason, offset = 0) {
  return { problem: { reason, offset } };
}

export function parseCondition(text, inspect = null) {
  if (typeof text !== 'string' || text.trim() === '' || text.length > 1024)
    return fail('shape');
  const { tokens, unsafe } =
    inspect == null
      ? inspectAuthorText(text, 'condition')
      : inspect(text, 'condition');
  if (unsafe != null) return { unsafe };
  const nodes = groups(tokens);
  const first = compact(nodes)[0];
  let css = text.trim();
  let kind = 'selector';
  if (first?.type === 'at-keyword-token') {
    kind = first.text.toLowerCase().slice(1);
    if (!['media', 'supports', 'container'].includes(kind))
      return fail('at-rule');
    const tests = splitList(nodes.slice(nodes.indexOf(first) + 1));
    if (
      tests.length > (kind === 'media' ? MAX_CONDITIONS : 1) ||
      !tests.every((arm) => queryArm(arm, kind, 1))
    )
      return fail('query');
  } else {
    const suffix = text.trim();
    const endAnchor = /^\[([^\]]+)\]\s+&$/.exec(suffix);
    if (endAnchor != null && ATTRIBUTE.test(endAnchor[1])) {
      css = `:is([${endAnchor[1]}] *)`;
    } else if (!selectorList(nodes)) {
      return fail('selector');
    }
  }
  return { atom: { kind, css } };
}

// The question a relationship asks of its marker: one compound of states,
// with no class, id, type, combinator, list, pseudo-element or `:has()`.
function stateCompound(nodes, depth = 1) {
  if (depth > MAX_CONDITIONS || nodes.length === 0) return false;
  for (let index = 0; index < nodes.length; index += 1) {
    const { type, items } = nodes[index];
    if (type === '[-token' && ATTRIBUTE.test(textOf(items).trim())) continue;
    if (type !== 'colon-token') return false;
    const term = nodes[++index];
    if (term?.type === 'ident-token' && PSEUDOS.has(term.text.toLowerCase()))
      continue;
    if (term?.type !== 'function-token') return false;
    const name = term.text.slice(0, -1).toLowerCase();
    if (['is', 'not', 'where'].includes(name)) {
      if (
        !splitList(term.items).every((arm) =>
          stateCompound(trimmed(arm), depth + 1),
        )
      )
        return false;
    } else if (
      name === 'has' ||
      /\sof\s/i.test(textOf(term.items)) ||
      !functionalPseudo(term, false, depth, false)
    ) {
      return false;
    }
  }
  return true;
}

function trimmed(nodes) {
  const solid = compact(nodes);
  return nodes.slice(
    nodes.indexOf(solid[0]),
    nodes.lastIndexOf(solid.at(-1)) + 1,
  );
}

/**
 * The leaf of `{ marker, relation, selector }`: an ordinary selector leaf that
 * also names its marker, so a reader of the vocabulary knows what to apply.
 */
export function parseRelation(
  { systemId, marker, relation, selector },
  inspect,
) {
  if (!Object.hasOwn(MARKER_RELATIONS, relation)) return fail('relation');
  if (
    typeof selector !== 'string' ||
    selector.trim() === '' ||
    selector.length > 1024
  )
    return fail('shape');
  const { tokens, unsafe } = inspect(selector, 'condition');
  if (unsafe != null) return { unsafe };
  const nodes = trimmed(groups(tokens));
  if (!stateCompound(nodes)) return fail('selector');
  const css = markerSelector(systemId, marker, relation, textOf(nodes));
  return { atom: { kind: 'selector', css, marker } };
}

// Cosmetic punctuation spacing is removed outside of quoted attribute values.
function atomKey({ kind, css }) {
  const parts = css.split(/("[^"]*"|'[^']*')/);
  return (
    kind +
    ':' +
    parts
      .map((part, index) =>
        index % 2 === 1
          ? part
          : (kind === 'media' ? part.toLowerCase() : part)
              .trim()
              .replace(/\s+/g, ' ')
              .replace(/\s*([:()[\],=<>])\s*/g, '$1'),
      )
      .join('')
  );
}

export const EMPTY_CONDITION = Object.freeze({
  kind: 'all',
  children: Object.freeze([]),
});
export const conditionKey = (tree) =>
  JSON.stringify(tree.children.map(atomKey));

function rangeFacts({ css, kind }) {
  if (!['media', 'container'].includes(kind) || /,|\bor\b|\bnot\b/.test(css))
    return [];
  const container =
    kind === 'container'
      ? (/^@container\s+([\w-]+)\s+\(/.exec(css)?.[1] ?? '')
      : '';
  const out = [];
  for (const [, bound, name, size, unit] of css.matchAll(
    /\(\s*(min|max)-([\w-]+)\s*:\s*(\+?[\d.]+)([a-z]+|%)\s*\)/gi,
  ))
    out.push({
      key: `${kind}:${container}:${name.toLowerCase()}:${unit.toLowerCase()}`,
      lower: bound.toLowerCase() === 'min',
      value: Number(size),
      inclusive: true,
    });
  for (const [, clause] of css.matchAll(/\(([^()]*)\)/g)) {
    const after = /([\w-]+)\s*([<>]=?)\s*(\+?[\d.]+)([a-z]+|%)/i.exec(clause);
    const before = /(\+?[\d.]+)([a-z]+|%)\s*([<>]=?)\s*([\w-]+)/i.exec(clause);
    if (after != null) {
      const [, name, compare, size, unit] = after;
      out.push({
        key: `${kind}:${container}:${name.toLowerCase()}:${unit.toLowerCase()}`,
        lower: compare[0] === '>',
        value: Number(size),
        inclusive: compare.length === 2,
      });
    }
    if (before != null) {
      const [, size, unit, compare, name] = before;
      out.push({
        key: `${kind}:${container}:${name.toLowerCase()}:${unit.toLowerCase()}`,
        lower: compare[0] === '<',
        value: Number(size),
        inclusive: compare.length === 2,
      });
    }
  }
  return out;
}

function narrowRange(ranges, { key, lower, value, inclusive }) {
  const range = ranges.get(key) ?? {};
  const edge = lower ? 'start' : 'end';
  const prior = range[edge];
  if (
    prior == null ||
    (lower ? value > prior.value : value < prior.value) ||
    (value === prior.value && !inclusive)
  )
    range[edge] = { value, inclusive };
  ranges.set(key, range);
  const { start, end } = range;
  return (
    start == null ||
    end == null ||
    start.value < end.value ||
    (start.value === end.value && start.inclusive && end.inclusive)
  );
}

function exclusiveFacts(node) {
  const { css, kind } = node;
  if (kind === 'selector') {
    const [sign, simple] = /^:not\((:[a-z-]+)\)$/.test(css)
      ? [false, css.slice(5, -1)]
      : [true, css];
    const facts = /^:[a-z-]+$/.test(simple)
      ? [[`selector:${simple}`, sign]]
      : [];
    if (sign && /^:(?:enabled|disabled|link|visited)$/.test(simple)) {
      facts.push([
        simple === ':enabled' || simple === ':disabled' ? 'enabled' : 'link',
        simple,
      ]);
    }
    const attr =
      /^\[(dir|aria-[\w-]+|data-[\w-]+)=(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))\]$/.exec(
        css,
      );
    if (attr)
      facts.push([`attribute:${attr[1]}`, attr[2] ?? attr[3] ?? attr[4]]);
    return facts;
  }
  if (kind !== 'media' || /,|\bor\b|\bnot\b/.test(css)) return [];
  const media = /^@media\s+(?:only\s+)?(print|screen)\b/i.exec(css);
  const facts = media ? [['media-type', media[1].toLowerCase()]] : [];
  for (const [, feature, value] of css
    .toLowerCase()
    .matchAll(/\(\s*([\w-]+)\s*:\s*([\w-]+)\s*\)/g))
    if (feature === 'any-pointer') {
      // Coarse and fine inputs can coexist, but neither can coexist with none.
      facts.push(['media:any-pointer', value === 'none' ? 'none' : 'present']);
    } else if (
      Object.hasOwn(MEDIA_KEYWORDS, feature) &&
      // A device can match several values of these two: a high dynamic range
      // display also matches `standard`.
      !['color-gamut', 'dynamic-range'].includes(feature)
    ) {
      facts.push([`media:${feature}`, value]);
    }
  return facts;
}

export function joinConditions(trees) {
  const children = trees.flatMap((tree) => tree.children);
  if (children.length > MAX_CONDITIONS) return fail('depth');
  const keyed = new Map();
  const facts = new Map();
  const ranges = new Map();
  for (const node of children) {
    const key = atomKey(node);
    if (keyed.has(key)) return fail('duplicate');
    keyed.set(key, node);
    for (const [name, value] of exclusiveFacts(node)) {
      if (facts.has(name) && facts.get(name) !== value)
        return fail('contradiction');
      facts.set(name, value);
    }
    if (!rangeFacts(node).every((range) => narrowRange(ranges, range)))
      return fail('contradiction');
  }
  const selectors = children
    .filter(({ kind }) => kind === 'selector')
    .map(({ css }) => css);
  if (selectors.length > 1) {
    const { reason } = selectorProduct(selectors);
    if (reason) return fail(reason);
  }
  const sorted = [...keyed.keys()].sort((a, b) => {
    const byKind = ORDER[keyed.get(a).kind] - ORDER[keyed.get(b).kind];
    return byKind || (a < b ? -1 : a > b ? 1 : 0);
  });
  return {
    tree: Object.freeze({
      kind: 'all',
      children: Object.freeze(
        sorted.map((key) => Object.freeze(keyed.get(key))),
      ),
    }),
  };
}

/** The conjunction of two admitted trees. What they share counts once. */
export function meetConditions(a, b) {
  if (b === EMPTY_CONDITION) return { tree: a };
  if (a === EMPTY_CONDITION) return { tree: b };
  const known = new Set(a.children.map(atomKey));
  const children = b.children.filter((atom) => !known.has(atomKey(atom)));
  return joinConditions([a, { children }]);
}

/** Whether `a` holds every leaf of `b`, so `b` matches whenever `a` does. */
export function impliesCondition(a, b) {
  const known = new Set(a.children.map(atomKey));
  return b.children.every((atom) => known.has(atomKey(atom)));
}

export function equivalentConditions(conditions, { atom }) {
  if (atom == null) return [];
  const key = atomKey(atom);
  return Object.values(conditions)
    .filter(
      ({ tree }) =>
        tree.children.length === 1 && atomKey(tree.children[0]) === key,
    )
    .map(({ name }) => name);
}

// ------------------------------------------------------------- one meaning ---

const unique = (texts, separator) => [...new Set(texts)].sort().join(separator);
const queryText = (text) => atomKey({ kind: 'media', css: text }).slice(6);

function attributeForm(text) {
  const [, name, operator, double, single, word, flag = ''] =
    /^([\w-]+)(?:\s*([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))(?:\s+(i))?)?$/i.exec(
      text.trim(),
    );
  return operator === undefined
    ? `[${name}]`
    : `[${name}${operator}${JSON.stringify(double ?? single ?? word)}${flag.toLowerCase()}]`;
}

/**
 * The parts of a compound in one order, or null for the arms of `:is()` and
 * `:where()` alone, which say what their list says.
 */
function compoundForms(nodes) {
  const parts = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const { type, text, items } = nodes[i];
    if (type === '[-token') {
      parts.push(attributeForm(textOf(items)));
      continue;
    }
    if (type !== 'colon-token' && text !== '.') {
      parts.push(type === 'ident-token' ? text.toLowerCase() : text);
      continue;
    }
    let start = text;
    if (nodes[i + 1].type === 'colon-token') start += nodes[++i].text;
    const term = nodes[++i];
    const name = text === '.' ? term.text : term.text.toLowerCase();
    if (term.items === undefined) {
      parts.push(start + name);
    } else if (name === 'is(' || name === 'where(') {
      const arms = selectorForms(term.items);
      if (arms.length > 1 && nodes.length === i + 1 && parts.length === 0)
        return arms;
      if (arms.length === 1 && arms[0].parts !== null)
        parts.push(...arms[0].parts);
      else parts.push(`:is(${unique(textsOf(arms), ',')})`);
    } else if (name === 'not(' || name === 'has(') {
      parts.push(
        `${start}${name}${unique(textsOf(selectorForms(term.items)), ',')})`,
      );
    } else {
      parts.push(
        `${start}${name}${textOf(term.items).trim().replace(/\s+/g, ' ')})`,
      );
    }
  }
  return [{ parts, text: unique(parts, '') }];
}
const textsOf = (arms) => arms.map(({ text }) => text);

function selectorForms(nodes) {
  return splitList(nodes).flatMap((arm) => {
    const compounds = [[]];
    const combinators = [];
    let between = null;
    for (const node of trimmed(arm)) {
      if (node.type === 'whitespace-token') between ??= ' ';
      else if (isCombinator(node.text)) between = node.text;
      else {
        if (between !== null) {
          combinators.push(between);
          compounds.push([]);
          between = null;
        }
        compounds.at(-1).push(node);
      }
    }
    const forms = compounds.map(compoundForms);
    if (forms.length === 1) return forms[0];
    const text = forms
      .map((arms, i) => {
        const compound =
          arms.length === 1
            ? arms[0].text
            : `:is(${unique(textsOf(arms), ',')})`;
        return compound + (combinators[i] ?? '');
      })
      .join('');
    return [{ parts: null, text }];
  });
}

/** What one feature asks: its bounds, or its text. */
function featureForms(text, kind) {
  const bounds = rangeFacts({ css: `@${kind} (${text})`, kind });
  const asked = /^\s*(?:min|max)-/i.test(text)
    ? 1
    : (text.match(/[<>]/g) ?? []).length;
  return asked === 0 || bounds.length !== asked
    ? [queryText(`(${text})`)]
    : bounds.map(
        ({ key, lower, value, inclusive }) =>
          `(${key}${lower ? '>' : '<'}${inclusive ? '=' : ''}${value})`,
      );
}

/** What one arm of a query asks, each item once. */
function queryForms(nodes, kind) {
  const terms = compact(nodes);
  const words = terms.map(({ text }) => text.toLowerCase());
  const prefix =
    kind === 'container' && /^[\w-]+$/.test(words[0]) && words[0] !== 'not'
      ? [terms[0].text]
      : [];
  if (kind === 'supports' || words.includes('or') || words.includes('not'))
    return [kind === 'media' ? queryText(textOf(nodes)) : textOf(nodes).trim()];
  return [
    ...prefix,
    ...terms.slice(prefix.length).flatMap(({ type, items, text }, i) => {
      if (type === '(-token') return featureForms(textOf(items), kind);
      if (items !== undefined) return [`${text}${textOf(items).trim()})`];
      return ['and', 'only', 'all'].includes(words[i]) ? [] : [words[i]];
    }),
  ];
}

/**
 * One text for the conditions that ask the same of an element, however they are
 * written: `conditions` are the selectors and the queries around a declaration.
 * Two texts can still ask the same: docs/reference/property-values.md names what
 * is not compared. Specificity is not a part of it.
 */
export function conditionForm(conditions) {
  const asked = [];
  const selectors = [];
  for (const css of conditions) {
    const nodes = groups(tokenize({ css }));
    const first = compact(nodes)[0];
    if (first.type !== 'at-keyword-token') {
      selectors.push(css);
      continue;
    }
    const kind = first.text.toLowerCase().slice(1);
    const arms = splitList(nodes.slice(nodes.indexOf(first) + 1)).map((arm) =>
      queryForms(arm, kind),
    );
    // Media queries around each other ask what one with `and` asks. Two
    // containers can be two elements.
    if (kind === 'media' && arms.length === 1) asked.push(...arms[0]);
    else
      asked.push(
        `@${kind} ${unique(
          arms.map((arm) => unique(arm, '&')),
          ',',
        )}`,
      );
  }
  if (selectors.length > 0) {
    const arms = selectorProduct(selectors).branches.flatMap(
      ({ suffix, element }) =>
        (suffix === ''
          ? ['']
          : textsOf(selectorForms(groups(tokenize({ css: suffix }))))
        ).map((text) => text + element),
    );
    asked.push(unique(arms, ','));
  }
  return unique(asked, '\n');
}
