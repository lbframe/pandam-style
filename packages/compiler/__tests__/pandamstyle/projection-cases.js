/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The cases of the conformance check (CE-12.1), generated from the catalog, the
 * registered kinds and the canonical snapshot, and the verdict of each surface
 * on them. Nothing here names a property or a kind: a new one is in the cases as
 * soon as it is registered.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const typescript = require('typescript');
const { loadCompiler } = require('./session-helpers');
const {
  CATEGORY_SAMPLES,
  KIND_EXAMPLES,
  ORIGIN,
  OTHER_EXAMPLES,
} = require('./projection-contract');
const { FORMS_HEADER, formsOf, sourceOf } = require('./projection-forms');
const { approvalsOf } = require('./pattern-fixture.cjs');

const compiler = loadCompiler();
const {
  OPTIONAL_PATTERN_IDS,
  descriptorKeys,
  descriptorOf,
  resourceKinds,
  token,
  tokenPathOf,
} = compiler;
const REPO = path.resolve(__dirname, '../../../..');
const ref = (name) => ['$resource', name];
const isRef = (value) => Array.isArray(value) && value[0] === '$resource';
const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isToken = (value) => tokenPathOf(value, 'author') != null;

/** `count` members, spread over the list. */
const spread = (list, count) =>
  list.length <= count
    ? [...list]
    : Array.from(
        { length: count },
        (_, i) => list[Math.floor((i * list.length) / count)],
      );

// ------------------------------------------------------- the definitions ---

const kinds = () =>
  Object.keys(resourceKinds).filter((kind) => !resourceKinds[kind].external);
/** The kinds that a case can write: `contractGaps` names one without a value. */
const described = () =>
  kinds().filter((kind) => Object.hasOwn(KIND_EXAMPLES, kind));
const categories = () => [
  ...new Set(
    descriptorKeys().flatMap((key) => descriptorOf(key).standard?.tokens ?? []),
  ),
];

const HIDDEN = 'hiddenProjectionSentinel';

function tokens() {
  return Object.fromEntries(
    categories().map((category) => [
      category,
      {
        a: { value: CATEGORY_SAMPLES[category] },
        b: { ref: `${category}.a` },
        [HIDDEN]: { value: CATEGORY_SAMPLES[category], visibility: 'private' },
      },
    ]),
  );
}

/** The files of a definition, by name alone: no case needs a disk. */
const FILES = {
  file(name) {
    const type = path.extname(name).slice(1);
    return { name: `assets/one.${type}`, sha256: name, type };
  },
  package: () => ({ name: 'one', version: '1.0.0', place: { root: '/' } }),
};

const FIRST_BYTES = {
  woff2: 'wOF2',
  otf: 'OTTO',
  png: '\x89PNG\r\n\x1a\n',
  svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
};
/** Writes the files that the examples name, for a check with a real project. */
function writeExampleFiles(root) {
  JSON.stringify(OTHER_EXAMPLES, (key, value) => {
    if (key !== 'file') return value;
    const target = path.join(root, value);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      Buffer.from(FIRST_BYTES[path.extname(value).slice(1)], 'latin1'),
    );
    return value;
  });
}

// A list of families takes a font and a variable of the host.
const FONT_LIST = [ref('variableOne'), ref('fontFaceOne'), 'serif'];
const withFonts = (own) => ({
  ...own,
  fontFamilies: { ...own.fontFamilies, listed: { value: FONT_LIST } },
});

const resources = (visibility = 'public') =>
  Object.fromEntries([
    ...OTHER_EXAMPLES.map(([kind, value], i) => [
      `other${i}`,
      { kind, value, visibility },
    ]),
    ...described().flatMap((kind) => [
      [`${kind}One`, { kind, value: KIND_EXAMPLES[kind], visibility }],
      ...(visibility === 'private'
        ? []
        : [
            [`${kind}Alias`, { kind, value: ref(`${kind}One`) }],
            [
              `${HIDDEN}${kind}`,
              {
                kind,
                value: ref(`${kind}One`),
                visibility: 'private',
              },
            ],
          ]),
    ]),
  ]);

const VOCABULARY = {
  conditions: {
    hover: ':hover',
    wide: '@media (min-width: 700px)',
    grid: '@supports (display: grid)',
    cardOn: { marker: 'card', relation: 'ancestor', selector: '[data-on]' },
  },
  markers: ['card'],
  themes: {
    dark: { tokens: { colors: { a: { value: '#654321' } } } },
    night: { extends: 'dark', tokens: { colors: { b: { ref: 'colors.a' } } } },
  },
  recipes: {
    button: {
      base: { opacity: 0.5 },
      variants: {
        size: { small: { opacity: 1 }, large: { opacity: 0 } },
        on: { true: { opacity: 1 }, false: { opacity: 0 } },
      },
      defaultVariants: { size: 'small' },
      compoundVariants: [{ size: 'large', on: true, css: { opacity: 1 } }],
    },
    card: {
      slots: ['root', 'body'],
      base: { root: { opacity: 1 }, body: { opacity: 0 } },
      variants: { only: { true: { root: { opacity: 0 } } } },
    },
    [`${HIDDEN}Recipe`]: { visibility: 'private', base: { opacity: 1 } },
  },
};

