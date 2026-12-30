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

const path = require('node:path');
const ts = require('typescript');
const { loadCompiler } = require('./session-helpers');
const { CATEGORY_SAMPLES, KIND_EXAMPLES } = require('./projection-contract');

const compiler = loadCompiler();
const { token, tokenPathOf, resourceKinds, descriptorKeys, descriptorOf } =
  compiler;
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

const resources = (visibility = 'public') =>
  Object.fromEntries(
    kinds().flatMap((kind) => [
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
  );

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

/** The definitions, by name. Each one puts the rows in another state. */
function definitions() {
  const base = { tokens: tokens(), ...VOCABULARY };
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
    resources: { ...base, resources: resources() },
    'opt-in': {
      ...base,
      resources: resources(),
      propertyDomains: domainsOf(
        standard((key, row) => (isOptIn(row) ? approve(key, row) : null)),
      ),
    },
    approved: {
      ...base,
      resources: resources(),
      propertyDomains: domainsOf(
        standard((key, row) =>
          suppliedRow(key, row) ? null : approve(key, row),
        ),
      ),
    },
    narrowed: {
      ...base,
      resources: resources(),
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
    private: { ...base, resources: resources('private') },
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
      name === 'platform'
        ? {
            targets: compiler.targets.resolveTargets({
              profiles: ['pandamstyle:electron@1'],
            }).record,
          }
        : {},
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

  // The keys that only a resource supplies, with the structure in the page.
  for (const kind of names.length === 0 ? [] : kinds())
    for (const key of [
      ...resourceKinds[kind].properties,
      ...(resourceKinds[kind].approved ?? []),
      ...Object.keys(resourceKinds[kind].named ?? {}),
    ]) {
      if (Object.hasOwn(rows, key) || typeof key !== 'string') continue;
      for (const name of supplied(key))
        add('resource', key, { [key]: ref(name) });
      add('private resource', key, { [key]: ref(`${HIDDEN}${kind}`) });
      add('missing resource', key, { [key]: ref('missing') });
      add('removal', key, { [key]: null });
      add('foreign value', key, { [key]: next(FOREIGN, 1)[0] });
    }
  for (const kind of kinds()) {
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

function sourceOf(value) {
  if (isToken(value)) return `token('${tokenPathOf(value, 'author')}')`;
  if (Array.isArray(value)) return `[${value.map(sourceOf).join(', ')}]`;
  if (isRecord(value))
    return `{ ${Object.entries(value)
      .map(([key, child]) => `${JSON.stringify(key)}: ${sourceOf(child)}`)
      .join(', ')} }`;
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

/**
 * Checks many pages in one program. A page is `{ design, lines }`: the
 * declarations of a system and one statement for each case. Returns the messages
 * by line of each page, and the faults of the declarations themselves.
 */
function checkTypes(pages) {
  const dir = path.join(REPO, 'packages/compiler/__tests__/.projections');
  const files = new Map();
  pages.forEach(({ design, header, lines }, i) => {
    if (design != null) files.set(path.join(dir, `design-${i}.d.ts`), design);
    files.set(
      path.join(dir, `page-${i}.ts`),
      [
        header ?? `import { create, token } from './design-${i}';`,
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

/** `[surface, side]` pairs of one case where a surface and the compiler part. */
const partings = (accepted, types, manifest) =>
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
      const parted = partings(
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
  HIDDEN,
  buildAll,
  casesOf,
  categories,
  checkTypes,
  compare,
  compilerVerdict,
  contractGaps,
  definitions,
  kinds,
  manifestReader,
  pageOf,
  sourceOf,
};
