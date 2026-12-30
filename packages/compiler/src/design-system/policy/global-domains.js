/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - rules that no class can hold (CE-09.1).
 *
 * `GLOBAL_RESOURCE_KINDS` are kinds of named resources (`resourceKinds`),
 * written by the definition only. A kind says how it becomes CSS:
 *
 *   elements  a style on a finite list of elements, compiled as every style;
 *   atRule    `atRule(value)` gives `{ blocks }`, the text of its at-rules, or
 *             `{ fault }`. The text has only closed words, checked numbers and
 *             quoted strings, so no author text reaches the stylesheet as CSS.
 *
 * A kind without a property is for the definition alone (`isSystemKind`): it is
 * in no vocabulary, and a consumer that names it gets the answer for an
 * undeclared name.
 *
 * Files, addresses and host variables are those of `url-domains.js`. The
 * compat-data generator reads the same names, so nothing here has a side effect.
 */

import {
  HOST_VARIABLE,
  HOST_VARIABLE_TYPES,
  URL_FIELDS,
  urlSource,
} from './url-domains.js';

class Fault extends Error {
  constructor(path, reason, value, hint = null) {
    super(reason);
    Object.assign(this, { path, reason, value, hint });
  }
}
const refuse = (path, reason, value, hint) => {
  throw new Fault(path, reason, value, hint);
};
/** A checked reading: what `read` gives, or the `fault` that it refuses with. */
export const checked = (read) => (value, tools) => {
  try {
    return read(value, tools);
  } catch (fault) {
    if (!(fault instanceof Fault)) throw fault;
    return { fault };
  }
};

export function recordOf(value, path, known, required) {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    refuse(path, 'expected-record', value);
  const other = Object.keys(value).find((key) => !known.includes(key));
  if (other !== undefined)
    refuse(path, 'unknown-field', other, `It takes ${known.join(', ')}.`);
  const missing = required.find((key) => value[key] === undefined);
  if (missing !== undefined)
    refuse(path, 'missing-field', value, `It needs ${missing}.`);
  return value;
}

function listOf(value, path, max, reason) {
  if (!Array.isArray(value) || value.length === 0 || value.length > max)
    refuse(path, reason, value, `It takes a list of 1 to ${max} entries.`);
  return Array.from(value);
}

function wordOf(value, path, words) {
  if (typeof value !== 'string' || !words.includes(value))
    refuse(path, 'keyword', value, `It takes ${words.join(', ')}.`);
  return value;
}

export function integerOf(value, path, min, max) {
  if (!Number.isInteger(value) || value < min || value > max)
    refuse(path, 'integer', value, `It takes an integer of ${min} to ${max}.`);
  return value;
}

// ------------------------------------------------------------- elements ----

export const ROOT = 'root';
const ELEMENTS = new Set([
  ROOT,
  ...(
    'a abbr address article aside audio b bdi bdo blockquote body button canvas ' +
    'caption cite code col colgroup data datalist dd del details dfn dialog div ' +
    'dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 ' +
    'header hgroup hr i iframe img input ins kbd label legend li main mark math ' +
    'menu meter nav object ol optgroup option output p picture pre progress q rp ' +
    'rt ruby s samp search section select slot small span strong sub summary sup ' +
    'svg table tbody td textarea tfoot th thead time tr u ul var video'
  ).split(' '),
]);
const MAX_ELEMENTS = 64;

/** The elements and the style of a global rule. `*` is for the reset only. */
export const readGlobalRule = (value, isReset) =>
  checked(() => {
    const { elements, style } = recordOf(
      value,
      [],
      ['elements', 'style'],
      ['elements', 'style'],
    );
    const names = listOf(elements, ['elements'], MAX_ELEMENTS, 'element-list');
    names.forEach((name, index) => {
      const path = ['elements', String(index)];
      if (
        typeof name !== 'string' ||
        !(ELEMENTS.has(name) || (isReset && name === '*'))
      )
        refuse(
          path,
          'element',
          name,
          `An element is "${ROOT}" or the lowercase name of an HTML element, never a selector. A state or a pseudo-element is a declared condition of the style.`,
        );
      if (names.indexOf(name) !== index)
        refuse(path, 'element-duplicate', name);
    });
    if (style === null || typeof style !== 'object' || Array.isArray(style))
      refuse(['style'], 'expected-record', style);
    return { elements: names, style };
  })();