// Literals that some grammar of the catalog can read.
const LITERALS = [
  0,
  1,
  0.5,
  -1,
  2,
  '0',
  '1px',
  '-4px',
  '50%',
  '150ms',
  '-1s',
  '45deg',
  '1fr',
  '10px 20px',
  '-1 1',
  'x 45deg',
  'opacity',
  'opacity, color',
  'steps(2)',
  'cubic-bezier(0.1, 0.2, 0.3, 1)',
  'span 2',
  '1 / 2',
  // Several keywords, in the order of their grammar.
  'tabular-nums slashed-zero',
  'no-common-ligatures contextual',
  'jis78 ruby',
  'underline overline',
  'under left',
  'open dot',
  'over right',
  'inherit',
];
const VALUES_PER_ROW = 8;

/** What an author can approve on a row, found by asking the compiler. */
function approvable(key) {
  const { standard } = descriptorOf(key);
  const words = compiler.grammarOf(key)?.keywords ?? [];
  const pool = [...new Set([...standard.values, ...words, ...LITERALS])];
  const taken = pool.filter(
    (value) =>
      compiler.normalizePropertyDomains({ [key]: { values: [value] } })
        .diagnostics.length === 0,
  );
  const values = [];
  // `0` and `'0'` are one value of a length.
  for (const value of taken)
    if (!values.some((other) => String(other) === String(value)))
      values.push(value);
  return values;
}

/** The rows with a value that is no keyword, and no such value here to approve. */
const rowsWithoutLiteral = () =>
  descriptorKeys().filter((key) => {
    const { standard, composite } = descriptorOf(key);
    const { opaque = [], keywords } = compiler.grammarOf(key) ?? {};
    if (standard == null || composite != null || opaque.length === 0)
      return false;
    const words = new Set([...keywords, ...standard.values].map(String));
    return approvable(key).every((value) => words.has(String(value)));
  });

/** The entry of `propertyDomains` with these members, and what patterns emit. */
function entryOf(key, values, tokenCategories) {
  const emitted = Object.values(compiler.patternEmissions()).map(
    (byProperty) => byProperty[key] ?? { values: [], tokens: [] },
  );
  const all = {
    values: [...new Set([...values, ...emitted.flatMap((e) => e.values)])],
    tokens: [
      ...new Set([...tokenCategories, ...emitted.flatMap((e) => e.tokens)]),
    ],
  };
  return Object.fromEntries(
    Object.entries(all).filter(([, list]) => list.length > 0),
  );
}

const domainsOf = (select) =>
  Object.fromEntries(
    descriptorKeys()
      .filter((key) => descriptorOf(key).default != null)
      .map((key) => [key, select(key, descriptorOf(key))])
      .filter(([, entry]) => entry != null && Object.keys(entry).length > 0),
  );
const isOptIn = ({ default: { values, tokens: own } }) =>
  values.length + own.length === 0;

/**
 * Every pattern that a definition can name, and recipes whose selections change
 * with the width. A pattern reads names of the definition: a container and the
 * conditions. The entries of a pattern are in `pattern-fixture.cjs`.
 */
const withPatterns = (base) => {
  const { patternStyles } = compiler;
  const variants = {
    size: {
      small: patternStyles('divider', { thickness: token('borderWidths.a') }),
      large: patternStyles('bleed', { inline: token('spacing.a') }),
    },
    on: { true: { opacity: 1 }, false: { opacity: 0 } },
  };
  return {
    ...base,
    patterns: [...OPTIONAL_PATTERN_IDS],
    conditions: {
      ...base.conditions,
      wider: '@media (min-width: 1100px)',
      before: '::before',
      boxed: '@container panel (min-width: 300px)',
    },
    tokens: {
      ...base.tokens,
      zIndices: { ...base.tokens.zIndices, above: { value: 1 } },
    },
    resources: { empty: { kind: 'content', value: [''] } },
    propertyDomains: {
      ...approvalsOf(OPTIONAL_PATTERN_IDS),
      containerName: { values: ['panel'] },
    },
    recipes: {
      ...base.recipes,
      stepped: {
        responsive: ['wide', 'wider'],
        variants,
        defaultVariants: { size: 'small' },
        compoundVariants: [{ size: 'large', on: true, css: { opacity: 0.5 } }],
      },
      steppedCard: {
        slots: ['root', 'body'],
        responsive: ['wide'],
        variants: { only: { true: { root: { opacity: 0 } } } },
      },
      [`${HIDDEN}Stepped`]: {
        visibility: 'private',
        responsive: ['wide'],
        variants,
      },
    },
  };
};

/** The same names from a package (CE-10.3), beside those of the project. */
const withPackage = (base) => {
  const isGlobal = ({ kind }) => resourceKinds[kind].elements === true;
  // The project approves what writes a rule or a file, so it is not private.
  const given = Object.entries(resources()).filter(
    ([name, one]) => !(name.startsWith(HIDDEN) && isGlobal(one)),
  );
  const propertyDomains = { isolation: { values: ['isolate'] } };
  // A condition on a marker belongs to one of the two.
  const { cardOn, ...shared } = VOCABULARY.conditions;
  return {
    ...base,
    packages: {
      lib: {
        format: 1,
        url: 'file:///one.js',
        needs: { propertyDomains },
        ...VOCABULARY,
        conditions: { ...shared, libOn: cardOn },
        tokens: withFonts(base.tokens),
        resources: Object.fromEntries(given),
      },
    },
    approvedResources: given
      .filter(
        ([, one]) =>
          isGlobal(one) ||
          (resourceKinds[one.kind].ownName && !Array.isArray(one.value)) ||
          JSON.stringify(one.value).includes('"file":'),
      )
      .map(([name]) => `lib.${name}`),
    overrides: { tokens: { 'colors.lib.b': { ref: 'colors.a' } } },
    propertyDomains,
  };
};

