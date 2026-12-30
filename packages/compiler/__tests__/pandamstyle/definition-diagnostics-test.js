/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const path = require('node:path');
const { freshCopyOf, runAgent } = require('./pms-helpers');
const {
  compiler,
  emptyMutation,
  openAgentProject,
  readRecord,
} = require('./agent-helpers');

const privateOrdinal = (kind, ordinal) => ({
  kind,
  visibility: 'private',
  ordinal,
});
const secret = 'definitionSentinel';
const fixture = (extra) => ({
  systemId: 'definition-diagnostics',
  __source: `/author/root/${secret}.js`,
  ...extra,
});

function failure(definition) {
  try {
    compiler.buildDesignSystem(definition);
  } catch (error) {
    expect(error).toBeInstanceOf(compiler.PmsError);
    expect(
      JSON.stringify({
        message: error.message,
        diagnostics: error.diagnostics,
      }),
    ).not.toMatch(/definitionSentinel|\/author\/root/);
    return error.diagnostics[0];
  }
  throw new Error('Expected the design-system build to fail.');
}

test('a cycle counts all private tokens of its kind and uses only the cyclic suffix', () => {
  const entries = [
    ['publicLead', { ref: `spacing.${secret}A` }],
    [`${secret}Z`, { visibility: 'private', ref: `spacing.${secret}A` }],
    [`${secret}A`, { visibility: 'private', ref: `spacing.${secret}Z` }],
    ['aaaa', { visibility: 'private', value: '1px' }],
  ];
  const first = failure(
    fixture({ tokens: { spacing: Object.fromEntries(entries) } }),
  );
  const reordered = failure(
    fixture({
      tokens: {
        spacing: Object.fromEntries([
          entries[0],
          ...entries.slice(1).reverse(),
        ]),
      },
    }),
  );
  expect(reordered).toEqual(first);
  expect(first).toMatchObject({
    code: 'PMS_TOKEN_CYCLE',
    rule: 'definition.tokens.cycle',
    source: 'design-system',
    context: {
      field: 'ref',
      entity: privateOrdinal('token', 1),
      cycle: [1, 2, 1].map((ordinal) => privateOrdinal('token', ordinal)),
      cycleLength: 3,
    },
  });
});

test('cycle references have a fixed prefix bound without changing the total or verdict', () => {
  const spacing = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [
      `${secret}${index}`,
      { visibility: 'private', ref: `spacing.${secret}${(index + 1) % 20}` },
    ]),
  );
  const result = failure(fixture({ tokens: { spacing } }));
  expect(result.context.cycle).toHaveLength(16);
  expect(result.context.cycleLength).toBe(21);
  expect(result.context.cycle[0]).toEqual(privateOrdinal('token', 0));
});

test.each([
  ['empty-segment', { '': { value: '1px' } }, 'PMS_UNKNOWN_TOKEN'],
  ['shape', { gap: '1px' }, 'PMS_FORBIDDEN_VALUE'],
  [
    'duplicate',
    {
      [`${secret}.leaf`]: { value: '1px' },
      [secret]: { leaf: { visibility: 'private', value: '2px' } },
    },
    'PMS_DUPLICATE_TOKEN',
  ],
  [
    'duplicate',
    {
      [secret]: { leaf: { visibility: 'private', value: '2px' } },
      [`${secret}.leaf`]: { value: '1px' },
    },
    'PMS_DUPLICATE_TOKEN',
  ],
])(
  'token %s reports the rule without inventing a selectable address',
  (rule, spacing, code) => {
    const result = failure(fixture({ tokens: { spacing } }));
    expect(result).toMatchObject({
      code,
      rule: `definition.tokens.${rule}`,
      context: { entity: null, field: 'tokens' },
    });
  },
);

test('category mismatch renders the known public endpoint and the private endpoint by rank', () => {
  const result = failure(
    fixture({
      tokens: {
        spacing: { gap: { ref: `${secret}.ink` } },
        [secret]: { ink: { visibility: 'private', value: '#123456' } },
      },
    }),
  );
  expect(result.context).toEqual({
    entity: { token: 'spacing.gap' },
    field: 'ref',
    reference: privateOrdinal('token', 0),
    refused: { kind: 'token', visibility: 'private' },
  });
});