/** The subject of a rule: it adds nothing to the specificity. */
export const subjectOf = (elements) =>
  `:where(${elements.map((name) => (name === ROOT ? ':root' : name)).join(', ')})`;

// ---------------------------------------------------------------- fonts ----

// Letters, digits and the marks that font names use. Nothing here can end a
// string, start an escape or open a function.
const FONT_NAME =
  /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N} ._+&-]{0,126}[\p{L}\p{N}])?$/u;
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'default',
]);
const quoted = (text) => `"${text}"`;

function fontNameOf(value, path) {
  if (
    typeof value !== 'string' ||
    !FONT_NAME.test(value) ||
    GENERIC_FAMILIES.has(value.toLowerCase())
  )
    refuse(
      path,
      'font-name',
      value,
      'A font name has letters, digits, spaces and . _ + & - only, and is no generic family.',
    );
  return value;
}

/** Whether a record has one field of `fields`, and no other but `also`. */
function namesOne(value, fields, also = []) {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return false;
  const keys = Object.keys(value).filter((key) => !also.includes(key));
  return keys.length === 1 && fields.includes(keys[0]);
}

const MAX_SOURCES = 16;

function sourceOf(value, path, tools) {
  if (!namesOne(value, ['local', ...URL_FIELDS]))
    refuse(
      path,
      'font-source',
      undefined,
      'A source is { local: "<name of an installed font>" }, { file: "<path from the definition>" } or { url: "https://..." }.',
    );
  if (value.local !== undefined)
    return `local(${quoted(fontNameOf(value.local, [...path, 'local']))})`;
  const { text, load } = urlSource(value, path, 'font', refuse, tools);
  tools.loads.push(load);
  return text;
}

/** One integer of 1 to 1,000, or the first and the last one. */
const rangeOf =
  (css, reason, unit = '') =>
  (value, path) => {
    const range = Array.isArray(value) ? Array.from(value) : [value, value];
    if (range.length !== 2) refuse(path, reason, value);
    range.forEach((end, index) =>
      integerOf(
        end,
        Array.isArray(value) ? [...path, String(index)] : path,
        1,
        1000,
      ),
    );
    if (range[0] > range[1]) refuse(path, reason, value);
    const ends = range[0] === range[1] ? [range[0]] : range;
    return {
      css,
      text: ends.map((end) => `${end}${unit}`).join(' '),
      spans: [range],
    };
  };