/** The definitions, by name. Each one puts the rows in another state. */
function definitions() {
  const base = {
    tokens: tokens(),
    resourceOrigins: [ORIGIN],
    ...VOCABULARY,
  };
  const supplied = (visibility) => ({
    ...base,
    tokens: withFonts(base.tokens),
    resources: resources(visibility),
  });
  const standard = (select) => (key, row) =>
    row.status === 'standard' ? select(key, row) : null;
  // The entry of a row that a resource supplies is its whole domain: the kind
  // is out of it, so these rows stay as they are.
  const suppliedRow = (key, row) =>
    !isOptIn(row) &&
    kinds().some((kind) => resourceKinds[kind].properties.includes(key));
  const inExamples = new Set();
  JSON.stringify(KIND_EXAMPLES, (_, value) => {
    inExamples.add(value);
    return value;
  });
  const approve = (key, row) =>
    entryOf(
      key,
      [
        ...row.default.values,
        ...spread(
          approvable(key).filter((v) => !row.default.values.includes(v)),
          VALUES_PER_ROW,
        ),
      ],
      row.standard.tokens,
    );
  return {
    plain: { ...base },
    patterns: withPatterns(base),
    packages: withPackage(base),
    resources: supplied(),
    'opt-in': {
      ...supplied(),
      propertyDomains: domainsOf(
        standard((key, row) => (isOptIn(row) ? approve(key, row) : null)),
      ),
    },
    approved: {
      ...supplied(),
      propertyDomains: domainsOf(
        standard((key, row) =>
          suppliedRow(key, row) ? null : approve(key, row),
        ),
      ),
    },
    narrowed: {
      ...supplied(),
      propertyDomains: domainsOf(
        standard((key, row) =>
          isOptIn(row) || suppliedRow(key, row)
            ? null
            : entryOf(
                key,
                row.default.values.filter(
                  (value, i) => i === 0 || inExamples.has(value),
                ),
                row.default.tokens.slice(0, 1),
              ),
        ),
      ),
    },
    private: supplied('private'),
    platform: {
      ...base,
      propertyDomains: domainsOf((key, row) =>
        row.status === 'platform' ? approve(key, row) : null,
      ),
    },
  };
}

function buildAll(names = Object.keys(definitions())) {
  const all = definitions();
  return names.map((name) => ({
    name,
    definition: { systemId: `projection-${name}`, ...all[name] },
    system: compiler.buildDesignSystem(
      { systemId: `projection-${name}`, ...all[name] },
      {},
      {
        files: FILES,
        ...(name === 'platform'
          ? {
              targets: compiler.targets.resolveTargets({
                profiles: ['pandamstyle:electron@1'],
              }).record,
            }
          : {}),
      },
    ),
  }));
}

// ------------------------------------------------------------- the cases ---

const FOREIGN = [
  'zz',
  'none',
  'auto',
  'inherit',
  '0',
  0,
  1,
  '1px',
  0.123456,
  true,
  null,
  '',
  [],
  {},
  ['zz'],
  [{}],
  [{ zz: 1 }],
  ['zz', 'zz'],
  [['zz']],
];

