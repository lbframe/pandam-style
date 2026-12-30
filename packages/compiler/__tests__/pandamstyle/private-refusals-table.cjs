/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The refusals of a private declaration (#503), generated: every way of saying
 * "private", times every fault, times every place. `NAME` is each name that the
 * private declaration holds, `VALUE` each value.
 */

'use strict';

const NAME = 'internalAccent';
const VALUE = '#c0ffee';
const LEAK = /internalAccent|c0ffee/i;

// The digests and the identifiers of a run are random hexadecimal text, in
// which `c0ffee` comes up by chance about once in sixty runs.
const RANDOM =
  /(?<![0-9a-z])(?:[0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![0-9a-z])/g;
const leaksIn = (text) => LEAK.test(text.replace(RANDOM, '<random>'));

const TOKEN_REF = Symbol.for('pandamstyle.tokenRef');
const token = (path) => ({ [TOKEN_REF]: path });
const ref = (name) => ['$resource', name];

// Clear, wrong and misspelled ways of saying that a declaration is private.
const MARKS = {
  private: { visibility: 'private' },
  'a wrong value': { visibility: 'privat' },
  'another case': { visibility: 'Private' },
  null: { visibility: null },
  true: { visibility: true },
  'a list': { visibility: ['private'] },
  'an object': { visibility: { is: 'private' } },
  'a token': { visibility: { value: 'private' } },
  'a misspelled key': { visiblity: 'private' },
  'another misspelled key': { Visibilty: 'private' },
  'another field': { private: true },
};

const UNSAFE = [
  '-->',
  '"\n',
  '@a',
  ';',
  'a(',
  ')',
  '{',
  '!important',
  '/* */',
  '\\61',
  'evil()',
  'url(x)',
];

// The values that an author can write where another one is expected.
const JUNK = {
  text: VALUE,
  number: 12345,
  'infinite number': Infinity,
  null: null,
  true: true,
  'empty list': [],
  list: [VALUE],
  'list of records': [{ [NAME]: VALUE }],
  record: { [NAME]: VALUE },
  'deep record': { [NAME]: { [NAME]: { [NAME]: VALUE } } },
  'condition map': { default: VALUE, [NAME]: VALUE },
  'map without default': { [NAME]: VALUE, wide: VALUE },
  ...Object.fromEntries(
    UNSAFE.map((text) => [`unsafe text ${text}`, `${text} ${VALUE}`]),
  ),
  token: token(`colors.${NAME}Missing`),
  resource: ref(`${NAME}Missing`),
};
const named = (prefix, junk, make) =>
  Object.fromEntries(
    Object.entries(junk).map(([name, value]) => [
      `${prefix} ${name}`,
      make(value),
    ]),
  );

const TOKEN_FAULTS = {
  'no field': {},
  'a misspelled value': { vale: VALUE },
  'an unknown child': { value: VALUE, [NAME]: { vale: VALUE } },
  'an empty segment': { '': { value: VALUE } },
  'an empty segment on a group': { [NAME]: { '': { [NAME]: VALUE } } },
  'a cycle': { ref: `colors.${NAME}` },
  'another category': { ref: 'spacing.md' },
  ...named('as value,', JUNK, (value) => ({ value })),
  ...named('as ref,', JUNK, (value) => ({ ref: value })),
  ...named('as unknown field,', JUNK, (value) => ({ [NAME]: value })),
};

const RESOURCE_FAULTS = {
  'no field': {},
  'no value': { kind: 'declarations' },
  'an unknown kind': { kind: NAME, value: VALUE },
  'an unknown field': { kind: 'tracks', value: ['1fr'], [NAME]: VALUE },
  'a cycle': { kind: 'declarations', value: { $use: ref(NAME) } },
  'another kind': { kind: 'tracks', value: ref('panel') },
  'a wrong frame': { kind: 'keyframes', value: { [NAME]: { opacity: 0 } } },
  'a value in a frame': {
    kind: 'keyframes',
    value: { from: { opacity: VALUE } },
  },
  'a condition in a frame': {
    kind: 'keyframes',
    value: { from: { display: { wide: 'block' } } },
  },
  'an unknown property': {
    kind: 'declarations',
    value: { [NAME]: VALUE },
  },
  'a wrong value': { kind: 'declarations', value: { display: VALUE } },
  'a token of another category': {
    kind: 'declarations',
    value: { padding: token('colors.ink') },
  },
  ...Object.assign(
    {},
    ...['declarations', 'keyframes', 'tracks', 'gradient', 'shadow'].map(
      (kind) => named(`${kind},`, JUNK, (value) => ({ kind, value })),
    ),
  ),
};

const STYLE_FAULTS = {
  'an unknown property': { [NAME]: VALUE },
  'an alias': { wordWrap: VALUE },
  'a deprecated property': { clip: VALUE },
  'a platform property': { WebkitAppRegion: VALUE },
  'a vendor property': { WebkitInternalAccent: VALUE },
  'a custom property': { [`--${NAME}`]: VALUE },
  'a property not admitted': { objectFit: VALUE },
  'a composite form': { border: VALUE },
  'an unknown condition': { [`_${NAME}`]: { display: 'block' } },
  'an unknown condition in a map': { display: { [NAME]: 'block' } },
  'a raw condition': { display: { [`&[data-${NAME}]`]: 'block' } },
  'a condition twice': {
    _wide: { display: { base: 'block', default: 'flex' } },
  },
  ...named('an unsafe condition', UNSAFE, (text) => ({
    [`:hover ${NAME} ${text}`]: { display: 'block' },
  })),
  'a structure of a wrong form': { boxShadow: [{ x: VALUE, [NAME]: VALUE }] },
  'a wrong value': { display: VALUE },
  'a value for a token': { padding: VALUE },
  'a value in a mixed domain': { width: VALUE },
  'a missing token': { padding: token(`spacing.${NAME}`) },
  'a token of another category': { padding: token('colors.ink') },
  'a missing resource': { $use: ref(NAME) },
  'a malformed resource': { border: ['$resource', NAME, VALUE] },
  'a resource of another kind': { boxShadow: ref('panel') },
  'two faults': { boxShadow: ref('panel'), gap: { [NAME]: VALUE } },
};
const axes = { [NAME]: { [`${NAME}On`]: {}, [`${NAME}Off`]: {} } };
const RECIPE_FAULTS = {
  jsx: { jsx: VALUE },
  'slots twice': { slots: [NAME, NAME] },
  'slots of a wrong type': { slots: VALUE },
  'an unknown slot': { slots: ['root'], base: { [NAME]: {} } },
  'a slot that is no style': { slots: [NAME], base: { [NAME]: VALUE } },
  'an axis without a name': { variants: { '': {} } },
  'an axis that is no map': { variants: { [NAME]: VALUE } },
  'an unknown axis': {
    variants: axes,
    defaultVariants: { [`${NAME}X`]: VALUE },
  },
  'an unknown value': { variants: axes, defaultVariants: { [NAME]: VALUE } },
  'a default of a wrong type': {
    variants: { [NAME]: { 1: {} } },
    defaultVariants: { [NAME]: 1 },
  },
  'compounds that are no list': { compoundVariants: { [NAME]: VALUE } },
  'a compound without an axis': { compoundVariants: [{ css: {} }] },
  'a compound of no value': {
    variants: axes,
    compoundVariants: [{ [NAME]: [], css: {} }],
  },
  'a compound of one value twice': {
    variants: axes,
    compoundVariants: [{ [NAME]: [`${NAME}On`, `${NAME}On`], css: {} }],
  },
  'a compound twice': {
    variants: axes,
    compoundVariants: [
      { [NAME]: `${NAME}On`, css: {} },
      { [NAME]: `${NAME}On`, css: {} },
    ],
  },
  'responsive that is no list': { variants: axes, responsive: VALUE },
  'an unknown responsive condition': { variants: axes, responsive: [NAME] },
  ...named('as base,', JUNK, (base) => ({ base })),
  ...named('as variants,', JUNK, (variants) => ({ variants })),
  ...named('in the base,', STYLE_FAULTS, (base) => ({ base })),
  ...named('in a variant,', STYLE_FAULTS, (style) => ({
    variants: { [NAME]: { [`${NAME}On`]: style } },
  })),
  ...named('in a slot of a compound,', STYLE_FAULTS, (style) => ({
    slots: [NAME],
    variants: axes,
    compoundVariants: [{ [NAME]: `${NAME}On`, css: { [NAME]: style } }],
  })),
};

const THEME_FAULTS = {
  ...named('as parent,', JUNK, (value) => ({ extends: value })),
  ...named('as overrides,', JUNK, (value) => ({ tokens: value })),
  'an unknown parent': { extends: `${NAME}Missing` },
  'its own parent': { extends: NAME },
  'an unknown override': {
    tokens: { colors: { [NAME]: { value: VALUE } } },
  },
  'a missing reference': {
    tokens: { colors: { ink: { ref: `colors.${NAME}` } } },
  },
  'another category': { tokens: { colors: { ink: { ref: 'spacing.md' } } } },
  'a cycle': {
    tokens: {
      colors: { ink: { ref: 'colors.base' }, base: { ref: 'colors.ink' } },
    },
  },
};

const base = (systemId) => ({
  systemId,
  tokens: {
    colors: { ink: { value: '#123456' }, base: { value: '#abcdef' } },
    spacing: { md: { value: '8px' } },
    sizes: { md: { value: '9px' } },
  },
  themes: {},
  conditions: { wide: '@media (min-width: 700px)' },
  recipes: {},
  resources: {
    panel: { kind: 'declarations', value: { display: 'block' } },
    low: {
      kind: 'shadow',
      value: [{ x: token('spacing.md'), y: 0, color: token('colors.ink') }],
    },
  },
  propertyDomains: { width: { values: ['auto'], tokens: ['sizes'] } },
});

// Where a private token, or a part of it, can be. Each gets the marked body.
const TOKEN_PLACES = {
  'a token': (d, body) => {
    d.tokens.colors[NAME] = body;
  },
  'a dotted token': (d, body) => {
    d.tokens.colors[`${NAME}.deep`] = body;
  },
  'a nested token': (d, body) => {
    d.tokens.colors.group = { [NAME]: body };
  },
  'a declaration twice': (d, body) => {
    d.tokens.colors = {
      [`${NAME}.a`]: { value: '#fff' },
      [NAME]: { a: body },
      ink: { value: '#000' },
      base: { value: '#000' },
    };
  },
};
// The mark is on something else than the fault.
const AROUND = {
  'inside the value': (d, body, mark) => {
    d.tokens.colors[NAME] = { value: { ...Object(body), ...mark } };
  },
  'inside a private group': (d, body, mark) => {
    d.tokens.colors.group = { ...mark, [NAME]: body };
  },
  'inside a private category': (d, body, mark) => {
    d.tokens.shades = { ...mark, [NAME]: body };
  },
  'an override of a private token': (d, body, mark) => {
    d.tokens.colors[NAME] = { value: '#fff', ...mark };
    d.themes.dark = { tokens: { colors: { [NAME]: body } } };
  },
  'an override under a malformed private token': (d, body, mark) => {
    d.tokens.colors[NAME] = { ...mark };
    d.themes.dark = { tokens: { colors: { [NAME]: { [NAME]: body } } } };
  },
};
// A public declaration that refers to a private token.
const REFERENCES = {
  'a public token on it': (d) => {
    d.tokens.spacing.gap = { ref: `colors.${NAME}` };
  },
  'a public token under it': (d) => {
    d.tokens.colors.alias = { ref: `colors.${NAME}.none` };
  },
  'a public override on it': (d) => {
    d.themes.dark = { tokens: { spacing: { md: { ref: `colors.${NAME}` } } } };
  },
  'a public resource on it': (d) => {
    d.resources.lines = { kind: 'tracks', value: [token(`colors.${NAME}`)] };
  },
  'a public recipe on it': (d) => {
    d.recipes.open = { base: { padding: token(`colors.${NAME}`) } };
  },
  'a policy on it': (d) => {
    d.enhancements = [
      { feature: `value:token(colors.${NAME})/none`, fallback: {} },
    ];
  },
};

function rows(marks = MARKS) {
  const out = [];
  const add = (family, fault, says, edit, options) => {
    const definition = base('private-refusals');
    edit(definition);
    out.push({ family, fault, says, definition, options });
  };
  for (const [says, mark] of Object.entries(marks)) {
    for (const [fault, body] of Object.entries(TOKEN_FAULTS)) {
      for (const [place, put] of Object.entries(TOKEN_PLACES))
        add('token', `${place}, ${fault}`, says, (d) =>
          put(d, { ...body, ...mark }),
        );
      for (const [place, put] of Object.entries(AROUND))
        add('token', `${place}, ${fault}`, says, (d) => put(d, body, mark));
    }
    for (const [fault, junk] of Object.entries(JUNK))
      for (const [place, put] of Object.entries(AROUND))
        add('token', `${place}, plain ${fault}`, says, (d) =>
          put(d, junk, mark),
        );
    for (const [place, put] of Object.entries(REFERENCES))
      for (const [state, body] of [
        ['valid', { value: VALUE }],
        ['malformed', { vale: VALUE }],
      ])
        add('reference', `${place}, ${state}`, says, (d) => {
          d.tokens.colors[NAME] = { ...body, ...mark };
          put(d);
        });
    for (const [family, collection, faults, listed] of [
      ['resource', 'resources', RESOURCE_FAULTS, { kind: NAME, value: VALUE }],
      ['recipe', 'recipes', RECIPE_FAULTS, { base: VALUE }],
      ['theme', 'themes', THEME_FAULTS, { extends: VALUE }],
    ]) {
      for (const [fault, body] of Object.entries(faults))
        add(family, fault, says, (d) => {
          d[collection][NAME] = { ...body, ...mark };
        });
      add(family, 'a list around it', says, (d) => {
        d[collection][NAME] = [{ ...listed, ...mark }];
      });
    }
    add('resource', 'a wrong name', says, (d) => {
      d.resources[`${NAME} ${VALUE}`] = {
        kind: 'tracks',
        value: ['1fr'],
        ...mark,
      };
    });
    add(
      'recipe',
      'a composite in a historical mode',
      says,
      (d) => {
        d.recipes[NAME] = { base: { flex: [1, 1, '0%'] }, ...mark };
      },
      { styleResolution: 'application-order' },
    );
  }
  return out;
}

module.exports = { LEAK, NAME, VALUE, base, leaksIn, rows };
