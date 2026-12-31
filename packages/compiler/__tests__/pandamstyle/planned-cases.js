/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The planned properties of #582: what `planned-properties-test.js` approves
 * and what `planned-properties-render-test.js` shows in Chromium. The CSS of
 * each request is written here, never derived from the compiler.
 */

'use strict';

const { loadCompiler } = require('./session-helpers');

const { token } = loadCompiler();
const ref = (name) => ['$resource', name];

/** property -> approved literals. The plain CSS is the literal itself. */
const LITERALS = {
  layout: {
    float: ['left', 'right', 'inline-start', 'inline-end', 'none'],
    clear: ['left', 'right', 'both', 'inline-start', 'inline-end', 'none'],
    zoom: [1.5, '50%', 1],
    boxDecorationBreak: ['clone', 'slice'],
    page: ['cover', 'auto'],
    containIntrinsicSize: ['80px', 'auto 60px', 'auto none', 'none'],
    containIntrinsicWidth: ['70px', 'auto 50px', 'none'],
    containIntrinsicHeight: ['30px', 'auto 20px', 'none'],
    containIntrinsicInlineSize: ['90px', 'auto 40px', 'none'],
    containIntrinsicBlockSize: ['35px', 'auto 25px', 'none'],
    overflowAnchor: ['none', 'auto'],
    scrollbarWidth: ['thin', 'none', 'auto'],
    scrollbarColor: ['auto'],
  },
  text: {
    WebkitTextFillColor: ['currentColor', 'transparent'],
    WebkitTextStrokeColor: ['currentColor', 'transparent'],
    WebkitTextStrokeWidth: ['thin', '3px', '0'],
    WebkitTextStroke: ['medium', '2px'],
    fontPalette: ['light', 'dark', 'normal'],
    fontSizeAdjust: [0.4, 'from-font', 'none'],
    fontVariant: ['none', 'normal'],
    hyphenateCharacter: ['auto'],
    textAutospace: ['normal', 'no-autospace'],
    textBoxTrim: ['trim-start', 'trim-end', 'trim-both', 'none'],
    textBoxEdge: ['text', 'cap alphabetic', 'ex text', 'auto'],
    textBox: [
      'trim-both',
      'trim-start text',
      'trim-both cap alphabetic',
      'normal',
    ],
  },
};

/** name -> [property, kind, value, plain CSS]. */
const RESOURCES = {
  layout: {
    bars: [
      'scrollbarColor',
      'scrollbarColors',
      [{ thumb: token('colors.ink'), track: token('colors.mark') }],
      'var(--ink) var(--mark)',
    ],
  },
  text: {
    dots: ['hyphenateCharacter', 'hyphen', ['\u2010\u00b7'], '"\u2010\u00b7"'],
    nothing: ['hyphenateCharacter', 'hyphen', [''], '""'],
  },
};

/** [property, token, plain CSS]. */
const TOKENS = {
  layout: [
    ['containIntrinsicSize', 'sizes.card', 'var(--card)'],
    ['containIntrinsicWidth', 'spacing.gap', 'var(--gap)'],
    ['containIntrinsicHeight', 'sizes.card', 'var(--card)'],
    ['containIntrinsicInlineSize', 'sizes.card', 'var(--card)'],
    ['containIntrinsicBlockSize', 'spacing.gap', 'var(--gap)'],
  ],
  text: [
    ['WebkitTextStrokeWidth', 'borderWidths.line', 'var(--line)'],
    ['WebkitTextStroke', 'borderWidths.line', 'var(--line)'],
  ],
};

/** Properties that take a color token. */
const COLORS = { text: ['WebkitTextFillColor', 'WebkitTextStrokeColor'] };

/** [property, record, plain CSS], for the mode that has records. */
const RECORDS = {
  text: [
    [
      'fontVariant',
      { fontVariantCaps: 'small-caps', fontVariantNumeric: 'tabular-nums' },
      'small-caps tabular-nums',
    ],
    ['fontVariant', { fontVariantCaps: 'normal' }, 'normal'],
    [
      'WebkitTextStroke',
      {
        WebkitTextStrokeWidth: token('borderWidths.line'),
        WebkitTextStrokeColor: token('colors.mark'),
      },
      'var(--line) var(--mark)',
    ],
    ['WebkitTextStroke', { WebkitTextStrokeWidth: '3px' }, '3px'],
  ],
};
/** Rows of `main` that a record above has as a field. */
const SUPPORT = {
  fontVariantCaps: { values: ['normal', 'small-caps'] },
  fontVariantNumeric: { values: ['tabular-nums'] },
};