/** `create` styles for each fact of a system: `{ label, property, style }`. */
function casesOf(
  { system, definition },
  { values = 4, foreign = 3, names: others = 2, known = null } = {},
) {
  const { snapshot } = system;
  const rows = snapshot.properties.descriptors;
  const names = Object.keys(definition.resources ?? {});
  const own = categories();
  const cases = [];
  const listed = new Set();
  let turn = 0;
  const next = (list, count) =>
    Array.from(
      { length: Math.min(count, list.length) },
      () => list[turn++ % list.length],
    );
  const add = (label, property, style) =>
    cases.push({ label, property, style });
  const supplied = (key) =>
    Object.entries(snapshot.registry.resourceGraph?.public ?? {})
      .filter(([, { properties }]) => properties.includes(key))
      .map(([name]) => name);
  const scalars = (key) => {
    const domain = rows[key]?.domain;
    return [
      ...(domain?.values ?? []).slice(0, 1),
      ...(domain?.tokens ?? []).slice(0, 1).map((c) => token(`${c}.a`)),
      ...supplied(key).slice(0, 1).map(ref),
    ];
  };

  for (const [key, row] of Object.entries(rows)) {
    // `known` holds the rows that an earlier system has shown in this state.
    const state = JSON.stringify([row, supplied(key)]);
    if (known?.has(state)) continue;
    known?.add(state);
    const put = (label, value) => add(label, key, { [key]: value });
    for (const value of spread(row.domain?.values ?? [], values))
      put('literal', value);
    for (const category of row.domain?.tokens ?? []) {
      put('token', token(`${category}.a`));
      // The paths of a category are one list, whatever row reads it.
      if (known != null && listed.has(category)) continue;
      listed.add(category);
      put('alias', token(`${category}.b`));
      put('private token', token(`${category}.${HIDDEN}`));
    }
    for (const category of next(own, others))
      put('foreign token', token(`${category}.a`));
    for (const value of next(FOREIGN, foreign)) put('foreign value', value);
    put('removal', null);
    for (const name of supplied(key)) put('resource', ref(name));
    for (const name of next(names, others)) put('foreign resource', ref(name));
    composites(row, scalars, put);
  }

  // Each key of each kind, and the structure of the kind in the page.
  for (const kind of names.length === 0 ? [] : described())
    for (const key of [
      ...resourceKinds[kind].properties,
      ...(resourceKinds[kind].approved ?? []),
      ...Object.keys(resourceKinds[kind].named ?? {}),
    ]) {
      // From the registration, not from what the system says that it supplies.
      add('resource', key, { [key]: ref(`${kind}One`) });
      if (Object.hasOwn(rows, key)) continue;
      for (const name of supplied(key))
        if (name !== `${kind}One`) add('resource', key, { [key]: ref(name) });
      add('private resource', key, { [key]: ref(`${HIDDEN}${kind}`) });
      add('missing resource', key, { [key]: ref('missing') });
      add('removal', key, { [key]: null });
      add('foreign value', key, { [key]: next(FOREIGN, 1)[0] });
    }
  for (const kind of described()) {
    const [key] = resourceKinds[kind].properties;
    if (key == null) continue;
    add('structure', key, { [key]: KIND_EXAMPLES[kind] });
    if (Array.isArray(KIND_EXAMPLES[kind]) && isRecord(KIND_EXAMPLES[kind][0]))
      add('structure', key, {
        [key]: [{ ...KIND_EXAMPLES[kind][0], zz: 1 }],
      });
  }
  conditionCases(snapshot, scalars, add);
  return cases;
}

function composites({ key, composite }, scalars, put) {
  if (composite == null || composite.kind === 'bundle') return;
  for (const name of Object.keys(composite.preset ?? {})) put('preset', name);
  const one = (keys) => scalars(keys[0])[0] ?? 'zz';
  if (composite.kind === 'tuple') {
    const { slots, min } = composite;
    for (let length = 0; length <= slots.length + 1; length++)
      put(
        length < min || length > slots.length ? 'tuple length' : 'tuple',
        Array.from({ length }, (_, i) => one([slots[i] ?? slots[0]])),
      );
    slots.forEach((slot, at) => {
      for (const value of [...scalars(slot), 'zz', null])
        put(
          'tuple member',
          slots.map((other, i) => (i === at ? value : one([other]))),
        );
    });
    return;
  }
  if (composite.kind !== 'record')
    throw new Error(
      `${key}: no case of a composite of the kind "${composite.kind}". Add it here and to docs/architecture/generated-projections.md.`,
    );
  const required = Object.fromEntries(
    composite.required.map((field) => [field, one(composite.fields[field])]),
  );
  const full = Object.fromEntries(
    Object.entries(composite.fields).map(([field, keys]) => [field, one(keys)]),
  );
  put('record', [full]);
  put('record', [required]);
  put('record twice', [full, full]);
  put('record field', [{ ...required, zz: 1 }]);
  for (const field of composite.required) {
    const { [field]: _left, ...others } = full;
    put('record without', [others]);
  }
  for (const [field, keys] of Object.entries(composite.fields))
    for (const value of [...scalars(keys[0]), 'zz', null])
      put('record member', [{ ...required, [field]: value }]);
  // What the catalog knows of the record and this system does not offer.
  for (const field of new Set([
    ...Object.keys(descriptorOf(key).composite.fields),
    ...composite.resets,
  ]))
    if (!Object.hasOwn(composite.fields, field))
      put('record field', [
        {
          ...required,
          [field]:
            descriptorOf(field)?.standard == null
              ? 'zz'
              : (approvable(field)[0] ?? 'zz'),
        },
      ]);
}

function conditionCases(snapshot, scalars, add) {
  const [a, b] = snapshot.vocabulary.conditionNames;
  const shapes = (value) => ({
    'condition map': [
      { base: value, [a]: value },
      { default: value },
      { [a]: { [b]: value } },
      { [a]: value, zz: value },
      { base: value, default: value },
      { ':hover': value },
      { [a]: [] },
      {},
    ],
  });
  const seen = new Set();
  for (const row of Object.values(snapshot.properties.descriptors)) {
    // One row of each shape of a domain is enough.
    const shape = `${row.domain?.values.length > 0}${row.domain?.tokens.length > 0}${row.composite?.kind}${row.form}`;
    if (seen.has(shape)) continue;
    seen.add(shape);
    const { key } = row;
    const value = scalars(key)[0];
    if (value === undefined) continue;
    for (const [label, maps] of Object.entries(shapes(value)))
      for (const map of maps) add(label, key, { [key]: map });
    for (const block of [`_${a}`, '_zz', '_base', a, '_', `__${a}`])
      add('condition block', key, { [block]: { [key]: value } });
    add('condition block', key, { [`_${a}`]: { [`_${b}`]: { [key]: value } } });
    add('condition block', key, { [`_${a}`]: { [key]: { [b]: value } } });
    add('condition block', key, { [`_${a}`]: value });
  }
}

// ---------------------------------------------------------- the verdicts ---