const LAST_CHARACTER = 0x10ffff;
const UNICODE_RANGE =
  /^U\+(?:([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?|([0-9A-F]{0,5})(\?{1,5}))$/i;

function charactersOf(value, path) {
  const [, first, last, stem, wild] =
    typeof value === 'string' ? (UNICODE_RANGE.exec(value) ?? []) : [];
  const from = parseInt(
    wild == null ? first : stem + '0'.repeat(wild.length),
    16,
  );
  const to = parseInt(
    wild == null ? (last ?? first) : stem + 'F'.repeat(wild.length),
    16,
  );
  if (!(from <= to && to <= LAST_CHARACTER))
    refuse(
      path,
      'unicode-range',
      value,
      'A range is U+26, U+0-7F or U+4??, up to U+10FFFF.',
    );
  return { span: [from, to], text: value.toUpperCase() };
}

/** One descriptor per field: its CSS name, its text and the values it covers. */
const FACE_FIELDS = {
  src: (value, path, tools) => ({
    css: 'src',
    text: listOf(value, path, MAX_SOURCES, 'source-list')
      .map((source, index) => sourceOf(source, [...path, String(index)], tools))
      .join(','),
  }),
  weight: rangeOf('font-weight', 'weight-range'),
  // CE-06.2: a percentage of the normal width. A browser chooses a width between
  // the faces that declare one.
  stretch: rangeOf('font-stretch', 'stretch-range', '%'),
  style: (value, path) => ({
    css: 'font-style',
    text: wordOf(value, path, ['normal', 'italic', 'oblique']),
  }),
  display: (value, path) => ({
    css: 'font-display',
    text: wordOf(value, path, [
      'auto',
      'block',
      'swap',
      'fallback',
      'optional',
    ]),
  }),
  unicodeRange: (value, path) => {
    const ranges = listOf(value, path, 256, 'unicode-range').map(
      (range, index) => charactersOf(range, [...path, String(index)]),
    );
    return {
      css: 'unicode-range',
      text: ranges.map(({ text }) => text).join(','),
      spans: ranges.map(({ span }) => span),
    };
  },
};
const MAX_FACES = 64;
const FACE_DEFAULTS = {
  weight: [[400, 400]],
  stretch: [[100, 100]],
  unicodeRange: [[0, LAST_CHARACTER]],
};

const meet = (a, b) =>
  a.some(([from, to]) => b.some(([start, end]) => from <= end && start <= to));

// Two faces that can match one character: the later one in the stylesheet would
// win, and nothing of a definition gives an order.
const compete = (a, b) =>
  a.style === b.style &&
  meet(a.weight, b.weight) &&
  meet(a.stretch, b.stretch) &&
  meet(a.unicodeRange, b.unicodeRange);

function readFontFace(value, reader) {
  const tools = { ...reader, loads: [] };
  const fields = ['family', 'faces'];
  const { family, faces } = recordOf(value, [], fields, fields);
  const name = fontNameOf(family, ['family']);
  const seen = [];
  const blocks = listOf(faces, ['faces'], MAX_FACES, 'face-list').map(
    (face, index) => {
      const path = ['faces', String(index)];
      recordOf(face, path, Object.keys(FACE_FIELDS), ['src']);
      const facts = { style: face.style ?? 'normal', ...FACE_DEFAULTS };
      // The order of the table, so equal faces have one text.
      const descriptors = Object.keys(FACE_FIELDS)
        .filter((key) => face[key] !== undefined)
        .map((key) => {
          const { css, text, spans } = FACE_FIELDS[key](
            face[key],
            [...path, key],
            tools,
          );
          if (spans != null) facts[key] = spans;
          return `${css}:${text};`;
        });
      if (seen.some((other) => compete(other, facts)))
        refuse(
          path,
          'face-duplicate',
          face,
          'Another face of this family matches the same style, weight and characters.',
        );
      seen.push(facts);
      return `@font-face{font-family:${quoted(name)};${descriptors.join('')}}`;
    },
  );
  return { blocks, family: name, loads: tools.loads };
}

/** The text of a resource in the list of a font token, or the fault. */
export const fontFamilyOf = checked((value) => ({
  family: quoted(fontNameOf(value?.family, ['family'])),
}));

const VARIABLE_FIELDS = ['name', 'type'];

/** A custom property that the host defines: it has no CSS of its own. */
function readVariable(value) {
  recordOf(value, [], VARIABLE_FIELDS, VARIABLE_FIELDS);
  if (typeof value.name !== 'string' || !HOST_VARIABLE.test(value.name))
    refuse(
      ['name'],
      'variable-name',
      value.name,
      'It is the exact name of a custom property, such as --font-brand.',
    );
  wordOf(value.type, ['type'], HOST_VARIABLE_TYPES);
  return { blocks: [], variable: value.name };
}
export const hostVariableOf = checked(readVariable);

// --------------------------------------------------------------- images ----

function readAsset(value, tools) {
  if (!namesOne(value, URL_FIELDS, ['svg']))
    refuse(
      [],
      'asset-source',
      undefined,
      'An asset is { file: "<path from the definition>" } or { url: "https://..." }, with svg: true for an SVG.',
    );
  const { text, load } = urlSource(value, [], 'image', refuse, tools);
  return { text, loads: [load] };
}

// ------------------------------------------------------- counter styles ----

const MAX_SYMBOLS = 128;
const MAX_SYMBOL = 8;
const MAX_NUMBER = 1_000_000;
// What could end a string or the `<style>` around it, or read as CSS.
const UNSAFE_SYMBOL = /["'\\<>{};@\p{Cc}\p{Cs}]|\/\*|\*\/|\w\(/u;
const COUNTER_NAMES = [
  'decimal',
  'decimal-leading-zero',
  'lower-alpha',
  'upper-alpha',
  'lower-roman',
  'upper-roman',
  'lower-greek',
  'disc',
  'circle',
  'square',
];
const SYSTEMS = [
  'cyclic',
  'fixed',
  'numeric',
  'alphabetic',
  'symbolic',
  'additive',
];

function symbolOf(value, path) {
  if (
    typeof value !== 'string' ||
    [...value].length > MAX_SYMBOL ||
    UNSAFE_SYMBOL.test(value)
  )
    refuse(
      path,
      'symbol',
      value,
      `A symbol is a text of up to ${MAX_SYMBOL} characters without quotes, backslashes, < > { } ; @, comments or functions.`,
    );
  return quoted(value);
}

const symbolField = (css) => (value, path) => [css, symbolOf(value, path)];

/** One descriptor per field: its CSS name and its text. */
const COUNTER_FIELDS = {
  system: (value, path) => ['system', wordOf(value, path, SYSTEMS)],
  symbols: (value, path) => [
    'symbols',
    listOf(value, path, MAX_SYMBOLS, 'symbol-list')
      .map((symbol, index) => symbolOf(symbol, [...path, String(index)]))
      .join(' '),
  ],
  additiveSymbols: (value, path) => {
    let previous = Infinity;
    const parts = listOf(value, path, MAX_SYMBOLS, 'symbol-list').map(
      (entry, index) => {
        const own = [...path, String(index)];
        if (!Array.isArray(entry) || entry.length !== 2)
          refuse(own, 'additive-symbol', entry, 'It takes [weight, symbol].');
        const weight = integerOf(entry[0], [...own, '0'], 0, MAX_NUMBER);
        if (weight >= previous)
          refuse([...own, '0'], 'additive-order', weight, 'Weights go down.');
        previous = weight;
        return `${weight} ${symbolOf(entry[1], [...own, '1'])}`;
      },
    );
    return ['additive-symbols', parts.join(',')];
  },
  prefix: symbolField('prefix'),
  suffix: symbolField('suffix'),
  negative: symbolField('negative'),
  range: (value, path) => [
    'range',
    listOf(value, path, 16, 'counter-range')
      .map((entry, index) => {
        const own = [...path, String(index)];
        if (!Array.isArray(entry) || entry.length !== 2)
          refuse(own, 'counter-range', entry, 'It takes [first, last].');
        const ends = Array.from(entry, (end, side) =>
          end === 'infinite'
            ? end
            : integerOf(end, [...own, String(side)], -MAX_NUMBER, MAX_NUMBER),
        );
        if (ends.every(Number.isInteger) && ends[0] > ends[1])
          refuse(own, 'counter-range', entry);
        return ends.join(' ');
      })
      .join(','),
  ],
  pad: (value, path) => {
    if (!Array.isArray(value) || value.length !== 2)
      refuse(path, 'counter-pad', value, 'It takes [length, symbol].');
    return [
      'pad',
      `${integerOf(value[0], [...path, '0'], 0, 64)} ${symbolOf(value[1], [...path, '1'])}`,
    ];
  },
  fallback: (value, path) => ['fallback', wordOf(value, path, COUNTER_NAMES)],
};

function readCounterStyle(value) {
  const fields = Object.keys(COUNTER_FIELDS);
  recordOf(value, [], fields, ['system']);
  const { system } = value;
  const text = fields
    .filter((key) => value[key] !== undefined)
    .map((key) => COUNTER_FIELDS[key](value[key], [key]).join(':') + ';')
    .join('');
  // CSS drops the whole rule when its system lacks the symbols it counts with.
  const source = system === 'additive' ? 'additiveSymbols' : 'symbols';
  const other = system === 'additive' ? 'symbols' : 'additiveSymbols';
  const least = ['numeric', 'alphabetic'].includes(system) ? 2 : 1;
  if (value[other] !== undefined || (value[source]?.length ?? 0) < least)
    refuse(
      [],
      'counter-symbols',
      system,
      `The system ${system} counts with ${least} or more ${source}, and with nothing else.`,
    );
  return { blocks: [text] };
}

export const GLOBAL_RESOURCE_KINDS = Object.freeze({
  global: { properties: [], elements: true },
  fontFace: {
    properties: [],
    atRule: checked(readFontFace),
    // Its family is the name that the resource gives, not a hashed one: it can
    // change the font of a page that does not use the resource.
    ownName: true,
    files: ({ faces }) =>
      [faces].flat().flatMap((face) => [face?.src].flat().map((s) => s?.file)),
  },
  // CE-09.2: an image by name, and a custom property of the host.
  asset: {
    properties: ['backgroundImage'],
    approved: ['borderImageSource', 'listStyleImage'],
    image: checked(readAsset),
    files: ({ file }) => [file],
  },
  variable: { properties: [], atRule: hostVariableOf },
  // The row and its keywords are in `typography-domains.js` (CE-06.2).
  counterStyle: {
    properties: ['listStyleType'],
    approved: ['listStyleType'],
    atRule: checked(readCounterStyle),
    ruleName: 'counter-style',
  },
});

/** The CSS names of the properties that these resources supply. */
export function globalPropertyNames() {
  return Object.values(GLOBAL_RESOURCE_KINDS)
    .flatMap(({ properties }) => properties)
    .map((key) =>
      key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
    );
}

// ---------------------------------------------------------------- reset ----

/** The values of `reset` in a definition. An absent field is no reset. */
export const RESETS = Object.freeze(['base']);

const TEXT_BLOCKS =
  'body h1 h2 h3 h4 h5 h6 p blockquote figure pre dl dd ul ol menu'.split(' ');
const INHERITED = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
];
const all = (keys, value) =>
  Object.fromEntries(keys.map((key) => [key, value]));

/**
 * The reset, as a definition of its own: what a project approves or restricts
 * does not change it. It leaves the markers of lists, the size of headings, the
 * colors of controls and the focus rings to the browser.
 *
 * It undoes no state of an element: the browser hides `[hidden]` and a closed
 * `[popover]` with `display`, and places a popover with `margin` and `height`.
 * A declaration of these properties needs the guard of each state that sets it.
 */
export const RESET_DEFINITION = Object.freeze({
  systemId: 'pandamstyle-reset',
  conditions: {
    before: '::before',
    after: '::after',
    shown: ':not([hidden]):not([popover])',
    inPlace: ':not([popover])',
  },
  propertyDomains: {
    boxSizing: { values: ['border-box'] },
    margin: { values: ['0'] },
    display: { values: ['block'] },
    maxWidth: { values: ['100%'] },
    height: { values: ['auto'] },
    ...all(INHERITED, { values: ['inherit'] }),
  },
  resources: {
    boxes: {
      kind: 'global',
      value: {
        elements: ['*'],
        style: {
          boxSizing: all(['base', 'before', 'after'], 'border-box'),
        },
      },
    },
    blocks: {
      kind: 'global',
      value: { elements: TEXT_BLOCKS, style: { margin: { inPlace: '0' } } },
    },
    media: {
      kind: 'global',
      value: {
        elements: ['img', 'svg', 'video', 'canvas'],
        style: { display: { shown: 'block' }, maxWidth: '100%' },
      },
    },
    ratio: {
      kind: 'global',
      value: {
        elements: ['img', 'video'],
        style: { height: { inPlace: 'auto' } },
      },
    },
    controls: {
      kind: 'global',
      value: {
        elements: ['button', 'input', 'select', 'textarea'],
        style: all(INHERITED, 'inherit'),
      },
    },
  },
});