test.each(['constructor', 'toString', 'absent'])(
  'an undeclared name is not a registry fact even when it is a prototype key (%s)',
  (ref) => {
    const result = failure(fixture({ tokens: { spacing: { gap: { ref } } } }));
    expect(result).toMatchObject({
      code: 'PMS_UNKNOWN_TOKEN',
      rule: 'definition.tokens.reference',
      context: {
        reference: null,
        entity: { token: 'spacing.gap' },
        refused: { token: ref },
      },
    });
  },
);

test('a later fatal reference cannot expose a token with conflicting declarations', () => {
  const result = failure(
    fixture({
      tokens: {
        colors: {
          [`${secret}.leaf`]: { value: '#123456' },
          [secret]: { leaf: { visibility: 'private', value: '#abcdef' } },
        },
        spacing: { gap: { ref: `colors.${secret}.leaf` } },
      },
    }),
  );
  expect(result).toMatchObject({
    code: 'PMS_INVALID_TOKEN_CATEGORY',
    context: { reference: null, entity: { token: 'spacing.gap' } },
  });
});

test.each(['é', '\\', '\u0001'])(
  'an address with %p is bounded in serialized bytes',
  (character) => {
    const name = character.repeat(130);
    const result = failure(
      fixture({ tokens: { spacing: { [name]: { ref: 'spacing.absent' } } } }),
    );
    expect(result.context).toEqual({
      entity: null,
      field: 'ref',
      reference: null,
      refused: { token: 'spacing.absent' },
    });
    const short = character.repeat(40);
    const allowed = failure(
      fixture({ tokens: { spacing: { [short]: { ref: 'spacing.absent' } } } }),
    );
    expect(allowed.context.entity).toEqual({ token: `spacing.${short}` });
  },
);

test.each([
  ['shape', { base: {} }, null, 'PMS_INVALID_THEME'],
  [
    'parent-type',
    { dark: { extends: { [secret]: secret } } },
    { theme: 'dark' },
    'PMS_INVALID_THEME',
  ],
  [
    'overrides-shape',
    { dark: { tokens: [secret] } },
    { theme: 'dark' },
    'PMS_INVALID_THEME',
  ],
  [
    'unknown-parent',
    { dark: { extends: 'nite' } },
    { theme: 'dark' },
    'PMS_UNKNOWN_THEME',
  ],
  [
    'unknown-override',
    { dark: { tokens: { spacing: { gapp: { value: '1px' } } } } },
    { theme: 'dark' },
    'PMS_UNKNOWN_TOKEN',
  ],
])(
  'theme %s reports only declared selectable facts',
  (rule, themes, entity, code) => {
    expect(failure(fixture({ themes }))).toMatchObject({
      code,
      rule: `definition.themes.${rule}`,
      context: { entity },
    });
  },
);

test('a mixed theme token cycle retains the public token but ranks its private peer', () => {
  const result = failure(
    fixture({
      tokens: {
        spacing: {
          gap: { value: '1px' },
          [secret]: { value: '2px', visibility: 'private' },
        },
      },
      themes: {
        dark: {
          tokens: {
            spacing: {
              gap: { ref: `spacing.${secret}` },
              [secret]: { ref: 'spacing.gap' },
            },
          },
        },
      },
    }),
  );
  expect(result.context).toEqual({
    entity: { theme: 'dark' },
    field: 'tokens',
    token: privateOrdinal('token', 0),
    cycle: [
      privateOrdinal('token', 0),
      { token: 'spacing.gap' },
      privateOrdinal('token', 0),
    ],
    cycleLength: 3,
  });
});

test('condition shape uses a declared address and a closed field', () => {
  expect(
    failure(fixture({ conditions: { night: { selector: [secret] } } })),
  ).toMatchObject({
    code: 'PMS_UNKNOWN_CONDITION',
    rule: 'definition.conditions.shape',
    context: { entity: { condition: 'night' }, field: 'conditions' },
  });
});