/** `null` when the compiler takes the style, else its diagnostics. */
function compilerVerdict(system, style) {
  try {
    system.create({ box: style });
    return null;
  } catch (error) {
    if (error.diagnostics == null)
      return [{ rule: 'raw error', context: { reason: String(error) } }];
    return error.diagnostics;
  }
}

/** What a reader of the manifest alone expects. */
function manifestReader({
  conditions,
  tokens: known,
  properties,
  resources: named = {},
}) {
  const { byProperty } = properties;
  const names = new Set(conditions.map(({ name }) => name));
  const supplies = (value, key) =>
    value.length === 2 &&
    Object.hasOwn(named, value[1]) &&
    named[value[1]].properties.includes(key);
  const suppliedKeys = new Set(
    Object.values(named).flatMap((resource) => resource.properties),
  );
  const scalar = (key, value) => {
    const { values = [], tokens: own = [] } = byProperty[key] ?? {};
    if (isRef(value)) return supplies(value, key);
    if (isToken(value)) {
      const id = tokenPathOf(value, 'author');
      return Object.hasOwn(known, id) && own.includes(known[id].category);
    }
    return values.includes(value) || (value === 0 && values.includes('0'));
  };
  const leaf = (key, value) => {
    // A declaration set is no declaration: `null` has nothing to remove.
    if (value === null) return key !== '$use';
    if (scalar(key, value)) return true;
    const form = byProperty[key]?.composite;
    if (form == null) return false;
    if (typeof value === 'string')
      return Object.hasOwn(form.preset ?? {}, value);
    if (!Array.isArray(value)) return false;
    if (form.kind === 'tuple')
      return (
        value.length >= form.min &&
        value.length <= form.slots.length &&
        form.slots.every((slot, i) => {
          const at = i < value.length ? i : i === 3 && value.length > 1 ? 1 : 0;
          return scalar(slot, value[at]);
        })
      );
    if (form.kind !== 'record') return false;
    const [fields] = value;
    return (
      value.length === 1 &&
      isRecord(fields) &&
      form.required.every((field) => Object.hasOwn(fields, field)) &&
      Object.entries(fields).every(
        ([field, member]) =>
          Object.hasOwn(form.fields, field) &&
          form.fields[field].every((key) => scalar(key, member)),
      )
    );
  };
  // A map has an arm, and one base arm at most.
  const isMap = (value) =>
    Object.keys(value).length > 0 &&
    !(Object.hasOwn(value, 'base') && Object.hasOwn(value, 'default'));
  const valueOf = (key, value) =>
    isRecord(value) && !isToken(value)
      ? isMap(value) &&
        Object.entries(value).every(
          ([name, arm]) =>
            (names.has(name) || name === 'base' || name === 'default') &&
            valueOf(key, arm),
        )
      : leaf(key, value);
  const accepts = (style) =>
    Object.entries(style).every(([key, value]) => {
      if (Object.hasOwn(byProperty, key) || suppliedKeys.has(key))
        return byProperty[key]?.form === 'rejected-composite' &&
          byProperty[key].composite == null
          ? false
          : valueOf(key, value);
      return (
        key.startsWith('_') &&
        names.has(key.slice(1)) &&
        isRecord(value) &&
        !isToken(value) &&
        accepts(value)
      );
    });
  return accepts;
}

/**
 * Checks many pages in one program. A page is `{ design, lines }`: the
 * declarations of a system and one statement for each case; its header imports
 * from './design'. Returns the messages by line of each page, and the faults of
 * the declarations themselves. `others` are options of the compiler, and
 * `typescript` can be another version.
 */
function checkTypes(pages, { typescript: ts = typescript, ...others } = {}) {
  const dir = path.join(REPO, 'packages/compiler/__tests__/.projections');
  const files = new Map();
  pages.forEach(({ design, header, lines }, i) => {
    if (design != null) files.set(path.join(dir, `design-${i}.d.ts`), design);
    files.set(
      path.join(dir, `page-${i}.ts`),
      [
        (header ?? "import { create, token } from './design';").replaceAll(
          "'./design'",
          `'./design-${i}'`,
        ),
        ...lines,
      ].join('\n'),
    );
  });
  const options = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
    lib: ['lib.es2022.d.ts'],
    baseUrl: REPO,
    paths: {
      '@pandamstyle/core': ['packages/core/src/types.ts'],
      '@pandamstyle/compiler': ['packages/compiler/types/index.d.ts'],
      '@pandamstyle/compiler/config': ['packages/compiler/types/config.d.ts'],
    },
    ...others,
  };
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (file) => files.has(file) || fileExists.call(host, file);
  const { directoryExists } = host;
  host.directoryExists = (name) =>
    name === dir || directoryExists.call(host, name);
  host.readFile = (file) => files.get(file) ?? readFile.call(host, file);
  host.getSourceFile = (file, ...rest) =>
    files.has(file)
      ? ts.createSourceFile(file, files.get(file), rest[0], true)
      : getSourceFile.call(host, file, ...rest);
  const program = ts.createProgram([...files.keys()], options, host);
  const faults = [];
  const messages = pages.map((_, i) => {
    const byLine = new Map();
    for (const name of [`design-${i}.d.ts`, `page-${i}.ts`]) {
      const file = program.getSourceFile(path.join(dir, name));
      if (file == null) continue;
      for (const found of [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
      ]) {
        const text = ts.flattenDiagnosticMessageText(found.messageText, '\n');
        const { line } = file.getLineAndCharacterOfPosition(found.start);
        if (name.startsWith('design') || line === 0)
          faults.push(`${name}:${line + 1} ${text}`);
        else if (!byLine.has(line - 1)) byLine.set(line - 1, text);
      }
    }
    return byLine;
  });
  return { messages, faults };
}

