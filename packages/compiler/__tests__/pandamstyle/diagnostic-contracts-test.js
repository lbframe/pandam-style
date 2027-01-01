/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-06.1: the machine contract of every public diagnostic code.
 *
 * The expectations below are written by hand. Each one is compared with the
 * record of a compiler run, and the last test of the file refuses a contract
 * that no run has shown.
 */

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  compiler,
  definitionWith,
  emptyMutation,
  follow,
  openAgentProject,
} = require('./agent-helpers');
const { openProject } = require('./session-helpers');

const KEYS = compiler.diagnosticContractKeys();
const PAGE = 'src/contract.tsx';
const HEADER =
  "import { create, recipes, props, token, themes, patterns } from '../generated/design.pandamstyle';\n";
const box = (body) => `${HEADER}export const s = create({ box: { ${body} } });`;
const COMPILER = path.resolve(__dirname, '../../src');

const observed = new Set();
const see = (records) => {
  for (const { code, rule } of records) observed.add(`${code}/${rule}`);
  return records;
};

const AMBIGUOUS = 'composition|compiler-capability';
/** `class`, or the alternatives of an ambiguous cause, or `unknown`. */
const causeOf = ({ cause }) =>
  cause.confidence === 'ambiguous'
    ? cause.alternatives.join('|')
    : (cause.class ?? 'unknown');
const summary = (record) => ({
  cause: causeOf(record),
  reason: record.cause.reason,
  fixes: record.fixes.map(({ kind, applicability, unavailable }) =>
    [kind, applicability, unavailable].filter(Boolean).join(' '),
  ),
  next: record.next.map(({ step }) => step),
  anchor: record.identity?.anchor ?? null,
});

function expectRecord(record) {
  const [fix] = record.fixes;
  // `repair` is the first fix in the shape of protocol v1.
  if (fix != null) {
    expect(record.repair).toMatchObject({
      kind: fix.kind,
      applicable: fix.applicability !== 'not-applicable',
      target: fix.target,
      reason: fix.unavailable,
    });
  }
  expect(record.autofix).toBeNull();
  expect(record.relations).toEqual([]);
  expect(record.cause.alternatives.length > 0).toBe(
    record.cause.confidence === 'ambiguous',
  );
  expect(record.cause.class == null).toBe(
    record.cause.confidence !== 'established',
  );
  for (const { kind, applicability, unavailable } of record.fixes) {
    expect(applicability === 'not-applicable').toBe(unavailable != null);
    // No fix gives a page a role, a visibility or a grant.
    expect(kind).not.toMatch(/role|visibility|grant|private/);
  }
}