const axis = `${secret}Axis`;
const value = `${secret}Value`;
const slot = `${secret}Slot`;
const variants = { [axis]: { [value]: {} } };
test.each([
  ['jsx', { jsx: secret }, 'jsx'],
  ['slots', { slots: [slot, slot] }, 'slots'],
  ['unknown-slot', { slots: [slot], base: { [secret]: {} } }, 'base'],
  ['shape', { variants: { [axis]: { [value]: secret } } }, 'variants'],
  ['axis-name', { variants: { '': {} } }, 'variants'],
  [
    'unknown-axis',
    { variants, defaultVariants: { [slot]: value } },
    'defaultVariants',
  ],
  [
    'unknown-value',
    { variants, defaultVariants: { [axis]: secret } },
    'defaultVariants',
  ],
  [
    'default-type',
    { variants: { [axis]: { 1: {} } }, defaultVariants: { [axis]: 1 } },
    'defaultVariants',
  ],
  [
    'compounds-shape',
    { compoundVariants: { [secret]: true } },
    'compoundVariants',
  ],
  ['compound-no-axis', { compoundVariants: [{ css: {} }] }, 'compoundVariants'],
  ['responsive', { variants, responsive: [secret] }, 'responsive'],
  [
    'compound-empty-domain',
    { variants, compoundVariants: [{ [axis]: [], css: {} }] },
    'compoundVariants',
  ],
  [
    'compound-duplicate-value',
    { variants, compoundVariants: [{ [axis]: [value, value], css: {} }] },
    'compoundVariants',
  ],
  [
    'compound-duplicate-predicate',
    {
      variants,
      compoundVariants: [
        { [axis]: value, css: {} },
        { [axis]: value, css: {} },
      ],
    },
    'compoundVariants',
  ],
])(
  'private recipe %s omits its untrusted values and child names',
  (rule, patch, field) => {
    const result = failure(
      fixture({
        recipes: {
          [secret]: { visibility: 'private', ...patch },
          aLowerPrivateRecipe: { visibility: 'private', base: {} },
        },
      }),
    );
    expect(result).toMatchObject({
      source: 'design-system',
      rule: `definition.recipes.${rule}`,
      context: { field, entity: privateOrdinal('recipe', 1) },
      repair: { applicable: false, reason: 'requires-design-system-role' },
    });
  },
);