/** The value that each case changes: without its rule, the element has it. */
const OTHER = {
  float: 'right',
  clear: 'both',
  zoom: '2',
  boxDecorationBreak: 'clone',
  page: 'other',
  containIntrinsicSize: '11px',
  containIntrinsicWidth: '12px',
  containIntrinsicHeight: '13px',
  containIntrinsicInlineSize: '14px',
  containIntrinsicBlockSize: '15px',
  overflowAnchor: 'none',
  scrollbarWidth: 'thin',
  scrollbarColor: 'red blue',
  WebkitTextFillColor: 'red',
  WebkitTextStrokeColor: 'blue',
  WebkitTextStrokeWidth: '7px',
  WebkitTextStroke: '6px green',
  fontPalette: 'dark',
  fontSizeAdjust: '0.9',
  fontVariant: 'all-petite-caps',
  hyphenateCharacter: '"+"',
  textAutospace: 'no-autospace',
  textBoxTrim: 'trim-end',
  textBoxEdge: 'ex alphabetic',
  textBox: 'trim-end ex text',
};
/** Another one, for a case whose own value is the first. */
const SECOND = {
  float: 'left',
  clear: 'none',
  boxDecorationBreak: 'slice',
  overflowAnchor: 'auto',
  scrollbarWidth: 'none',
  fontPalette: 'light',
  textAutospace: 'normal',
  textBoxTrim: 'none',
};

const VALUES = {
  '--ink': ['#123456', '#fedcba'],
  '--mark': ['#c80000', '#00c800'],
  '--card': ['120px', '45px'],
  '--gap': ['8px', '24px'],
  '--line': ['2px', '5px'],
};
const PATHS = {
  '--ink': 'colors.ink',
  '--mark': 'colors.mark',
  '--card': 'sizes.card',
  '--gap': 'spacing.gap',
  '--line': 'borderWidths.line',
};
const DEFINITION = {
  tokens: {
    colors: { ink: { value: '#123456' }, mark: { value: '#c80000' } },
    sizes: { card: { value: '120px' } },
    spacing: { gap: { value: '8px' } },
    borderWidths: { line: { value: '2px' } },
  },
  themes: {
    night: {
      tokens: {
        colors: { ink: { value: '#fedcba' }, mark: { value: '#00c800' } },
        sizes: { card: { value: '45px' } },
        spacing: { gap: { value: '24px' } },
        borderWidths: { line: { value: '5px' } },
      },
    },
  },
};

/** What some default target lacks: a property, or `property: value`. */
const LACKED = [
  'fontSizeAdjust',
  'textAutospace',
  'textBoxTrim',
  'textBoxEdge',
  'textBox',
  'zoom',
  'boxDecorationBreak',
  'overflowAnchor',
  'scrollbarWidth',
  'scrollbarColor',
];
const kebab = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const each = (table, read) =>
  Object.entries(table).flatMap(([group, entries]) =>
    read(entries).map((own) => ({ group, css: kebab(own.property), ...own })),
  );
/** Every request: its property, its authored value and its plain CSS value. */
const CASES = [
  ...each(LITERALS, (entries) =>
    Object.entries(entries).flatMap(([property, values]) =>
      values.map((value) => ({
        property,
        value,
        text: String(value).replace(/^0\./, '.'),
      })),
    ),
  ),
  ...each(TOKENS, (entries) =>
    entries.map(([property, name, text]) => ({
      property,
      value: token(name),
      category: name.split('.')[0],
      text,
    })),
  ),
  ...each(COLORS, (entries) =>
    entries.map((property) => ({
      property,
      value: token('colors.ink'),
      category: 'colors',
      text: 'var(--ink)',
    })),
  ),
  ...each(RESOURCES, (entries) =>
    Object.entries(entries).map(([name, [property, , , text]]) => ({
      property,
      value: ref(name),
      text,
    })),
  ),
];

const RECORD_CASES = each(RECORDS, (entries) =>
  entries.map(([property, fields, text]) => ({
    property,
    value: [fields],
    text,
  })),
);

/** The approval of every value above. */
const APPROVED = {};
const approve = (property, member, value) => {
  const own = ((APPROVED[property] ??= {})[member] ??= []);
  if (!own.includes(value)) own.push(value);
};
for (const { property, value, category } of CASES) {
  if (category != null) approve(property, 'tokens', category);
  else if (!Array.isArray(value)) approve(property, 'values', value);
}

module.exports = {
  APPROVED: { ...APPROVED, ...SUPPORT },
  OWN: Object.keys(APPROVED),
  RECORD_CASES,
  SUPPORT,
  CASES,
  DEFINITION,
  LACKED,
  LITERALS,
  OTHER,
  PATHS,
  RESOURCES,
  SECOND,
  TOKENS,
  VALUES,
  kebab,
  ref,
  resources: Object.fromEntries(
    Object.values(RESOURCES).flatMap((entries) =>
      Object.entries(entries).map(([name, [, kind, value]]) => [
        name,
        { kind, value },
      ]),
    ),
  ),
};