const pageOf = ({ system }, cases) => ({
  design: compiler.generateDesignSystemDeclarations(system.snapshot),
  lines: cases.map(({ style }) => `create({ box: ${sourceOf(style)} });`),
});

// ------------------------------------------------- patterns and selections ---

/**
 * The calls of `patterns` and `recipes` in a system: each value of each
 * parameter and axis, alone and in the maps of conditions, and what none takes.
 */
function callCases({ snapshot }) {
  const { patterns, recipes, conditions } = snapshot.tooling.manifest;
  const cases = [{ of: 'patterns', id: 'absent' }];
  const maps = (value, [first, second = first]) => [
    { base: value },
    { default: value },
    { [first]: value },
    { base: value, [first]: value, [second]: value },
    { [first]: { [second]: value } },
    { base: value, default: value },
    { base: value, zz: value },
    { base: 'zz' },
    { [first]: 'zz' },
    {},
  ];
  const foreign = ['zz', '', 7, true, null, [], { zz: 'zz' }, ['zz']];
  const put = (of, id, name, values, conditionNames) => {
    for (const value of [...values, ...foreign])
      cases.push({ of, id, name, options: { [name]: value } });
    for (const value of [values[0], values.at(-1)])
      for (const map of maps(value, conditionNames))
        cases.push({ of, id, name, options: { [name]: map } });
  };
  const tokensOf = (category) =>
    ['a', 'b', HIDDEN, 'absent'].map((id) => token(`${category}.${id}`));
  for (const [id, { parameters }] of Object.entries(patterns)) {
    cases.push(
      { of: 'patterns', id },
      { of: 'patterns', id, options: {} },
      { of: 'patterns', id, name: 'zz', options: { zz: 'zz' } },
    );
    for (const [name, { category, values }] of Object.entries(parameters))
      put(
        'patterns',
        id,
        name,
        category == null
          ? values
          : [
              // The first one is right: it goes in the maps.
              ...tokensOf(category),
              token(category === 'spacing' ? 'colors.a' : 'spacing.a'),
            ],
        conditions,
      );
  }
  for (const [id, { axes, responsive }] of Object.entries(recipes)) {
    cases.push(
      { of: 'recipes', id },
      { of: 'recipes', id, options: {} },
      { of: 'recipes', id, name: 'zz', options: { zz: 'zz' } },
    );
    for (const [name, values] of Object.entries(axes)) {
      const own = values.map((value) =>
        value === 'true' || value === 'false' ? value === 'true' : value,
      );
      put('recipes', id, name, own, responsive ?? conditions);
      // A condition of the definition that the recipe does not name.
      cases.push({
        of: 'recipes',
        id,
        name,
        options: { [name]: { base: own[0], hover: own[0] } },
      });
    }
  }
  return cases;
}

/** `null` when the compiler takes the call, else its diagnostics. */
function callVerdict(system, { of, id, options }) {
  try {
    if (of === 'recipes') {
      system.recipes[id](options);
      return null;
    }
    const { declarations } = compiler.createPatternIR(id, options, {
      registry: system.registry,
      refKind: 'author',
    });
    system.create({ box: declarations });
    return null;
  } catch (error) {
    if (error.diagnostics != null) return error.diagnostics;
    return error.rule == null
      ? [{ rule: 'raw error', context: { reason: String(error) } }]
      : [error];
  }
}

/** What a reader of the manifest alone expects of a call. */
function callReader(manifest) {
  const readValue = (value, { category, values }) => {
    if (category == null) return values.includes(value);
    const path = tokenPathOf(value, 'author');
    return (
      path?.split('.')[0] === category && Object.hasOwn(manifest.tokens, path)
    );
  };
  const readMap = (value, names, read) =>
    isRecord(value) &&
    !isToken(value) &&
    Object.keys(value).length > 0 &&
    !(Object.hasOwn(value, 'base') && Object.hasOwn(value, 'default')) &&
    Object.entries(value).every(
      ([name, own]) =>
        (['base', 'default'].includes(name) || names.includes(name)) &&
        read(own),
    );
  return ({ of, id, options = {} }) => {
    if (!Object.hasOwn(manifest[of], id)) return false;
    const { parameters, axes, responsive } = manifest[of][id];
    return Object.entries(options).every(([name, value]) => {
      if (of === 'recipes') {
        if (!Object.hasOwn(axes, name)) return false;
        const read = (own) =>
          ['string', 'boolean'].includes(typeof own) &&
          axes[name].includes(String(own));
        return (
          read(value) ||
          (responsive !== undefined && readMap(value, responsive, read))
        );
      }
      if (!Object.hasOwn(parameters, name)) return false;
      const { responsive: takesMap } = parameters[name];
      const read = (own) =>
        readValue(own, parameters[name]) ||
        (takesMap && readMap(own, manifest.conditions, read));
      return read(value);
    });
  };
}