test('warm SDK, check views and indexed reads share safe definition evidence and preserve fallback identity', async () => {
  const project = await openAgentProject();
  try {
    const rev = await project.revision();
    const accepted = await project.dispatch('check', { rev });
    expect(accepted.result.document.ok).toBe(true);
    const definition = project.definition();
    definition.tokens.spacing.publicProbe = { ref: `colors.${secret}` };
    definition.tokens.colors[secret] = {
      visibility: 'private',
      value: '#123456',
    };
    await project.session.applyChanges({ ...emptyMutation(rev), definition });
    const current = await project.revision();
    const sdk = await project.session.validate(current);
    expect(sdk.ok).toBe(false);
    expect(JSON.stringify(sdk)).not.toContain(secret);

    for (const view of ['compact', 'detail']) {
      const check = await project.dispatch('check', { rev: current }, { view });
      expect(check.identities.designSystem).toBeUndefined();
      expect(check).toMatchObject({
        failure: { stage: 'bootstrap' },
        identities: {
          lastValidDesignSystem: {
            systemId: accepted.identities.designSystem.systemId,
            registryDigest: null,
            derivedFromRevision: rev,
          },
        },
        result: {
          document: {
            ok: false,
            designSystem: { systemId: null, registryDigest: null },
            diagnosticsTotal: 1,
          },
        },
      });
      const [entry] = check.result.document.diagnostics;
      expect(entry).toMatchObject({
        code: 'PMS_INVALID_TOKEN_CATEGORY',
        role: 'design-system',
        source: { label: 'design-system', file: null },
        context: {
          entity: { token: 'spacing.publicProbe' },
          reference: {
            kind: 'token',
            visibility: 'private',
            ordinal: expect.any(Number),
          },
        },
        cause: { class: 'definition', confidence: 'established' },
        fixes: [
          {
            kind: 'edit-design-system-definition',
            applicability: 'not-applicable',
          },
        ],
        candidates: [],
        identity: { anchor: 'private-entity', scope: { kind: 'definition' } },
      });
      expect(entry.candidatesQuery).toEqual({});
      expect(JSON.stringify(check)).not.toMatch(/definitionSentinel|#123456/);
      const read = await readRecord(
        project.dispatch,
        current,
        { kind: 'diagnostic', index: 0 },
        262144,
        view,
      );
      expect(JSON.parse(read.text)).toEqual(entry);
    }

    definition.tokens.spacing.publicProbe = { value: '8px' };
    await project.session.applyChanges({
      ...emptyMutation(current),
      definition,
    });
    const repaired = await project.revision();
    const describe = await project.dispatch('describe', {
      rev: repaired,
      entity: { kind: 'address', address: { token: 'spacing.publicProbe' } },
    });
    expect(describe.result.page.records[0]).toMatchObject({
      entity: { token: 'spacing.publicProbe' },
      visibility: 'public',
    });
  } finally {
    await project.close();
  }
});

test.each([
  [
    'PMS_FORBIDDEN_VALUE',
    'structural-domain',
    { display: secret },
    { reason: 'not-in-domain' },
  ],
  [
    'PMS_FORBIDDEN_VALUE',
    'category-strict',
    { padding: secret },
    { reason: 'not-in-domain' },
  ],
  [
    'PMS_FORBIDDEN_VALUE',
    'property-domain',
    { width: secret },
    { reason: 'not-in-domain' },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY_FORM',
    'supported-properties.composite-forms',
    { border: secret },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY',
    'supported-properties.not-admitted',
    { objectFit: secret },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY',
    'supported-properties.alias',
    { wordWrap: secret },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY',
    'supported-properties.deprecated',
    { clip: secret },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY',
    'supported-properties.platform-extension',
    { WebkitAppRegion: secret },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY',
    'supported-properties.unrecognized',
    { [secret]: secret },
  ],
  ['PMS_UNKNOWN_CONDITION', 'conditions.named-only', { [`_${secret}`]: {} }],
  [
    'PMS_UNKNOWN_CONDITION',
    'conditions.named-only',
    { display: { [secret]: 'block' } },
    { path: ['base', { index: 0 }, { index: 0 }] },
  ],
  [
    'PMS_UNKNOWN_TOKEN',
    'registry.tokens',
    { padding: compiler.token(`spacing.${secret}`) },
    { token: null },
  ],
  [
    'PMS_INVALID_TOKEN_CATEGORY',
    'category-strict',
    { padding: compiler.token(`${secret}.ink`) },
    { token: privateOrdinal('token', 1) },
  ],
])(
  'recipe CSS reports %s (%s) with only safe definition facts',
  (code, rule, base, extra = {}) => {
    const result = failure(
      fixture({
        tokens: {
          sizes: { md: { value: '12px' } },
          [secret]: {
            ink: { visibility: 'private', value: secret },
            a: { visibility: 'private', value: '8px' },
          },
        },
        propertyDomains: { width: { values: ['auto'], tokens: ['sizes'] } },
        recipes: {
          [secret]: { visibility: 'private', base },
          aLowerPrivateRecipe: { visibility: 'private' },
        },
      }),
    );
    const target = { field: 'base', entity: privateOrdinal('recipe', 1) };
    expect(result).toMatchObject({
      source: 'design-system',
      location: null,
      phase: 'registry',
      code,
      rule: `definition.recipes.css.${rule}`,
      autofix: null,
      repair: {
        applicable: false,
        target,
        reason: 'requires-design-system-role',
      },
    });
    expect(result.context).toEqual({
      ...target,
      path: ['base', { index: 0 }],
      ...extra,
    });
    expect(result).not.toHaveProperty('candidates');
  },
);

test('a public recipe names its variant, its slot and the refused token', () => {
  const result = failure(
    fixture({
      recipes: {
        button: {
          slots: ['root'],
          variants: {
            size: { sm: { root: { padding: compiler.token('colors.ink') } } },
          },
        },
      },
      tokens: { colors: { ink: { value: '#123456' } } },
    }),
  );
  expect(result.context).toEqual({
    field: 'variants',
    entity: { recipe: 'button' },
    token: { token: 'colors.ink' },
    path: ['variants', 'size', 'sm', 'root', 'padding'],
    property: 'padding',
    refused: { token: 'colors.ink' },
  });
  expect(result.message).toMatch(
    /Refused: token "colors\.ink", at variants\.size\.sm\.root\.padding of recipe "button"\.$/,
  );
});

test('an oversized recipe or token address is withheld, and its name is cut', () => {
  const name = 'oversized'.repeat(40);
  const result = failure(
    fixture({
      tokens: { colors: { [name]: { value: '#123456' } } },
      recipes: {
        [name]: { base: { padding: compiler.token(`colors.${name}`) } },
      },
    }),
  );
  expect(result.context).toEqual({
    field: 'base',
    entity: null,
    token: null,
    path: ['base', 'padding'],
    property: 'padding',
    refused: { token: `${`colors.${name}`.slice(0, 120)}...` },
  });
});

test('recipe CSS failures preserve the warm verdict and the same record in both check views', async () => {
  const project = await openAgentProject();
  try {
    const rev = await project.revision();
    const definition = project.definition();
    definition.recipes[secret] = {
      visibility: 'private',
      base: { display: secret, padding: compiler.token('colors.blue.500') },
    };
    await project.session.applyChanges({ ...emptyMutation(rev), definition });
    const current = await project.revision();
    const sdk = await project.session.validate(current);
    expect(sdk.ok).toBe(false);
    expect(JSON.stringify(sdk)).not.toMatch(
      /definitionSentinel|colors\.blue\.500|#2563eb/,
    );
    const checks = [];
    for (const view of ['compact', 'detail']) {
      const check = await project.dispatch('check', { rev: current }, { view });
      expect(check).toMatchObject({
        failure: { stage: 'bootstrap' },
        result: { document: { ok: false, diagnosticsTotal: 2 } },
      });
      checks.push(check.result.document.diagnostics);
      for (const [
        index,
        entry,
      ] of check.result.document.diagnostics.entries()) {
        expect(entry).toMatchObject({
          role: 'design-system',
          source: { label: 'design-system', file: null },
          cause: { class: 'definition', reason: entry.rule },
          fixes: [
            {
              kind: 'edit-design-system-definition',
              applicability: 'not-applicable',
            },
          ],
          next: [{ step: 'report' }],
          candidates: [],
          candidatesTotal: 0,
          candidatesQuery: {},
          identity: null,
          relations: [],
        });
        const read = await readRecord(
          project.dispatch,
          current,
          { kind: 'diagnostic', index },
          262144,
          view,
        );
        expect(JSON.parse(read.text)).toEqual(entry);
      }
      expect(JSON.stringify(check)).not.toMatch(
        /definitionSentinel|colors\.blue\.500|#2563eb/,
      );
    }
    expect(checks[0]).toEqual(checks[1]);
  } finally {
    await project.close();
  }
});

test('a definition file reports the compound CSS site without its path or names', () => {
  const project = freshCopyOf('valid');
  const definitionFile = `${secret}.mjs`;
  fs.writeFileSync(
    path.join(project, definitionFile),
    `export default ${JSON.stringify({
      systemId: 'recipe-css-file',
      recipes: {
        [secret]: {
          visibility: 'private',
          variants: { [axis]: { ...variants[axis], other: {} } },
          compoundVariants: [
            { [axis]: 'other', css: { display: 'block' } },
            { [axis]: value, css: { display: secret } },
          ],
        },
      },
    })}`,
  );
  fs.writeFileSync(
    path.join(project, 'pandamstyle.config.js'),
    `module.exports = ${JSON.stringify({
      definition: `./${definitionFile}`,
      roots: ['./src'],
      outDir: './generated',
    })}`,
  );
  const { status, stdout, stderr, envelope } = runAgent(project, 'check');
  expect(status).toBe(21);
  expect(stdout).not.toContain(secret);
  // The document is the whole output, so no text shows the project path.
  expect(stderr).toBe('');
  expect(stdout).toMatch(/^[^\n]*\n$/);
  const { diagnostics } = envelope.result.document;
  expect(diagnostics).toHaveLength(1);
  // The project identity is the root path.
  const [{ revision, ...record }] = diagnostics;
  expect(revision.projectId).toBe(project);
  expect(JSON.stringify(record)).not.toContain(project);
  expect(record).toMatchObject({
    code: 'PMS_FORBIDDEN_VALUE',
    rule: 'definition.recipes.css.structural-domain',
    role: 'design-system',
    context: {
      compoundIndex: 1,
      field: 'css',
      entity: privateOrdinal('recipe', 0),
    },
    candidates: [],
    repair: { applicable: false },
  });
});