// One entry per page contract: a refused source, the record it must give, and
// a source that follows the fix and that the compiler must accept.
const TOKEN_LIST = { kind: 'token', holds: 'spacing.md' };
const UNSAFE_CSS = {
  'tokenizer-error': '"unterminated',
  unbalanced: '[',
  'token-kind': '-->',
  breakout: ';',
  important: '!important',
  comment: '/* note */',
  escape: '\\61',
  'function-not-approved': 'var(--reference)',
  'url-token': 'url(x)',
};
const rawCondition = (text) => `:hover ${text}`;
const PAGES = {
  ...Object.fromEntries(
    [
      [
        'PMS_INVALID_RESOURCE/registry.resources',
        'border: ["$resource"]',
        'resource-reference-shape',
      ],
      [
        'PMS_MISSING_RESOURCE/registry.resources',
        'border: ["$resource", "notDeclared"]',
        'resource-unavailable',
      ],
      [
        'PMS_RESOURCE_KIND/registry.resources',
        'border: ["$resource", "publicGradient"]',
        'resource-kind-mismatch',
      ],
      [
        'PMS_INVALID_RESOURCE/supported-properties.resource-form',
        'backgroundImage: []',
        'resource-value-shape',
      ],
    ].map(([key, source, reason]) => [
      key,
      {
        source: box(source),
        cause: 'composition',
        reason,
        fixes: ['unknown not-applicable unknown'],
        next: ['edit-source'],
      },
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(UNSAFE_CSS).map(([reason, text]) => [
      `PMS_UNKNOWN_CONDITION/value-safety.${reason}`,
      {
        source: box(
          `${JSON.stringify(rawCondition(text))}: { display: 'flex' }`,
        ),
        cause: 'composition',
        reason,
        fixes: ['unknown not-applicable unknown'],
        next: ['report'],
      },
    ]),
  ),
  'PMS_UNSUPPORTED_PROPERTY/supported-properties.custom-property': {
    source: box("'--size': '16px'"),
    cause: 'composition',
    reason: 'compiler-owned-custom-property',
    fixes: ['unknown not-applicable unknown'],
    next: ['report'],
  },
  'PMS_UNSUPPORTED_PROPERTY/supported-properties.vendor-extension': {
    source: box("WebkitWidth: '16px'"),
    accepted: box("width: '16px'"),
    cause: 'unknown',
    reason: 'replacement-unvalidated',
    fixes: ['rename-property placeholder'],
    next: ['edit-source'],
  },
  'PMS_FORBIDDEN_VALUE/category-strict': {
    source: box("padding: '3px'"),
    accepted: box("padding: token('spacing.md')"),
    list: TOKEN_LIST,
    cause: 'unknown',
    reason: 'token-required',
    fixes: ['replace-with-token placeholder'],
    next: ['discover'],
  },
  'PMS_FORBIDDEN_VALUE/structural-domain': {
    source: box("display: 'middle'"),
    choice: (value) => box(`display: '${value}'`),
    anchor: 'structural',
    cause: 'composition',
    reason: 'outside-structural-domain',
    fixes: ['replace-with-value valid-choice'],
    next: ['choose-candidate', 'edit-source'],
  },
  'PMS_FORBIDDEN_VALUE/property-domain': {
    source: box("margin: '3px'"),
    choice: (value) => box(`margin: '${value}'`),
    anchor: 'structural',
    cause: 'composition',
    reason: 'outside-property-domain',
    fixes: [
      'replace-with-value valid-choice',
      'replace-with-token placeholder',
    ],
    next: ['choose-candidate', 'edit-source'],
  },
  'PMS_UNKNOWN_TOKEN/registry.tokens': {
    source: box("padding: token('spacing.absent')"),
    choice: (value) => box(`padding: token('${value}')`),
    anchor: 'structural',
    cause: 'composition',
    reason: 'token-unavailable',
    fixes: ['use-declared-token valid-choice'],
    next: ['choose-candidate', 'edit-source'],
  },
  'PMS_INVALID_TOKEN_CATEGORY/category-strict': {
    source: box("padding: token('radii.md')"),
    choice: (value) => box(`padding: token('${value}')`),
    anchor: 'structural',
    cause: 'composition',
    reason: 'token-category-mismatch',
    fixes: ['use-token-of-category valid-choice'],
    next: ['choose-candidate', 'edit-source'],
  },
  'PMS_UNSUPPORTED_PROPERTY/supported-properties.unrecognized': {
    source: box("dispaly: 'flex'"),
    accepted: box("display: 'flex'"),
    list: { kind: 'property', holds: 'display' },
    cause: AMBIGUOUS,
    reason: 'property-unrecognized',
    fixes: ['rename-property placeholder'],
    next: ['edit-source'],
  },
  'PMS_UNSUPPORTED_PROPERTY/supported-properties.deprecated': {
    source: box('MozOpacity: 0.5'),
    accepted: box('opacity: 0.5'),
    target: { property: 'MozOpacity', replacement: 'opacity' },
    cause: 'unknown',
    reason: 'replacement-unvalidated',
    fixes: ['rename-property placeholder'],
    next: ['edit-source'],
  },
  'PMS_UNSUPPORTED_PROPERTY/supported-properties.alias': {
    source: box("wordWrap: 'break-word'"),
    cause: 'unknown',
    reason: 'no-admissible-replacement',
    fixes: ['unknown not-applicable unknown'],
    next: ['report'],
  },
  'PMS_UNSUPPORTED_PROPERTY/supported-properties.not-admitted': {
    source: box("resize: 'none'"),
    cause: 'compiler-capability',
    reason: 'property-outside-compiler-profile',
    fixes: ['unknown not-applicable requires-compiler-capability'],
    next: ['report'],
  },
  'PMS_UNSUPPORTED_PROPERTY/supported-properties.platform-extension': {
    source: box("WebkitAppRegion: 'drag'"),
    cause: 'compiler-capability',
    reason: 'property-outside-compiler-profile',
    fixes: ['unknown not-applicable requires-compiler-capability'],
    next: ['report'],
  },
  'PMS_UNSUPPORTED_PROPERTY_FORM/supported-properties.composite-forms': {
    source: box("border: 'none'"),
    accepted: box("borderStyle: 'solid'"),
    cause: 'composition',
    reason: 'composite-property-refused',
    fixes: ['use-longhand placeholder'],
    next: ['edit-source'],
  },
  'PMS_UNKNOWN_CONDITION/conditions.named-only': {
    choice: (name) => box(`_${name}: { display: 'flex' }`),
    source: box("_absent: { display: 'flex' }"),
    cause: 'composition',
    reason: 'undeclared-condition',
    fixes: ['use-declared-condition valid-choice'],
    next: ['choose-candidate', 'edit-source'],
    anchor: 'structural',
  },
  'PMS_UNKNOWN_CONDITION/patterns.constrained-domain': {
    choice: (name) =>
      `${HEADER}export const p = patterns.grid({ columns: { ${name}: 2 } });`,
    source: `${HEADER}export const p = patterns.grid({ columns: { absent: 2 } });`,
    cause: 'composition',
    reason: 'undeclared-condition',
    fixes: ['use-declared-condition valid-choice'],
    next: ['choose-candidate', 'edit-source'],
    anchor: 'structural',
  },
  'PMS_UNKNOWN_CONDITION/registry.themes': {
    source: `${HEADER}export const t = themes.absent;`,
    accepted: `${HEADER}export const t = themes.dark;`,
    cause: 'unknown',
    reason: 'site-admissibility-unproven',
    fixes: ['unknown not-applicable unknown'],
    next: ['discover'],
  },
  'PMS_UNKNOWN_CONDITION/registry.markers': {
    source: `${HEADER}import { markers } from '../generated/design.pandamstyle';\nexport const m = markers.absent;`,
    accepted: `${HEADER}import { markers } from '../generated/design.pandamstyle';\nexport const m = markers.card;`,
    cause: 'unknown',
    reason: 'site-admissibility-unproven',
    fixes: ['unknown not-applicable unknown'],
    next: ['discover'],
  },
  'PMS_UNSUPPORTED_FEATURE/registry.recipes': {
    source: `${HEADER}export const r = recipes.absent();`,
    accepted: `${HEADER}export const r = recipes.button();`,
    list: { kind: 'recipe', holds: 'button' },
    cause: 'unknown',
    reason: 'recipe-unavailable',
    fixes: ['use-declared-recipe placeholder'],
    next: ['discover'],
  },
  'PMS_UNSUPPORTED_FEATURE/static-resolution.prototype-name': {
    source: `${HEADER}export const s = create({ toString: { display: 'flex' } });`,
    accepted: `${HEADER}export const s = create({ text: { display: 'flex' } });`,
    target: { namespace: 'toString' },
    cause: 'composition',
    reason: 'reserved-namespace-name',
    fixes: ['rename-namespace placeholder'],
    next: ['edit-source'],
  },
  'PMS_INVALID_VARIANT_KEY/recipe.bounded-domain': {
    source: `${HEADER}export const r = recipes.button({ tone: 'primary' });`,
    accepted: `${HEADER}export const r = recipes.button({ variant: 'primary' });`,
    list: { kind: 'variant-axis', holds: 'variant' },
    cause: 'unknown',
    reason: 'invalid-variant-selection',
    fixes: ['use-declared-variant placeholder'],
    next: ['edit-source'],
    anchor: 'structural',
  },
  'PMS_INVALID_VARIANT_VALUE/recipe.bounded-domain': {
    choice: (value) =>
      `${HEADER}export const r = recipes.button({ variant: '${value}' });`,
    source: `${HEADER}export const r = recipes.button({ variant: 'absent' });`,
    cause: 'composition',
    reason: 'invalid-variant-value',
    fixes: ['use-declared-variant-value valid-choice'],
    next: ['choose-candidate', 'edit-source'],
    anchor: 'structural',
  },
  'PMS_UNKNOWN_CONDITION/recipe.responsive-map': {
    source: `${HEADER}export const r = recipes.fluid({ size: { base: 'sm', hover: 'md' } });`,
    accepted: `${HEADER}export const r = recipes.fluid({ size: { base: 'sm', wide: 'md' } });`,
    list: { kind: 'condition', holds: 'wide' },
    target: { recipeId: 'fluid', axis: 'size', condition: 'hover' },
    cause: 'unknown',
    reason: 'invalid-responsive-map',
    fixes: ['use-declared-condition placeholder'],
    next: ['edit-source'],
    anchor: 'structural',
  },
  'PMS_INVALID_RECIPE_SLOT/recipe.slots': {
    source: `${HEADER}export const c = props(recipes.card().absent);`,
    choice: (value) =>
      `${HEADER}export const c = props(recipes.card().${value});`,
    anchor: 'structural',
    cause: 'composition',
    reason: 'slot-undeclared',
    fixes: ['use-declared-slot valid-choice'],
    next: ['choose-candidate', 'edit-source'],
  },
  'PMS_UNKNOWN_PATTERN/patterns.constrained-domain': {
    source: `${HEADER}export const p = patterns.absent({});`,
    accepted: `${HEADER}export const p = patterns.stack({});`,
    list: { kind: 'pattern', holds: 'stack' },
    cause: AMBIGUOUS,
    reason: 'unknown-pattern',
    fixes: ['use-declared-pattern placeholder'],
    next: ['discover'],
  },
  'PMS_INVALID_PATTERN_PARAMETER/patterns.constrained-domain': {
    choice: (value) =>
      `${HEADER}export const p = patterns.grid({ columns: ${value} });`,
    source: `${HEADER}export const p = patterns.grid({ columns: 99 });`,
    anchor: 'structural',
    cause: 'composition',
    reason: 'parameter-value',
    fixes: ['use-pattern-parameter-domain valid-choice'],
    next: ['choose-candidate', 'edit-source'],
  },
  'PMS_NON_STATIC_VALUE/static-resolution': {
    source: `${HEADER}export const f = (value) => create({ box: { display: value } });`,
    accepted: box("display: 'flex'"),
    cause: AMBIGUOUS,
    reason: 'unsupported-expression',
    fixes: ['make-static placeholder'],
    next: ['edit-source'],
  },
  'PMS_NON_STATIC_VALUE/token.usage': {
    source: `${HEADER}export const t = token();`,
    accepted: `${HEADER}export const t = token('spacing.md');`,
    cause: 'composition',
    reason: 'argument-count',
    fixes: ['use-static-arguments placeholder'],
    next: ['edit-source'],
  },
  'PMS_NON_STATIC_VALUE/patterns.static-input': {
    source: `${HEADER}const input = { columns: 2 };\ninput.columns = 3;\nexport const p = patterns.grid(input);`,
    accepted: `${HEADER}const input = { columns: 3 };\nexport const p = patterns.grid(input);`,
    cause: AMBIGUOUS,
    reason: 'mutable-input',
    fixes: ['make-static placeholder'],
    next: ['edit-source'],
  },
  'PMS_NON_STATIC_VALUE/patterns.static-name': {
    source: `${HEADER}export const f = (name) => patterns[name]({});`,
    accepted: `${HEADER}export const f = () => patterns.stack({});`,
    cause: AMBIGUOUS,
    reason: 'dynamic-name',
    fixes: ['make-static placeholder'],
    next: ['edit-source'],
  },
  'PMS_NON_STATIC_VALUE/recipe.slots': {
    source: `${HEADER}export const f = (slot) => props(recipes.card()[slot]);`,
    accepted: `${HEADER}export const f = () => props(recipes.card().root);`,
    list: { kind: 'slot', holds: 'root' },
    cause: AMBIGUOUS,
    reason: 'dynamic-slot',
    fixes: ['make-static placeholder'],
    next: ['edit-source'],
  },
  'PMS_FORBIDDEN_IMPORT/profile.closed.imports': {
    source: "import '@stylexjs/stylex';\nexport default 0;",
    accepted: 'export default 0;',
    cause: 'composition',
    reason: 'forbidden-module-request',
    fixes: ['remove-the-import placeholder'],
    next: ['edit-source'],
  },
  'PMS_FORBIDDEN_IMPORT/module.forwarding': {
    source: `${HEADER.replace('create,', 'absent,')}export default absent;`,
    accepted: `${HEADER}export default 0;`,
    cause: 'composition|project-vocabulary',
    reason: 'missing-or-ambiguous-export',
    fixes: ['use-forwarded-binding placeholder'],
    next: ['edit-source'],
    anchor: 'structural',
  },
  'PMS_FORBIDDEN_STYLE_CHANNEL/profile.closed.style-channel': {
    source: 'export const F = () => <div style={{ top: 0 }} />;',
    accepted: 'export const F = () => <div />;',
    cause: 'composition',
    reason: 'forbidden-style-channel',
    fixes: ['remove-the-channel placeholder'],
    next: ['edit-source'],
  },
  'PMS_ROLE_VIOLATION/profile.closed.roles': {
    source: "export const x = { __pmsRole: 'design-system', kept: 1 };",
    accepted: 'export const x = { kept: 1 };',
    target: { key: '__pmsRole' },
    cause: 'composition',
    reason: 'self-declared-authority',
    fixes: ['remove-authority-key equivalent'],
    next: ['edit-source'],
  },
  'PMS_UNVERIFIED_JSX_SPREAD/profile.closed.jsx-spread': {
    source: `${HEADER}export const F = (rest) => <div {...rest} />;`,
    accepted: `${box("display: 'flex'")}\nexport const F = () => <div {...props(s.box)} />;`,
    cause: AMBIGUOUS,
    reason: 'unproven-jsx-spread',
    fixes: ['spread-proven-props placeholder'],
    next: ['edit-source'],
  },
  'PMS_UNVERIFIED_PROPS_SOURCE/provenance.props-argument': {
    source: `${HEADER}export const p = props({ display: 'flex' });`,
    accepted: `${box("display: 'flex'")}\nexport const p = props(s.box);`,
    cause: AMBIGUOUS,
    reason: 'unproven-props-argument',
    fixes: ['pass-compiled-reference placeholder'],
    next: ['edit-source'],
  },
  'PMS_UNVERIFIED_PROVENANCE/provenance.binding': {
    source: `${box("display: 'flex'")}\nchange(s);`,
    accepted: box("display: 'flex'"),
    cause: AMBIGUOUS,
    reason: 'provenance-not-durable',
    fixes: ['keep-inside-helpers placeholder'],
    next: ['edit-source'],
  },
  'PMS_COVERAGE_GAP/coverage.local-imports': {
    source: "import './absent';",
    accepted: "import './page';",
    target: { request: './absent', form: 'import' },
    cause: 'incomplete-validation',
    reason: 'unresolved-request',
    fixes: ['resolve-the-reference placeholder'],
    next: ['edit-source'],
  },
  'PMS_COVERAGE_GAP/coverage.dynamic-modules': {
    source: 'export const load = () => require();',
    accepted: "export const load = () => require('./page');",
    cause: 'incomplete-validation',
    reason: 'missing-request',
    fixes: ['make-import-static placeholder'],
    next: ['edit-source'],
  },
  'PMS_COVERAGE_GAP/coverage.relay-depth': {
    // The default follows 16 modules after the first one.
    files: Object.fromEntries(
      Array.from({ length: 17 }, (_, i) => [
        `src/relay${i}.js`,
        `export * from '${i === 16 ? '../generated/design.pandamstyle' : `./relay${i + 1}`}';\n`,
      ]),
    ),
    source: "import { create } from './relay0';\ncreate({ box: {} });",
    accepted: "import { create } from './relay1';\ncreate({ box: {} });",
    target: { source: './relay0', exported: 'create', maxRelayDepth: 16 },
    cause: 'incomplete-validation',
    reason: 'relay-depth-exceeded',
    fixes: ['use-forwarded-binding placeholder'],
    next: ['edit-source'],
    anchor: 'structural',
  },
  'PMS_COVERAGE_GAP/coverage.source-syntax': {
    source: 'export const = 3;',
    accepted: 'export const three = 3;',
    cause: 'incomplete-validation',
    reason: 'syntax-error',
    fixes: ['fix-syntax placeholder'],
    next: ['edit-source'],
  },
};

/** The ambiguous side of a rule whose main example is established. */
const OTHER_OUTCOMES = [
  [
    'a computed value of a token call stays ambiguous',
    `${HEADER}export const f = (name) => token(name);`,
    { cause: AMBIGUOUS, reason: 'unsupported-expression' },
  ],
  [
    'a computed request asks for a static one',
    'export const f = (name) => import(name);',
    { cause: 'incomplete-validation', reason: 'computed-request' },
  ],
  [
    'an authority name inside a call can be an axis the author meant',
    `${HEADER}export const r = recipes.button({ role: 'x' });`,
    {
      cause: 'composition',
      reason: 'self-declared-authority',
      fixes: ['remove-authority-key placeholder'],
    },
  ],
  [
    'an author entry point is an import to remove',
    "import { defineVars } from './page';\nexport default defineVars;",
    {
      cause: 'composition',
      reason: 'author-entry-point',
      fixes: ['remove-the-import placeholder'],
    },
  ],
  [
    'an argument of the wrong type is a composition mistake',
    `${HEADER}export const t = token(3);`,
    { cause: 'composition', reason: 'argument-type' },
  ],
];

const PRIVATE = 'contractSentinel';
function openPage() {
  const base = openProject('valid');
  return openAgentProject('valid', {
    definition: definitionWith(base, (definition) => {
      definition.markers = ['card'];
      definition.recipes.card = {
        slots: ['root', 'label'],
        base: { root: { display: 'flex' } },
      };
      definition.recipes.fluid = {
        variants: { size: { sm: { opacity: 0.5 }, md: { opacity: 1 } } },
        responsive: ['wide'],
      };
      definition.recipes[PRIVATE] = { visibility: 'private', base: {} };
      definition.tokens.spacing[PRIVATE] = {
        value: '7654px',
        visibility: 'private',
      };
      definition.tokens.spacing.negative = { value: '-4px' };
      definition.tokens.spacing.wrongUnit = { value: '2deg' };
      definition.propertyDomains = {
        margin: { values: ['auto'], tokens: ['spacing'] },
      };
      definition.resources = {
        [PRIVATE]: {
          kind: 'declarations',
          value: { opacity: 1 },
          visibility: 'private',
        },
        publicGradient: {
          kind: 'gradient',
          value: [
            {
              colors: [
                compiler.token('colors.text.primary'),
                compiler.token('colors.text.primary'),
              ],
            },
          ],
        },
      };
    }),
  });
}

async function check(project, source) {
  fs.writeFileSync(project.fixture.src(PAGE), source);
  await project.session.applyChanges(emptyMutation(await project.revision()));
  const response = await project.dispatch(
    'check',
    { rev: await project.revision() },
    { view: 'detail' },
  );
  return { response, document: response.result.document };
}

async function domainOf(project, response, domain) {
  const values = [];
  let reference = {
    operation: 'diagnostics.candidates',
    view: 'detail',
    input: {
      rev: response.identities.revision,
      domain,
      page: { offset: 0, limit: 100 },
    },
  };
  while (reference != null) {
    const page = await follow(project.dispatch, reference);
    expect(page.outcome).toBe('success');
    values.push(...page.result.page.records.map(({ value }) => value));
    reference = page.references.find(
      ({ operation }) => operation === 'diagnostics.candidates',
    );
  }
  return values;
}

describe('the contract of each page rule', () => {
  let project;
  beforeAll(async () => {
    project = await openPage();
  });
  afterAll(() => project?.close());

  test.each(Object.entries(PAGES))('%s', async (key, example) => {
    const {
      source,
      accepted,
      choice,
      list,
      target,
      anchor,
      files = {},
      ...wanted
    } = example;
    for (const [name, text] of Object.entries(files))
      fs.writeFileSync(project.fixture.src(name), text);
    const { response, document } = await check(project, source);
    expect(document.ok).toBe(false);
    const record = document.diagnostics.find(
      ({ code, rule }) => `${code}/${rule}` === key,
    );
    expect(record).toBeDefined();
    see([record]);
    expectRecord(record);
    expect(summary(record)).toEqual({
      ...wanted,
      anchor: anchor ?? 'position',
    });
    expect(record.identity).toMatchObject({
      scope: { kind: 'file', file: PAGE },
    });
    if (target != null) expect(record.fixes[0].target).toEqual(target);
    expect(JSON.stringify(response)).not.toMatch(/contractSentinel|7654px/);

    if (list != null) {
      const { domain } = record.expected;
      expect(domain).toMatchObject({ kind: list.kind, complete: true });
      const values = await domainOf(project, response, domain.domain);
      expect(values).toHaveLength(domain.total);
      expect(values).toContain(list.holds);
      expect(values.join()).not.toMatch(/contractSentinel/);
    }

    // A validity claim is proven by the compiler, for every listed entry.
    const offered = record.fixes.some(
      ({ applicability }) => applicability === 'valid-choice',
    );
    expect(offered).toBe(choice != null);
    if (choice != null) {
      const { candidates } = record.fixes[0];
      const values = await domainOf(project, response, candidates.domain);
      expect(values.length).toBeGreaterThan(0);
      expect(values).toHaveLength(candidates.total);
      for (const value of values) {
        const repaired = await check(project, choice(value));
        expect(repaired.document).toMatchObject({
          ok: true,
          completeness: { status: 'complete' },
          diagnosticsTotal: 0,
        });
      }
    }
    if (accepted != null) {
      const repaired = await check(project, accepted);
      expect(repaired.document).toMatchObject({
        ok: true,
        completeness: { status: 'complete' },
        diagnosticsTotal: 0,
      });
    }
  });

  test.each(OTHER_OUTCOMES)('%s', async (_, source, wanted) => {
    const { document } = await check(project, source);
    const [record] = document.diagnostics;
    expectRecord(record);
    expect(summary(record)).toMatchObject(wanted);
  });

  test.each([
    [box("':hover': { opacity: 1 }"), 'conditions.raw-key', [':hover']],
    [
      box('_hover: { _hover: { opacity: 1 } }'),
      'conditions.intersection',
      ['hover', 'hover'],
    ],
    [
      `${HEADER}export const p = patterns.grid({ columns: { ':hover': 2 } });`,
      'patterns.raw-condition-key',
      null,
    ],
  ])(
    'the compiler records the condition authority verdict in %s',
    async (source, rule, conditionPath) => {
      const { document } = await check(project, source);
      see(document.diagnostics);
      const [record] = document.diagnostics;
      expectRecord(record);
      expect(record).toMatchObject({ code: 'PMS_UNKNOWN_CONDITION', rule });
      if (conditionPath != null)
        expect(record.context.conditionPath).toEqual(conditionPath);
    },
  );

  test('a mixed property names both fixes and only the public categories', async () => {
    const { document } = await check(project, box("margin: '3px'"));
    expect(document.diagnostics[0].fixes[1]).toEqual({
      kind: 'replace-with-token',
      applicability: 'placeholder',
      target: { property: 'margin', categories: ['spacing'] },
      prerequisites: [],
      unavailable: null,
    });
  });

  test.each(['negative', 'wrongUnit'])(
    'check and candidate reads exclude the scalar refusal %s',
    async (name) => {
      const { document, response } = await check(
        project,
        box(`padding: token('spacing.${name}')`),
      );
      const [record] = document.diagnostics;
      expect(record).toMatchObject({
        source: {
          file: PAGE,
          line: expect.any(Number),
          column: expect.any(Number),
        },
        context: { reason: 'token-value-out-of-domain' },
        cause: { reason: 'token-value-out-of-domain' },
        fixes: [
          { kind: 'use-token-of-category', applicability: 'valid-choice' },
        ],
      });
      const { domain } = record.fixes[0].candidates;
      const choices = await domainOf(project, response, domain);
      expect(choices).toContain('spacing.md');
      expect(choices).not.toContain('spacing.negative');
      expect(choices).not.toContain('spacing.wrongUnit');
      const byIndex = await project.dispatch('diagnostics.candidates', {
        rev: response.identities.revision,
        domain: { kind: 'from-diagnostic', index: 0 },
      });
      expect(byIndex.outcome).toBe('success');
      expect(byIndex.result.page.records.map(({ tokenId }) => tokenId)).toEqual(
        expect.arrayContaining(choices),
      );
      expect(
        byIndex.result.page.records.map(({ tokenId }) => tokenId),
      ).not.toContain(`spacing.${name}`);
      const proposal = await project.dispatch(
        'repair.propose',
        { rev: response.identities.revision, diagnostics: [0] },
        {},
        {
          capability: project.binding.mintCapability({
            grants: ['consult', 'simulate'],
          }),
        },
      );
      expect(proposal).toMatchObject({
        outcome: 'success',
        result: { page: { records: [{ status: 'proposed' }] } },
      });
      for (const id of choices) {
        expect(
          (await check(project, box(`padding: token('${id}')`))).document.ok,
        ).toBe(true);
      }
    },
  );

  test('two refused values of one declaration never share an identity', async () => {
    const identities = async (source) =>
      (await check(project, source)).document.diagnostics.map(
        ({ identity }) => identity,
      );
    const [first, second] = await identities(
      box("padding: { base: '3px', hover: '4px' }"),
    );
    expect(first.id).not.toBe(second.id);
    const [changed] = await identities(
      box("padding: { base: '5px', hover: '4px' }"),
    );
    expect(changed.id).not.toBe(first.id);
    expect(changed.sourceDigest).not.toBe(first.sourceDigest);
  });

  test('a changed file never proves that a value diagnostic persists or is resolved while it fails', async () => {
    const before = await check(project, box("padding: '3px'"));
    const [{ identity, code, rule }] = before.document.diagnostics;
    const { id, site, anchor, scope, sourceDigest } = identity;
    const compare = async () => {
      const rev = await project.revision();
      const response = await project.dispatch('diagnostics.compare', {
        rev,
        baseline: {
          origin: before.document.revision,
          entries: [{ id, site, code, rule, anchor, scope, sourceDigest }],
        },
      });
      return response.result.page.records[0];
    };
    expect(await compare()).toMatchObject({ state: 'persisting' });
    await check(project, box("margin: '3px'"));
    expect(await compare()).toMatchObject({
      state: 'unknown',
      evidence: 'unanchored-source-changed',
    });
    await check(project, box("padding: token('spacing.md')"));
    expect(await compare()).toMatchObject({ state: 'resolved' });
  });
});

test('a vocabulary without a public token states the gap and offers nothing', async () => {
  const base = openProject('valid');
  const project = await openAgentProject('valid', {
    definition: definitionWith(base, (definition) => {
      definition.tokens.radii = {
        [PRIVATE]: { value: '9px', visibility: 'private' },
      };
      definition.recipes = {};
    }),
  });
  try {
    const { document } = await check(project, box("borderRadius: '3px'"));
    const record = document.diagnostics.find(
      ({ context }) => context.property === 'borderRadius',
    );
    expect(record).toMatchObject({
      code: 'PMS_FORBIDDEN_VALUE',
      cause: { class: 'project-vocabulary', confidence: 'established' },
      fixes: [{ applicability: 'not-applicable', unavailable: 'empty-domain' }],
      next: [{ step: 'request-extension' }],
      candidates: [],
    });
    expect(JSON.stringify(record)).not.toContain(PRIVATE);
  } finally {
    await project.close();
  }
});

test('composite mode has page and recipe contracts', async () => {
  const options = { styleResolution: 'application-order' };
  const project = await openAgentProject('valid', {
    prepare: (fixture) => fixture.setBuildOption('engineOptions', options),
  });
  const rule = 'supported-properties.composite-mode';
  try {
    const { document } = await check(project, box("flex: [1,1,'0%']"));
    const record = document.diagnostics.find((d) => d.rule === rule);
    expect(record).toBeDefined();
    see([record]);
    expect(causeOf(record)).toBe('composition');
    expect(record.fixes[0].kind).toBe('use-longhand');
  } finally {
    await project.close();
  }
  let error;
  try {
    compiler.buildDesignSystem(
      { systemId: 'mode', recipes: { demo: { base: { flex: [1, 1, '0%'] } } } },
      options,
    );
  } catch (failure) {
    error = failure;
  }
  expect(error).toBeInstanceOf(compiler.PmsError);
  const record = compiler.protocolDiagnostic(error.diagnostics[0], null);
  see([record]);
  expect(record.rule).toBe('definition.recipes.css.' + rule);
  expect(causeOf(record)).toBe('definition');
});

const recipe = (config) => (def) => {
  def.recipes.probe = config;
};
const spacing = (name, value) => (def) => {
  def.tokens.spacing[name] = value;
};
const theme = (name, value) => (def) => {
  def.themes[name] = value;
};
const about = (meta) => (def) => {
  def.tokens.spacing.md.meta = meta;
};
const domains = (propertyDomains) => (def) => {
  def.propertyDomains = propertyDomains;
};
const related = (target) =>
  about({ relations: [{ relation: 'related', target }] });
const axis = { variants: { size: { sm: {}, md: {} } } };
const compound = (...compoundVariants) => recipe({ ...axis, compoundVariants });
const long = (count) => ({
  description: 'd'.repeat(512),
  usage: Array.from({ length: 8 }, () => 'u'.repeat(256)),
  restrictions: Array.from({ length: count }, () => 'r'.repeat(256)),
});
const packaged = (own) => (def) => {
  const url = path.join(__dirname, 'design-packages/ui/index.js');
  def.packages = {
    lib: { format: 1, url: pathToFileURL(url).href, ...own },
  };
};

// One refused definition per rule, as an edit of the accepted one.
const DEFINITIONS = {
  'PMS_INVALID_DEFINITION/definition.packages': packaged({ format: 2 }),
  'PMS_UNKNOWN_CONDITION/definition.packages': (d) => {
    d.conditions = { ...d.conditions, probe: ':hover' };
    packaged({ conditions: { probe: ':focus' } })(d);
  },
  'PMS_UNKNOWN_TOKEN/definition.packages': (d) => {
    d.tokens.spacing.probe = { ref: 'spacing.lib.missing' };
    packaged({ tokens: { spacing: { sm: { value: '4px' } } } })(d);
  },
  'PMS_MISSING_RESOURCE/definition.packages': (d) => {
    d.resources = {
      probe: { kind: 'border', value: ['$resource', 'lib.missing'] },
    };
    packaged({})(d);
  },
  'PMS_INVALID_RESOURCE/definition.resources': (d) => {
    d.resources = { probe: { kind: 'border', value: 42 } };
  },
  'PMS_MISSING_RESOURCE/definition.resources': (d) => {
    d.resources = {
      probe: { kind: 'border', value: ['$resource', 'missing'] },
    };
  },
  'PMS_RESOURCE_KIND/definition.resources': (d) => {
    d.resources = {
      probe: { kind: 'border', value: ['$resource', 'other'] },
      other: { kind: 'declarations', value: {} },
    };
  },
  'PMS_RESOURCE_CYCLE/definition.resources': (d) => {
    d.resources = {
      probe: { kind: 'declarations', value: { $use: ['$resource', 'probe'] } },
    };
  },
  'PMS_PRIVATE_RESOURCE/definition.resources': (d) => {
    d.resources = {
      probe: { kind: 'border', value: ['$resource', PRIVATE] },
      [PRIVATE]: { kind: 'border', visibility: 'private', value: [{}] },
    };
  },
  'PMS_INVALID_RESOURCE/definition.recipes.css.registry.resources': (d) => {
    d.recipes.probe = { base: { border: ['$resource'] } };
  },
  'PMS_MISSING_RESOURCE/definition.recipes.css.registry.resources': (d) => {
    d.recipes.probe = { base: { border: ['$resource', 'missing'] } };
  },
  'PMS_RESOURCE_KIND/definition.recipes.css.registry.resources': (d) => {
    d.resources = { probe: { kind: 'declarations', value: {} } };
    d.recipes.probe = { base: { border: ['$resource', 'probe'] } };
  },
  'PMS_INVALID_RESOURCE/definition.recipes.css.supported-properties.resource-form':
    (d) => {
      d.resources = {
        probe: {
          kind: 'gradient',
          value: [
            {
              colors: [
                compiler.token('colors.text.primary'),
                compiler.token('colors.text.primary'),
              ],
            },
          ],
        },
      };
      d.recipes.probe = { base: { backgroundImage: [] } };
    },
  ...Object.fromEntries(
    Object.entries(UNSAFE_CSS).flatMap(([reason, text]) => [
      [
        `PMS_FORBIDDEN_VALUE/value-safety.${reason}`,
        spacing('probe', { value: text }),
      ],
      [
        `PMS_UNKNOWN_CONDITION/value-safety.${reason}`,
        (def) => {
          def.conditions.probe = rawCondition(text);
        },
      ],
      [
        `PMS_UNKNOWN_CONDITION/definition.recipes.css.value-safety.${reason}`,
        recipe({ base: { [rawCondition(text)]: { display: 'flex' } } }),
      ],
    ]),
  ),
  'PMS_FORBIDDEN_VALUE/value-safety.non-finite': spacing('probe', {
    value: Infinity,
  }),
  'PMS_UNKNOWN_TOKEN/definition.tokens.empty-segment': spacing('', {
    value: '1px',
  }),
  'PMS_UNKNOWN_TOKEN/definition.tokens.reference': spacing('probe', {
    ref: 'spacing.absent',
  }),
  'PMS_UNKNOWN_TOKEN/definition.themes.unknown-override': theme('probe', {
    tokens: { spacing: { absent: { value: '1px' } } },
  }),
  'PMS_UNKNOWN_TOKEN/definition.themes.reference': theme('probe', {
    tokens: { spacing: { md: { ref: 'spacing.absent' } } },
  }),
  'PMS_UNKNOWN_TOKEN/definition.recipes.css.registry.tokens': recipe({
    base: { padding: compiler.token('spacing.absent') },
  }),
  'PMS_DUPLICATE_TOKEN/definition.tokens.duplicate': (def) => {
    def.tokens.spacing['probe.leaf'] = { value: '1px' };
    def.tokens.spacing.probe = { leaf: { value: '2px' } };
  },
  'PMS_TOKEN_CYCLE/definition.tokens.cycle': spacing('probe', {
    ref: 'spacing.probe',
  }),
  'PMS_INVALID_TOKEN_CATEGORY/definition.tokens.category': spacing('probe', {
    ref: 'radii.md',
  }),
  'PMS_INVALID_TOKEN_CATEGORY/definition.themes.category': theme('probe', {
    tokens: { spacing: { md: { ref: 'radii.md' } } },
  }),
  'PMS_INVALID_TOKEN_CATEGORY/definition.recipes.css.category-strict': recipe({
    base: { padding: compiler.token('radii.md') },
  }),
  'PMS_FORBIDDEN_VALUE/definition.tokens.shape': spacing('probe', 'text'),
  'PMS_FORBIDDEN_VALUE/definition.tokens.fallback': spacing('probe', {
    value: ['1px'],
  }),
  'PMS_FORBIDDEN_VALUE/definition.recipes.css.category-strict': recipe({
    base: { padding: '3px' },
  }),
  'PMS_FORBIDDEN_VALUE/definition.recipes.css.structural-domain': recipe({
    base: { display: 'middle' },
  }),
  'PMS_FORBIDDEN_VALUE/definition.recipes.css.property-domain': (def) => {
    def.propertyDomains = {
      margin: { values: ['auto'], tokens: ['spacing'] },
    };
    def.recipes.probe = { base: { margin: '3px' } };
  },
  'PMS_INVALID_THEME/definition.themes.shape': theme('probe', []),
  'PMS_INVALID_THEME/definition.themes.parent-type': theme('probe', {
    extends: 3,
  }),
  'PMS_INVALID_THEME/definition.themes.overrides-shape': theme('probe', {
    tokens: [],
  }),
  'PMS_UNKNOWN_THEME/definition.themes.unknown-parent': theme('probe', {
    extends: 'absent',
  }),
  'PMS_THEME_CYCLE/definition.themes.inheritance-cycle': theme('probe', {
    extends: 'probe',
  }),
  'PMS_THEME_TOKEN_CYCLE/definition.themes.token-cycle': theme('probe', {
    tokens: {
      spacing: { sm: { ref: 'spacing.md' }, md: { ref: 'spacing.sm' } },
    },
  }),
  'PMS_UNKNOWN_CONDITION/definition.conditions.shape': (def) => {
    def.conditions.probe = {};
  },
  'PMS_UNKNOWN_CONDITION/definition.tokens.condition': spacing('probe', {
    value: { default: '1px', absent: '2px' },
  }),
  'PMS_UNKNOWN_CONDITION/definition.recipes.css.conditions.named-only': recipe({
    base: { _absent: { display: 'flex' } },
  }),
  'PMS_UNKNOWN_CONDITION/definition.recipes.css.conditions.raw-key': recipe({
    base: { ':hover': { display: 'flex' } },
  }),
  'PMS_UNKNOWN_CONDITION/definition.recipes.css.conditions.intersection':
    recipe({
      base: { _hover: { _hover: { display: 'flex' } } },
    }),
  'PMS_INVALID_RECIPE/definition.recipes.shape': recipe([]),
  'PMS_INVALID_RECIPE/definition.recipes.compounds-shape': recipe({
    compoundVariants: {},
  }),
  'PMS_INVALID_RECIPE/definition.recipes.compound-no-axis': compound({
    css: {},
  }),
  'PMS_INVALID_RECIPE/definition.recipes.responsive': recipe({
    ...axis,
    responsive: ['hover'],
  }),
  'PMS_UNKNOWN_CONDITION/definition.recipes.responsive': recipe({
    ...axis,
    responsive: ['absent'],
  }),
  'PMS_INVALID_RECIPE_SLOT/definition.recipes.slots': recipe({ slots: [] }),
  'PMS_INVALID_RECIPE_SLOT/definition.recipes.unknown-slot': recipe({
    slots: ['root'],
    base: { absent: {} },
  }),
  'PMS_INVALID_VARIANT_KEY/definition.recipes.axis-name': recipe({
    variants: { '': {} },
  }),
  'PMS_INVALID_VARIANT_KEY/definition.recipes.unknown-axis': recipe({
    ...axis,
    defaultVariants: { absent: 'sm' },
  }),
  'PMS_INVALID_VARIANT_VALUE/definition.recipes.unknown-value': recipe({
    ...axis,
    defaultVariants: { size: 'absent' },
  }),
  'PMS_INVALID_VARIANT_VALUE/definition.recipes.default-type': recipe({
    variants: { size: { 1: {} } },
    defaultVariants: { size: 1 },
  }),
  'PMS_INVALID_VARIANT_VALUE/definition.recipes.compound-empty-domain':
    compound({ size: [], css: {} }),
  'PMS_INVALID_VARIANT_VALUE/definition.recipes.compound-duplicate-value':
    compound({ size: ['sm', 'sm'], css: {} }),
  'PMS_AMBIGUOUS_RECIPE_COMPOUND/definition.recipes.compound-duplicate-predicate':
    compound({ size: 'sm', css: {} }, { size: ['sm'], css: {} }),
  'PMS_UNSUPPORTED_FEATURE/definition.recipes.jsx': recipe({ jsx: ['X'] }),
  'PMS_UNSUPPORTED_PROPERTY_FORM/definition.recipes.css.supported-properties.composite-forms':
    recipe({ base: { border: 'none' } }),
  'PMS_UNSUPPORTED_PROPERTY/definition.recipes.css.supported-properties.not-admitted':
    recipe({ base: { backdropFilter: 'none' } }),
  'PMS_UNSUPPORTED_PROPERTY/definition.recipes.css.supported-properties.alias':
    recipe({ base: { wordWrap: 'normal' } }),
  'PMS_UNSUPPORTED_PROPERTY/definition.recipes.css.supported-properties.deprecated':
    recipe({ base: { MozOpacity: 0.5 } }),
  'PMS_UNSUPPORTED_PROPERTY/definition.recipes.css.supported-properties.platform-extension':
    recipe({ base: { WebkitAppRegion: 'drag' } }),
  'PMS_UNSUPPORTED_PROPERTY/definition.recipes.css.supported-properties.unrecognized':
    recipe({ base: { dispaly: 'flex' } }),
  'PMS_UNSUPPORTED_PROPERTY/definition.recipes.css.supported-properties.custom-property':
    recipe({ base: { '--size': '16px' } }),
  'PMS_UNSUPPORTED_PROPERTY/definition.recipes.css.supported-properties.vendor-extension':
    recipe({ base: { WebkitWidth: '16px' } }),
  'PMS_INVALID_DEFINITION/definition.system-id': (def) => {
    def.systemId = '';
  },
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.malformed': domains(['width']),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.unknown-property': domains({
    widht: { values: ['auto'] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.composite-form': domains({
    background: { values: ['red'] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.platform-extension': domains({
    WebkitUserDrag: { values: ['none'] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.malformed-entry': domains({
    width: 'auto',
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.unknown-member': domains({
    width: { values: ['auto'], resources: ['x'] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.empty': domains({ width: {} }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.malformed-member': domains({
    width: { values: [] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.malformed-value': domains({
    width: { values: [true] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.duplicate': domains({
    width: { values: ['auto', 'auto'] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.outside-standard': domains({
    color: { tokens: ['spacing'] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.empty-category': domains({
    width: { tokens: ['sizes'] },
  }),
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.pattern-conflict': domains({
    display: { values: ['flex', 'none'] },
  }),
  ...Object.fromEntries(
    Object.entries({
      'range-removed': { opacity: { range: { min: 0, max: 1 } } },
      'grammar-mismatch': { opacity: { values: ['unsupported'] } },
      'grammar-unsupported': { paddingInline: { values: ['4px 8px'] } },
      'unit-not-applicable': { width: { values: ['2deg'] } },
      'out-of-bounds': { opacity: { values: [2] } },
      'non-canonical': { width: { values: ['18.0px'] } },
      'non-finite': { opacity: { values: [Infinity] } },
      precision: { opacity: { values: [0.12345] } },
      'css-wide-unsupported': { width: { values: ['revert-layer'] } },
      'unsafe-text': { width: { values: ['18px;'] } },
      'unresolved-name': { gridArea: { values: ['main'] } },
    }).map(([reason, override]) => [
      `PMS_INVALID_PROPERTY_DOMAIN/property-domains.${reason}`,
      domains(override),
    ]),
  ),
  'PMS_INVALID_METADATA/metadata.unsupported-position': (def) => {
    def.tokens.spacing.meta = {};
  },
  'PMS_INVALID_METADATA/metadata.unknown-field': about({ grants: ['all'] }),
  'PMS_INVALID_METADATA/metadata.field-type': about({ usage: [] }),
  'PMS_INVALID_METADATA/metadata.text': about({ description: 42 }),
  'PMS_INVALID_METADATA/metadata.too-large': about(long(8)),
  'PMS_INVALID_METADATA/metadata.total-too-large': (def) => {
    for (let index = 0; index < 300; index += 1)
      def.tokens.spacing[`many${index}`] = { value: '1px', meta: long(4) };
  },
  'PMS_INVALID_METADATA/metadata.unknown-child': (def) => {
    def.meta = { patterns: { absent: {} } };
  },
  'PMS_INVALID_METADATA/metadata.unknown-reference': related({
    token: 'spacing.absent',
  }),
  'PMS_INVALID_METADATA/metadata.private-reference': related({
    token: 'colors.blue.500',
  }),
  'PMS_INVALID_METADATA/metadata.self-reference': related({
    token: 'spacing.md',
  }),
  'PMS_INVALID_METADATA/metadata.reference-kind': about({
    relations: [{ relation: 'implemented-by', target: { recipe: 'button' } }],
  }),
  'PMS_INVALID_METADATA/metadata.replacement-kind': about({
    deprecated: { replacement: { theme: 'dark' } },
  }),
  'PMS_INVALID_METADATA/metadata.replacement-cycle': about({
    deprecated: { replacement: { token: 'spacing.md' } },
  }),
  'PMS_INVALID_METADATA/metadata.invalid-example': about({
    examples: [{ property: 'color' }],
  }),
  'PMS_INVALID_METADATA/metadata.private-identifier': (def) => {
    def.tokens.colors[PRIVATE] = { value: '#123456', visibility: 'private' };
    def.tokens.spacing.md.meta = { description: `See colors.${PRIVATE}.` };
  },
  'PMS_INVALID_ENHANCEMENT_POLICY/targets.enhancement.policy': (def) => {
    def.enhancements = [
      { feature: 'selector::absent', fallback: { kind: 'degrade' } },
    ];
  },
};

const app = (query) => ({
  profiles: ['project:app'],
  define: { app: { query } },
});
const TARGETS = {
  'PMS_INVALID_TARGET_CONFIG/targets.config': {
    profiles: ['pandamstyle:default@1'],
    floor: 1,
  },
  'PMS_INVALID_TARGET_CONFIG/targets.query.clock': app('last 2 years'),
  'PMS_INVALID_TARGET_CONFIG/targets.query.ambient': app('current node'),
  'PMS_INVALID_TARGET_CONFIG/targets.query.resolution': app('nonsense!!'),
  'PMS_INVALID_TARGET_CONFIG/targets.profile.unknown': {
    profiles: ['project:absent'],
  },
  'PMS_INVALID_TARGET_CONFIG/targets.below-minimum': app('chrome 60'),
  'PMS_INCOMPATIBLE_TARGET_ENGINE/targets.engine.none-announced': app('ie 11'),
};
const WARNINGS = {
  'PMS_INCOMPATIBLE_TARGET_ENGINE/targets.engine.obsolete': [
    app('ie 11, chrome 120'),
    null,
  ],
  'PMS_INCOMPATIBLE_TARGET_ENGINE/targets.engine.unannounced': [
    app('chrome 120, samsung 25'),
    null,
  ],
  'PMS_TARGET_ENHANCEMENT_INEFFECTIVE/targets.enhancement.ineffective': [
    app('chrome 140'),
    (def) => {
      def.conditions.marked = ':has(.marked)';
      def.recipes.probe = { base: { _marked: { display: 'flex' } } };
      def.enhancements = [
        { feature: 'selector::has', fallback: { kind: 'degrade' } },
      ];
    },
  ],
  'PMS_MIXED_WIDTH_UNITS/conditions.mixed-width-units': [
    null,
    (def) => {
      def.conditions.inRem = '@media (min-width: 30rem)';
      def.conditions.inPx = '@media (min-width: 768px)';
      def.recipes.probe = {
        base: { width: { inRem: '20px', inPx: '24px' } },
      };
    },
  ],
};
const withContainer = (def) => {
  def.conditions.stuck = '@container scroll-state(stuck: top)';
  def.recipes.probe = { base: { _stuck: { display: 'flex' } } };
};

// The records of these rules do not say which slot, variant, override or list
// entry is at fault. Each rule of a recipe is one, except the three that state a
// fact of the whole recipe.
const NO_PLACE = [
  'definition.themes.unknown-override',
  'property-domains.malformed-value',
  'metadata.unknown-field',
  'metadata.unknown-child',
  'metadata.unknown-reference',
  'metadata.private-reference',
  'metadata.self-reference',
  'metadata.reference-kind',
  'metadata.invalid-example',
];
const WHOLE_RECIPE = ['jsx', 'slots', 'compounds-shape'];
const namesNoPlace = (rule) =>
  NO_PLACE.includes(rule) ||
  (rule.startsWith('definition.recipes.') &&
    !WHOLE_RECIPE.includes(rule.slice('definition.recipes.'.length)));

describe('the contract of each definition and configuration rule', () => {
  let project;
  let accepted;
  const apply = async (edit, targets) => {
    const definition = project.definition();
    edit?.(definition);
    await project.session.applyChanges({
      ...emptyMutation(await project.revision()),
      definition,
      config: { targets },
    });
    return project.dispatch(
      'check',
      { rev: await project.revision() },
      { view: 'detail' },
    );
  };
  const compare = async (record, origin) => {
    const { id, site, anchor, scope, sourceDigest } = record.identity;
    const response = await project.dispatch('diagnostics.compare', {
      rev: await project.revision(),
      baseline: {
        origin,
        entries: [
          {
            id,
            site,
            anchor,
            scope,
            sourceDigest,
            code: record.code,
            rule: record.rule,
          },
        ],
      },
    });
    expect(response.outcome).toBe('success');
    return response.result.page.records[0];
  };
  const recordOf = (response, key) =>
    response.result.document.diagnostics.find(
      ({ code, rule }) => `${code}/${rule}` === key,
    );
  beforeAll(async () => {
    project = await openAgentProject();
    accepted = await apply(null);
    expect(accepted.result.document.ok).toBe(true);
  });
  afterAll(() => project?.close());

  const expectAuthorFix = (record, kind) => {
    expectRecord(record);
    expect(record).toMatchObject({
      role: 'design-system',
      fixes: [
        {
          kind,
          applicability: 'not-applicable',
          prerequisites: ['role:design-system'],
          unavailable: 'requires-design-system-role',
        },
      ],
      next: [{ step: 'report' }],
      candidates: [],
      candidatesTotal: 0,
      candidatesQuery: {},
    });
  };

  test.each(Object.entries(DEFINITIONS))('%s', async (key, edit) => {
    const response = await apply(edit);
    const record = recordOf(response, key);
    expect(record).toBeDefined();
    see([record]);
    expectAuthorFix(
      record,
      key.includes('ENHANCEMENT')
        ? 'edit-configuration'
        : 'edit-design-system-definition',
    );
    expect(record.cause).toEqual({
      class: 'definition',
      confidence: 'established',
      alternatives: [],
      reason: record.rule,
      exhaustive: false,
    });
    expect(response.result.document.ok).toBe(false);
    expect(JSON.stringify(record)).not.toMatch(/contractSentinel|colors\.blue/);
    const { identity, context } = record;
    if (identity == null) {
      // Nothing in the record tells two such violations apart.
      if (namesNoPlace(record.rule)) return;
      expect(context.entity ?? null).toBeNull();
      expect(context).not.toHaveProperty('feature');
      return;
    }
    expect(namesNoPlace(record.rule)).toBe(false);
    expect(identity).toMatchObject({
      scope: {
        kind: key.includes('ENHANCEMENT') ? 'configuration' : 'definition',
      },
      sourceDigest: null,
    });
    expect(identity.anchor).toBe(
      JSON.stringify(context).includes('"private"')
        ? 'private-entity'
        : 'entity',
    );
  });

  test.each([
    [
      'PMS_INVALID_DEFINITION/definition.shape',
      () =>
        apply((def) => {
          def.conditions = new Map();
        }),
    ],
    [
      // The session refuses this definition earlier, by its shape.
      'PMS_INVALID_METADATA/metadata.malformed',
      () =>
        compiler.buildDesignSystem({
          systemId: 'contracts',
          meta: { description: () => 'x' },
        }),
    ],
  ])('%s, thrown before a revision exists', async (key, run) => {
    let error;
    try {
      await run();
    } catch (failure) {
      error = failure;
    }
    expect(error).toBeInstanceOf(compiler.PmsError);
    const record = compiler.protocolDiagnostic(error.diagnostics[0], null);
    expect(`${record.code}/${record.rule}`).toBe(key);
    see([record]);
    expectAuthorFix(record, 'edit-design-system-definition');
    expect(causeOf(record)).toBe('definition');
  });

  test.each(Object.entries(TARGETS))('%s', async (key, targets) => {
    const record = recordOf(await apply(null, targets), key);
    expect(record).toBeDefined();
    see([record]);
    expectAuthorFix(record, 'edit-configuration');
    expect(causeOf(record)).toBe('definition');
  });

  test.each(Object.entries(WARNINGS))('%s', async (key, [targets, edit]) => {
    const response = await apply(edit, targets);
    expect(response.result.document.ok).toBe(true);
    const record = recordOf(response, key);
    expect(record).toBeDefined();
    expect(record.severity).not.toBe('error');
    see([record]);
    expectAuthorFix(
      record,
      key.includes('TARGET')
        ? 'edit-configuration'
        : 'edit-design-system-definition',
    );
    expect(causeOf(record)).toBe('definition');
    // The compiler accepts the revision and the warning is still there.
    expect(await compare(record, response.identities.revision)).toMatchObject({
      state: 'persisting',
      evidence: 'same-id',
    });
  });

  test('a degraded enhancement asks for nothing', async () => {
    const key = 'PMS_TARGET_ENHANCEMENT_DEGRADED/targets.enhancement.degraded';
    const response = await apply(withContainer, {
      profiles: ['pandamstyle:default@1'],
    });
    const failing = response.result.document.diagnostics;
    expect(failing.length).toBeGreaterThan(0);
    for (const record of failing) {
      expect(record).toMatchObject({
        code: 'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
        role: 'design-system',
        cause: { class: 'target-incompatibility', confidence: 'established' },
      });
      expectAuthorFix(record, 'declare-enhancement');
    }
    see(failing);
    const degraded = await apply(
      (def) => {
        withContainer(def);
        def.enhancements = failing.map(({ context }) => ({
          feature: context.feature,
          fallback: { kind: 'degrade' },
        }));
      },
      { profiles: ['pandamstyle:default@1'] },
    );
    expect(degraded.result.document.ok).toBe(true);
    const record = recordOf(degraded, key);
    see([record]);
    expectRecord(record);
    expect(record).toMatchObject({
      severity: 'warning',
      cause: {
        class: 'target-incompatibility',
        reason: 'declared-fallback-applies',
      },
      fixes: [],
      next: [{ step: 'report' }],
      repair: { applicable: false, reason: 'no-action-required' },
    });
  });

  test('missing browser evidence stays ambiguous', async () => {
    const [error] = compiler.targets.evaluateTargets({
      resolution: compiler.targets.resolveTargets({
        profiles: ['pandamstyle:default@1'],
      }).record,
      sources: [
        { owner: { role: 'design-system' }, css: '.x{anchor-name:--a}' },
      ],
    }).errors;
    const record = compiler.protocolDiagnostic(error, null);
    see([record]);
    expect(causeOf(record)).toBe('target-incompatibility|compiler-capability');
    expectAuthorFix(record, 'declare-enhancement');
  });

  test('a definition diagnostic is compared by its entity, and a current system proves it gone', async () => {
    const cycle = 'PMS_TOKEN_CYCLE/definition.tokens.cycle';
    const broken = DEFINITIONS[cycle];
    const first = await apply(broken);
    const record = recordOf(first, cycle);
    const origin = first.identities.revision;
    const match = () => compare(record, origin);

    // Another declaration changes: the same entity has the same violation.
    await apply((def) => {
      broken(def);
      def.tokens.spacing.other = { value: '2px' };
    });
    expect(await match()).toMatchObject({ state: 'persisting' });
    // Another violation at the same entity.
    await apply(spacing('probe', { ref: 'radii.md' }));
    expect(await match()).toMatchObject({ state: 'superseded' });
    // Another error may stop the build before this check.
    await apply(
      DEFINITIONS['PMS_UNKNOWN_THEME/definition.themes.unknown-parent'],
    );
    expect(await match()).toEqual({
      index: 0,
      state: 'unknown',
      evidence: 'first-error-phase',
    });
    // The definition builds, and a page still fails.
    fs.writeFileSync(project.fixture.src(PAGE), box("padding: '3px'"));
    const failing = await apply(null);
    expect(failing.result.document.ok).toBe(false);
    expect(await match()).toEqual({
      index: 0,
      state: 'resolved',
      evidence: 'definition-accepted',
    });
    fs.rmSync(project.fixture.src(PAGE));
    await apply(null);
    expect(await match()).toMatchObject({ evidence: 'revision-accepted' });
  });

  const raw = { padding: '3px' };
  const sizes = (sm, md) => recipe({ variants: { size: { sm, md } } });
  test.each([
    ['a variant of a recipe', sizes(raw, raw), sizes({}, raw)],
    [
      'an axis of a recipe',
      recipe({ variants: { size: { sm: raw }, tone: { calm: raw } } }),
      recipe({ variants: { size: { sm: {} }, tone: { calm: raw } } }),
    ],
    [
      'a slot of a recipe',
      recipe({ slots: ['a', 'b'], base: { a: raw, b: raw } }),
      recipe({ slots: ['a', 'b'], base: { a: {}, b: raw } }),
    ],
    [
      'a property of a style',
      recipe({ base: { padding: '3px', margin: '3px' } }),
      recipe({ base: { margin: '3px' } }),
    ],
    [
      'a compound of a recipe',
      recipe({ ...axis, compoundVariants: [{ css: {} }, { css: raw }] }),
      recipe({ ...axis, compoundVariants: [{ css: raw }] }),
    ],
    [
      'an unknown override of a theme',
      theme('probe', {
        tokens: { spacing: { gone: { value: '1px' }, lost: { value: '1px' } } },
      }),
      theme('probe', { tokens: { spacing: { lost: { value: '1px' } } } }),
    ],
    [
      'a malformed value of a property domain',
      domains({ width: { values: [{}, []] } }),
      domains({ width: { values: [[]] } }),
    ],
    [
      'an unknown field of metadata',
      about({ grants: ['all'], trusted: true }),
      about({ trusted: true }),
    ],
  ])(
    'the repair of %s is never taken for the violation that remains',
    async (_name, both, one) => {
      const first = (await apply(both)).result.document.diagnostics;
      const left = (await apply(one)).result.document.diagnostics;
      expect(first.length).toBeGreaterThan(0);
      expect(left.length).toBeGreaterThan(0);
      const key = ({ code, rule }) => `${code}/${rule}`;
      expect(first.map(key)).toContain(key(left[0]));
      // An identity here would say `persisting` about the repaired one.
      for (const record of [...first, ...left])
        expect(record.identity).toBeNull();
    },
  );

  test('a warning that disappears while a page fails is not resolved', async () => {
    const key =
      'PMS_TARGET_ENHANCEMENT_INEFFECTIVE/targets.enhancement.ineffective';
    const [targets, edit] = WARNINGS[key];
    const first = await apply(edit, targets);
    const record = recordOf(first, key);
    fs.writeFileSync(project.fixture.src(PAGE), box("padding: '3px'"));
    try {
      const failing = await apply(edit, targets);
      // The policy is unchanged. The target evaluation did not run.
      expect(failing.result.document.ok).toBe(false);
      expect(recordOf(failing, key)).toBeUndefined();
      expect(await compare(record, first.identities.revision)).toEqual({
        index: 0,
        state: 'unknown',
        evidence: 'revision-not-accepted',
      });
    } finally {
      fs.rmSync(project.fixture.src(PAGE));
    }
  });

  test('a private entity is never matched, and its identity names nothing', async () => {
    const cycle = 'PMS_TOKEN_CYCLE/definition.tokens.cycle';
    const secret = (name) => (def) => {
      def.tokens.spacing[name] = {
        ref: `spacing.${name}`,
        visibility: 'private',
      };
    };
    const first = await apply(secret(`${PRIVATE}A`));
    const record = recordOf(first, cycle);
    const second = recordOf(await apply(secret(`${PRIVATE}B`)), cycle);
    expect(record.identity.anchor).toBe('private-entity');
    // Two private names give one record: the digests test no guess.
    expect(second.identity).toEqual(record.identity);
    expect(await compare(record, first.identities.revision)).toEqual({
      index: 0,
      state: 'unknown',
      evidence: 'private-anchor',
    });
  });
});

describe('gaps and failures that no source edit repairs', () => {
  const rejection = async (run) => {
    try {
      await run();
    } catch (error) {
      expect(error).toBeInstanceOf(compiler.PmsError);
      return compiler.protocolDiagnostic(error.diagnostics[0], null);
    }
    throw new Error('Expected a refusal.');
  };
  const expectSession = (record, wanted) => {
    expectRecord(record);
    expect(summary(record)).toMatchObject({ fixes: [], anchor: null });
    expect(summary(record)).toMatchObject(wanted);
    expect(record).toMatchObject({ candidates: [], candidatesQuery: {} });
  };

  test('host gaps ask for a resynchronization', async () => {
    const project = await openAgentProject();
    try {
      // A file the host never transformed, as the publication check states it.
      const [missing] = compiler.coverageGapDiagnostics(
        [project.fixture.src('src/page.js')],
        'transform',
      );
      // Written by hand: root can read every file of this environment.
      const unread = {
        ...missing,
        rule: 'coverage.readable',
        context: { file: missing.context.file },
      };
      const options = { rootDir: project.fixture.project };
      fs.renameSync(project.fixture.src('src'), project.fixture.src('moved'));
      const response = await project.dispatch('check', {
        rev: (
          await project.session.applyChanges(
            emptyMutation(await project.revision()),
          )
        ).revision,
      });
      for (const [record, reason] of [
        [
          compiler.protocolDiagnostic(missing, null, options),
          'file-not-analysed',
        ],
        [compiler.protocolDiagnostic(unread, null, options), 'file-unreadable'],
        [response.result.document.diagnostics[0], 'root-missing'],
      ]) {
        see([record]);
        expectRecord(record);
        expect(summary(record)).toMatchObject({
          cause: 'incomplete-validation',
          reason,
          fixes: ['unknown not-applicable requires-host'],
          next: ['resync'],
        });
        expect(JSON.stringify(record.identity)).not.toContain(
          project.fixture.project,
        );
      }
    } finally {
      await project.close();
    }
  });

  test('a generated module of another session is ambiguous', async () => {
    const project = await openAgentProject();
    try {
      const rev = await project.revision();
      expect((await project.session.validate(rev)).ok).toBe(true);
      await project.session.compile(rev);
      const { outDir } = project.fixture;
      const module = fs
        .readdirSync(outDir)
        .find((name) => name.endsWith('.pandamstyle.js'));
      fs.mkdirSync(project.fixture.src('src/foreign'));
      fs.copyFileSync(
        path.join(outDir, module),
        project.fixture.src('src/foreign', module),
      );
      const { document } = await check(
        project,
        `import { create } from './foreign/${module}';\nexport default create;`,
      );
      const record = document.diagnostics.find(
        ({ rule }) => rule === 'provenance.generated-artifact',
      );
      expect(record).toBeDefined();
      see([record]);
      expectRecord(record);
      expect(summary(record)).toMatchObject({
        cause: 'composition|environment',
        reason: 'generated-artifact-not-owned',
        fixes: ['unknown not-applicable unknown'],
        next: ['report'],
      });
    } finally {
      await project.close();
    }
  });

  test('lifecycle failures state their class and the next step', async () => {
    const project = await openAgentProject();
    const rev = await project.revision();
    await project.session.applyChanges(emptyMutation(rev));
    expectSession(await rejection(() => project.session.validate(rev)), {
      cause: 'stale-state',
      next: ['refresh'],
    });
    expectSession(
      await rejection(() => project.session.validate({ projectId: 'x' })),
      { cause: 'request', next: ['fix-request'] },
    );
    const quiet = project.fixture.openPublicSession({ publication: 'none' });
    const { revision } = await quiet.initialize();
    expectSession(await rejection(() => quiet.compile(revision)), {
      cause: 'request',
      next: ['fix-request'],
    });
    await quiet.close();
    await project.close();
    expectSession(await rejection(async () => project.session.validate(rev)), {
      cause: 'stale-state',
      next: ['refresh'],
    });
  });

  test('every reason of an invalid revision has the class of its outcome', () => {
    const classes = {
      'invalid-input': ['request'],
      'constraint-violation': ['unknown'],
      'unsupported-capability': ['compiler-capability'],
      'denied-access': ['authority'],
      'internal-error': ['environment'],
    };
    expect(KEYS.invalidRevisionReasons.sort()).toEqual(
      Object.keys(compiler.INVALID_REVISION_OUTCOMES).sort(),
    );
    const record = (reason) =>
      compiler.protocolDiagnostic(
        compiler.diagnostic({
          code: 'PMS_INVALID_REVISION',
          phase: 'lifecycle',
          rule: 'session.revision-identity',
          context: { reason },
        }),
        null,
      );
    for (const [reason, outcome] of Object.entries(
      compiler.INVALID_REVISION_OUTCOMES,
    )) {
      expect(classes[outcome]).toContain(causeOf(record(reason)));
      expect(record(reason).cause.reason).toBe(reason);
    }
    expect(causeOf(record('not-a-reason'))).toBe('unknown');
  });

  test.each([
    'PMS_SUPERSEDED_REVISION',
    'PMS_ABI_MISMATCH',
    'PMS_GENERATED_ARTIFACT_MISMATCH',
    'PMS_UNSAFE_AUDIT_PATH',
    'PMS_INVALID_OUTPUT',
    'PMS_WATCHER_UNAVAILABLE',
    'PMS_INVALID_REQUEST',
    'PMS_INVALID_CONFIG',
  ])('%s offers no repair', (code) => {
    const record = compiler.protocolDiagnostic(
      compiler.diagnostic({ code, phase: 'lifecycle', context: {} }),
      null,
    );
    const contracts = {
      PMS_SUPERSEDED_REVISION: { cause: 'stale-state', next: ['refresh'] },
      PMS_INVALID_REQUEST: { cause: 'request', next: ['fix-request'] },
      PMS_INVALID_CONFIG: { cause: 'request', next: ['fix-request'] },
    };
    expectSession(
      record,
      contracts[code] ?? { cause: 'environment', next: ['report'] },
    );
  });
});

// ---------------------------------------------------------- exhaustiveness --

function compilerSources(dir = COMPILER) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return compilerSources(file);
    return entry.name.endsWith('.js') &&
      entry.name !== 'diagnostic-contracts.js'
      ? [fs.readFileSync(file, 'utf8')]
      : [];
  });
}
const literals = (pattern) =>
  new Set(
    compilerSources().flatMap((text) =>
      [...text.matchAll(pattern)].map((match) => match[1]),
    ),
  );
const sorted = (values) => [...new Set(values)].sort();

// `PMS_` names that are no public diagnostic of a project: the codes of the
// agent envelope, the internal fault, the errors a generated module throws at
// run time, and names that are not codes.
const OTHER_NAMES = [
  ...Object.values(compiler.AgentCodes),
  'PMS_SESSION_INTERNAL',
  'PMS_TOKEN_RUNTIME',
  'PMS_UNCOMPILED_CREATE',
  'PMS_UNCOMPILED_PATTERN',
  'PMS_CONTEXT',
  'PMS_INJECTED_PUBLICATION_FAILURE',
  'PMS_PARSE_OWNER__',
  'PMS_UPDATE_AGENT_TYPES',
  'PMS_WORK_ELIMINATED',
];
// Rules of the session codes, and rules built from a prefix and a name.
const OTHER_RULES = [
  'artifact-set.coherence',
  'audit.anchored-io',
  'coverage.json',
  'publication.accepted-member',
  'publication.output',
  'session.accepted-snapshot',
  'sdk.configuration',
  'session.internal',
  'sdk.request',
  'session.revision-identity',
];
// Contracts that no compiler run can show, and why.
const WITHOUT_EXAMPLE = [
  // The supported catalog has no author-approvable integer grammar row.
  'PMS_INVALID_PROPERTY_DOMAIN/property-domains.non-integer',
  // No producer: a page gets the unknown-token answer for a private name.
  'PMS_TOKEN_NOT_PUBLIC/visibility.consumer',
  // The pinned Browserslist parses any text, and refuses it when it resolves.
  'PMS_INVALID_TARGET_CONFIG/targets.query.syntax',
  // Every query type of the pinned Browserslist is classified.
  'PMS_INVALID_TARGET_CONFIG/targets.query.unclassified',
];

describe('exhaustiveness', () => {
  const pairs = [...KEYS.page, ...KEYS.definition];
  const codeOf = (key) => key.split('/')[0];

  test('every public code has a contract, and every contract a public code', () => {
    const codes = Object.values(compiler.Codes);
    expect(sorted([...pairs.map(codeOf), ...KEYS.session])).toEqual(
      sorted(codes),
    );
    expect(
      sorted(literals(/\b(PMS_[A-Z_]+)/g)).filter(
        (name) => !codes.includes(name) && !OTHER_NAMES.includes(name),
      ),
    ).toEqual([]);
  });

  test('every rule in the compiler source has a contract', () => {
    const rules = new Set(pairs.map((key) => key.slice(key.indexOf('/') + 1)));
    const written = literals(
      /'((?:artifact-set|audit|conditions|coverage|definition|metadata|module|patterns|profile|property-domains|provenance|publication|recipe|registry|sdk|session|static-resolution|supported-properties|targets|token|visibility)(?:\.[a-z-]+)+)'/g,
    );
    const operations = compiler.REGISTRY_ENTRIES.map(({ name }) => name);
    expect(
      sorted(written).filter(
        (rule) =>
          !rules.has(rule) &&
          !OTHER_RULES.includes(rule) &&
          !operations.includes(rule),
      ),
    ).toEqual([]);
  });

  test('every closed problem of a value that is not static is raised', () => {
    const written = literals(/'([a-z]+(?:-[a-z]+)+)'/g);
    for (const problem of KEYS.nonStaticProblems)
      expect(written).toContain(problem);
  });

  // Keep this test last: the runs above fill `observed`.
  test('every contract was shown by a compiler run of this file', () => {
    expect(
      sorted(pairs.filter((key) => !WITHOUT_EXAMPLE.includes(key))),
    ).toEqual(sorted([...observed].filter((key) => pairs.includes(key))));
    for (const key of WITHOUT_EXAMPLE) expect(observed).not.toContain(key);
  });
});