const callSource = ({ of, id, options }) =>
  `${of}[${JSON.stringify(id)}](${options === undefined ? '' : sourceOf(options)});`;

/**
 * Compares the three surfaces on every call of these systems. `partings` are the
 * differences that no line of `intended` explains, and `unused` the lines that
 * no call needs.
 */
function compareCalls(systems, intended = []) {
  const pages = systems.map((entry) => ({
    entry,
    cases: callCases(entry.system),
  }));
  const { messages, faults } = checkTypes(
    pages.map(({ entry, cases }) => ({
      header: "import { patterns, recipes, token } from './design';",
      design: compiler.generateDesignSystemDeclarations(entry.system.snapshot),
      lines: cases.map(callSource),
    })),
  );
  const partings = [];
  const refusals = [];
  const accepted = [];
  const used = new Set();
  pages.forEach(({ entry, cases }, page) => {
    const reads = callReader(entry.system.snapshot.tooling.manifest);
    cases.forEach((call, line) => {
      const refusal = callVerdict(entry.system, call);
      if (refusal == null) accepted.push(call);
      else refusals.push({ call, refusal });
      const problem = refusal?.[0].context?.problem ?? null;
      for (const { surface, side } of partingsOf(
        refusal == null,
        !messages[page].has(line),
        reads(call),
      )) {
        const reason = intended.find(
          (one) =>
            one.surface === surface &&
            one.side === side &&
            one.of === call.of &&
            one.problems.includes(problem),
        );
        if (reason == null)
          partings.push([entry.name, callSource(call), surface, side, problem]);
        else used.add(reason);
      }
    });
  });
  return {
    accepted,
    faults,
    partings,
    refusals,
    unused: intended.filter((one) => !used.has(one)),
  };
}

/** `[surface, side]` pairs of one case where a surface and the compiler part. */
const partingsOf = (accepted, types, manifest) =>
  [
    ['types', types],
    ['manifest', manifest],
  ]
    .filter(([, verdict]) => verdict !== accepted)
    .map(([surface, verdict]) => ({
      surface,
      side: verdict ? 'wider' : 'narrower',
    }));

/**
 * Compares the surfaces on every case of these systems. Returns the counts and
 * the differences that no line of `intended` explains, with the lines unused.
 */
function compare(systems, options, intended) {
  const known = options.everyRow === false ? new Set() : null;
  const runs = systems.map((entry) => ({
    ...entry,
    cases: casesOf(entry, { ...options, known }),
  }));
  const { messages, faults } = checkTypes(
    runs.map((run) => pageOf(run, run.cases)),
  );
  const unexplained = [];
  const used = new Set();
  const counts = { cases: 0, accepted: 0 };
  runs.forEach(({ name, system, cases }, page) => {
    const reads = manifestReader(system.snapshot.tooling.manifest);
    cases.forEach(({ label, style }, line) => {
      const found = compilerVerdict(system, style);
      const rule = found == null ? null : found[0].rule;
      counts.cases += 1;
      if (found == null) counts.accepted += 1;
      const parted = partingsOf(
        found == null,
        !messages[page].has(line),
        reads(style),
      );
      if (rule === 'raw error')
        parted.push({ surface: 'compiler', side: 'raw' });
      for (const { surface, side } of parted) {
        const at = intended.findIndex(
          (entry) =>
            entry.surface === surface &&
            entry.side === side &&
            entry.label === label &&
            entry.rule === rule,
        );
        if (at === -1)
          unexplained.push(
            `${name}: ${surface} ${side} than the compiler (${rule ?? 'accepted'}) on ${label} ${sourceOf(style)}${found == null ? '' : ` ${found[0].context?.reason ?? ''}`}`,
          );
        else used.add(at);
      }
    });
  });
  return {
    counts,
    faults,
    unexplained,
    unused: intended.filter((_, at) => !used.has(at)),
  };
}

const PAGE_LINES = 4000;

/**
 * The accepted styles of these systems, written through the exported types.
 * Returns the count, the faults, and each form that the types refuse.
 */
function compareForms(systems, options, { count, ...checks } = {}) {
  const known = options.everyRow === false ? new Set() : null;
  const runs = systems.map((entry) => {
    const { system } = entry;
    const takes = ({ style }) => compilerVerdict(system, style) == null;
    const styles = casesOf(entry, { ...options, known })
      .filter(takes)
      .map(({ style }) => style);
    return {
      name: entry.name,
      design: compiler.generateDesignSystemDeclarations(system.snapshot),
      forms: formsOf(system, styles, count).filter(
        (form) =>
          takes(form) && !(checks.exactOptionalPropertyTypes && form.loose),
      ),
    };
  });
  // A longer page stops the flow analysis of TypeScript 5.0, and one program for
  // all the forms of a wide run does not fit in memory.
  const batches = [[]];
  let room = PAGE_LINES;
  for (const { forms, ...run } of runs)
    for (let at = 0; at < forms.length; at += PAGE_LINES) {
      const page = { ...run, forms: forms.slice(at, at + PAGE_LINES) };
      if (page.forms.length > room) {
        batches.push([]);
        room = PAGE_LINES;
      }
      batches.at(-1).push(page);
      room -= page.forms.length;
    }
  const seen = new Set();
  const refused = [];
  const faults = [];
  for (const batch of batches) {
    const checked = checkTypes(
      batch.map(({ design, forms }) => ({
        design,
        header: FORMS_HEADER,
        lines: forms.map(({ text }) => text),
      })),
      checks,
    );
    faults.push(...checked.faults);
    batch.forEach(({ name, forms }, page) => {
      forms.forEach(({ form, text }, line) => {
        seen.add(form);
        if (checked.messages[page].has(line))
          refused.push(`${name}: ${form}: ${text}`);
      });
    });
  }
  const cases = runs.reduce((count, { forms }) => count + forms.length, 0);
  return { cases, faults, refused, seen };
}

// ------------------------------------------------- the resources of a file ---

/** The value with one thing changed, at each place that is no reference. */
function* changesOf(value) {
  if (isRef(value) || isToken(value)) {
    yield* ['zz', null, ref('missing')];
    return;
  }
  if (typeof value !== 'object' || value === null) {
    yield* ['zz', '', -1, 0, true, null, [value], {}, ref('missing')];
    return;
  }
  const put = (key, child) => {
    const copy = Array.isArray(value) ? [...value] : { ...value };
    copy[key] = child;
    return copy;
  };
  for (const [key, child] of Object.entries(value))
    for (const other of changesOf(child)) yield put(key, other);
  if (Array.isArray(value)) {
    yield* [[], [...value, value.at(-1)], value.slice(0, -1), {}, 'zz'];
    return;
  }
  for (const key of Object.keys(value)) {
    const { [key]: _left, ...others } = value;
    yield others;
  }
  yield* [{ ...value, zz: 1 }, [value], 'zz', null];
}

const allExamples = () => [
  ...described().map((kind) => [kind, KIND_EXAMPLES[kind]]),
  ...OTHER_EXAMPLES,
];

/**
 * `{ kind, value, refusal }` for each example and each change of it. `refusal`
 * is the first diagnostic of the definition that holds it, or null.
 */
function resourceCases() {
  const { resources: context } = definitions().resources;
  // Only the resources that an example names, so a build stays small.
  const named = {};
  JSON.stringify(allExamples(), (_, value) => {
    if (isRef(value) && Object.hasOwn(context, value[1]))
      named[value[1]] = context[value[1]];
    return value;
  });
  const seen = new Set();
  const cases = [];
  for (const [kind, example] of allExamples())
    for (const value of [example, ...changesOf(example)]) {
      const source = `${kind} ${sourceOf(value)}`;
      if (seen.has(source)) continue;
      seen.add(source);
      let refusal = null;
      try {
        compiler.buildDesignSystem(
          {
            systemId: 'projection-one',
            conditions: VOCABULARY.conditions,
            markers: VOCABULARY.markers,
            tokens: tokens(),
            resourceOrigins: [ORIGIN],
            resources: { ...named, probe: { kind, value } },
          },
          {},
          { files: FILES },
        );
      } catch (error) {
        refusal = error.diagnostics?.[0] ?? { rule: `raw ${error}` };
      }
      cases.push({ kind, value, refusal, isExample: value === example });
    }
  return cases;
}

// ---------------------------------------------------------- the contract ---

const NAME_FACTS = 'packages/compiler/types/index.d.ts';

/**
 * What the registrations need and do not have, one line each. Every argument
 * but `sdkRefuses` is a registration, so a test can add one that forgets.
 */
function contractGaps({
  registered = resourceKinds,
  tokenCategories = categories(),
  examples = KIND_EXAMPLES,
  samples = CATEGORY_SAMPLES,
  sdkRefuses,
}) {
  const gaps = [];
  for (const category of tokenCategories)
    if (samples[category] === undefined)
      gaps.push(`category ${category}: no value in CATEGORY_SAMPLES`);
  for (const [kind, entry] of Object.entries(registered)) {
    if (entry.external) {
      if (Object.hasOwn(examples, kind))
        gaps.push(`kind ${kind}: an external kind has no example`);
      continue;
    }
    if (!Object.hasOwn(examples, kind)) {
      gaps.push(`kind ${kind}: no value in KIND_EXAMPLES`);
      continue;
    }
    const refusal = sdkRefuses(kind, examples[kind]);
    if (refusal != null)
      gaps.push(`kind ${kind}: ResourceDefinition in ${NAME_FACTS} ${refusal}`);
    if (entry.layers == null) continue;
    const { fields, types = [], type } = entry.layers;
    const text = types.join('\n');
    if (type == null || !text.includes(`type ${type} =`))
      gaps.push(`kind ${kind}: layers.types do not declare layers.type`);
    for (const field of fields)
      if (!new RegExp(`\\b${field}\\??:`).test(text))
        gaps.push(`kind ${kind}: layers.types have no field ${field}`);
  }
  for (const kind of Object.keys(examples))
    if (!Object.hasOwn(registered, kind))
      gaps.push(`kind ${kind}: an example of no registered kind`);
  return gaps;
}

module.exports = {
  callCases,
  callSource,
  callVerdict,
  FILES,
  HIDDEN,
  buildAll,
  casesOf,
  categories,
  checkTypes,
  compare,
  compareCalls,
  compareForms,
  compilerVerdict,
  contractGaps,
  definitions,
  kinds,
  manifestReader,
  pageOf,
  resourceCases,
  rowsWithoutLiteral,
  sourceOf,
  writeExampleFiles,
};
