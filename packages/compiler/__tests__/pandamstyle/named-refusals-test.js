/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const { compiler } = require('./agent-helpers');

const { token, targets } = compiler;
const ref = (name) => ['$resource', name];
const HIDDEN = 'hiddenSentinel';

const definitionOf = (edit = () => {}) => {
  const definition = {
    systemId: 'named-refusals',
    tokens: {
      colors: {
        ink: { value: '#123456' },
        [HIDDEN]: { value: '#abcdef', visibility: 'private' },
      },
      spacing: { md: { value: '8px' } },
    },
    recipes: {},
    resources: {
      pulse: {
        kind: 'keyframes',
        value: { from: { opacity: 0 }, to: { opacity: 1 } },
      },
      [HIDDEN]: {
        kind: 'declarations',
        visibility: 'private',
        value: { opacity: 0.5 },
      },
    },
  };
  edit(definition);
  return definition;
};

function refusalsOf(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  throw new Error('Expected a refusal.');
}
const refusalOf = (run) => {
  const [first, ...others] = refusalsOf(run);
  expect(others).toEqual([]);
  return first;
};
const build = (edit) => compiler.buildDesignSystem(definitionOf(edit));

describe('a page', () => {
  const page = (value) =>
    refusalOf(() => build().create({ box: { boxShadow: value } }));

  test('names a resource that is not declared', () => {
    expect(page(ref('shell-wide'))).toMatchObject({
      code: 'PMS_MISSING_RESOURCE',
      message:
        'A resource reference does not resolve. Refused: resource "shell-wide", at boxShadow.',
    });
    expect(page(ref('shell-wide')).context).toEqual({
      property: 'boxShadow',
      refused: { resource: 'shell-wide' },
    });
  });

  test('gets the same answer for a private resource and a missing one', () => {
    const answers = [true, false].map((declared) =>
      refusalOf(() =>
        build((d) => {
          if (!declared) delete d.resources[HIDDEN];
        }).create({ box: { boxShadow: ref(HIDDEN) } }),
      ),
    );
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0].code).toBe('PMS_MISSING_RESOURCE');
  });

  test('names a resource of another kind, and cuts a long name', () => {
    expect(page(ref('pulse'))).toMatchObject({
      code: 'PMS_RESOURCE_KIND',
      context: { property: 'boxShadow', refused: { resource: 'pulse' } },
    });
    const { message, context } = page(ref('n'.repeat(5000)));
    expect(context.refused.resource).toBe(`${'n'.repeat(120)}...`);
    expect(message.length).toBeLessThan(300);
  });
});

const recipe = (config) => (d) => {
  d.recipes.button = config;
};

// [case, edit, code, message, the facts of the context]
test.each([
  [
    'a wrong token in a track list',
    (d) => {
      d.resources.columns = { kind: 'tracks', value: [token('spacing.nope')] };
    },
    'PMS_MISSING_RESOURCE',
    'A resource reference does not resolve. Refused: token "spacing.nope", at [0] of resource "columns".',
    {
      field: 'resources',
      resource: 'columns',
      path: [2, 'value', '0'],
      refused: { token: 'spacing.nope' },
    },
  ],
  [
    'a wrong token in a variant',
    recipe({ variants: { size: { sm: { padding: token('spacing.nope') } } } }),
    'PMS_UNKNOWN_TOKEN',
    'A recipe style references an undeclared token. Check its reference against the token declarations. Refused: token "spacing.nope", at variants.size.sm.padding of recipe "button".',
    {
      entity: { recipe: 'button' },
      field: 'variants',
      path: ['variants', 'size', 'sm', 'padding'],
      property: 'padding',
      refused: { token: 'spacing.nope' },
      token: null,
    },
  ],
  [
    'a value that a recipe may not use',
    recipe({ base: { display: 'block', transform: 'none' } }),
    'PMS_FORBIDDEN_VALUE',
    'A recipe style requires a literal or declared token admitted by the property. Refused: "none", at base.transform of recipe "button".',
    {
      entity: { recipe: 'button' },
      field: 'base',
      path: ['base', 'transform'],
      property: 'transform',
      reason: 'not-in-domain',
      refused: { value: '"none"' },
    },
  ],
  [
    'a slot of a compound',
    recipe({
      slots: ['root'],
      variants: { size: { sm: {} } },
      compoundVariants: [{ size: 'sm', css: { root: { $use: ref('nope') } } }],
    }),
    'PMS_MISSING_RESOURCE',
    'A resource reference does not resolve. Refused: resource "nope", at compoundVariants[0].css.root.$use[1] of recipe "button".',
    {
      compoundIndex: 0,
      entity: { recipe: 'button' },
      field: 'css',
      path: ['compoundVariants', 0, 'css', 'root', '$use', '1'],
      property: '$use',
      refused: { resource: 'nope' },
    },
  ],
  [
    'an axis that is not declared',
    recipe({
      variants: { size: { sm: {} } },
      defaultVariants: { sise: 'sm' },
    }),
    'PMS_INVALID_VARIANT_KEY',
    'This recipe selection names an undeclared axis. Refused: "sise", at defaultVariants of recipe "button".',
    {
      entity: { recipe: 'button' },
      field: 'defaultVariants',
      path: ['defaultVariants'],
      refused: { value: '"sise"' },
    },
  ],
  [
    'a token that refers to a missing one',
    (d) => {
      d.tokens.spacing.gap = { ref: 'spacing.nope' };
    },
    'PMS_UNKNOWN_TOKEN',
    'A token references an undeclared token. Refused: token "spacing.nope", at token "spacing.gap".',
    {
      entity: { token: 'spacing.gap' },
      field: 'ref',
      reference: null,
      refused: { token: 'spacing.nope' },
    },
  ],
  [
    'a token without a declaration',
    (d) => {
      d.tokens.spacing.gap = '8px';
    },
    'PMS_FORBIDDEN_VALUE',
    'A token declaration must contain a supported value or reference. Refused: "8px", at tokens.spacing.gap.',
    {
      entity: null,
      field: 'tokens',
      path: ['tokens', 'spacing', 'gap'],
      refused: { value: '"8px"' },
    },
  ],
  [
    'a theme override of a missing token',
    (d) => {
      d.themes = { dark: { tokens: { colors: { inc: { value: '#000' } } } } };
    },
    'PMS_UNKNOWN_TOKEN',
    'A theme override matches no declared token. Refused: token "colors.inc", at tokens of theme "dark".',
    {
      entity: { theme: 'dark' },
      field: 'tokens',
      path: ['tokens'],
      refused: { token: 'colors.inc' },
      token: null,
    },
  ],
])('a definition names %s', (_name, edit, code, message, context) => {
  const refusal = refusalOf(() => build(edit));
  expect(refusal).toMatchObject({ code, message });
  expect(refusal.context).toEqual(context);
});

// A private declaration keeps its names: a consumer reads these records too.
test.each([
  [
    'a private recipe',
    recipe({ visibility: 'private', base: { [HIDDEN]: 1, display: 'block' } }),
    ['base', { index: 0 }],
    null,
  ],
  [
    'a private resource',
    (d) => {
      d.resources.own = {
        kind: 'tracks',
        visibility: 'private',
        value: [token(`spacing.${HIDDEN}Typo`)],
      };
    },
    [2, 'value', { index: 0 }],
    null,
  ],
  [
    'a private token',
    (d) => {
      d.tokens.spacing[HIDDEN] = { visibility: 'private', ref: `x.${HIDDEN}` };
    },
    undefined,
    null,
  ],
  [
    'a private token of a wrong shape',
    (d) => {
      d.tokens.spacing[HIDDEN] = {
        visibility: 'private',
        ref: 'a.b',
        value: { [HIDDEN]: 1 },
      };
    },
    ['tokens', { index: 1 }, { index: 1 }],
    null,
  ],
  [
    'an address with one private declaration',
    (d) => {
      d.tokens.spacing = {
        [`${HIDDEN}.a.b`]: { value: '1px' },
        [`${HIDDEN}.a`]: { b: { value: '2px' } },
        [HIDDEN]: { a: { b: { value: '3px', visibility: 'private' } } },
      };
    },
    ['tokens', { index: 1 }, { index: 1 }, { index: 0 }],
    null,
  ],
  [
    'a theme override of a private token',
    (d) => {
      d.themes = { dark: { tokens: { colors: { [HIDDEN]: '#000' } } } };
    },
    ['tokens', { index: 0 }, { index: 0 }],
    null,
  ],
  [
    'a public token on a private one',
    (d) => {
      d.tokens.spacing.gap = { ref: `colors.${HIDDEN}` };
    },
    undefined,
    { kind: 'token', visibility: 'private' },
  ],
  [
    'a public recipe on a private resource of another kind',
    recipe({ base: { boxShadow: ref(HIDDEN) } }),
    ['base', 'boxShadow', '1'],
    { kind: 'resource', visibility: 'private' },
  ],
  [
    'a public resource on a private one',
    (d) => {
      d.resources.own = { kind: 'declarations', value: { $use: ref(HIDDEN) } };
    },
    [2, 'value', '$use', '1'],
    { kind: 'resource', visibility: 'private' },
  ],
])('%s is refused without its names', (_name, edit, path, refused) => {
  const refusals = refusalsOf(() => build(edit));
  for (const { message } of refusals) expect(message).toMatch(/private|\[\d\]/);
  expect(JSON.stringify(refusals)).not.toContain(HIDDEN);
  expect(refusals[0].context.path).toEqual(path);
  expect(refusals[0].context.refused ?? null).toEqual(refused);
});

describe('the policy of a color keyword that a token holds', () => {
  const KEY = 'value:token(colors.mark)/mark';
  const resolution = targets.resolveTargets({
    profiles: ['project:safari'],
    define: { safari: { query: 'safari 18.2' } },
  }).record;
  const system = (feature, edit, options) => {
    const definition = definitionOf((d) => {
      d.tokens.colors.mark = { value: 'Mark' };
      if (feature != null)
        d.enhancements = [{ feature, fallback: { kind: 'degrade' } }];
      edit?.(d.tokens.colors);
    });
    return compiler.buildDesignSystem(definition, options, {
      targets: resolution,
    });
  };
  const evaluate = (designSystem) =>
    targets.evaluateProjectTargets({
      resolution,
      designSystem,
      designSystemRules: [],
      pages: [],
    });
  const variableOf = (designSystem) =>
    /--[^)]+/.exec(designSystem.varsByToken['colors.mark'])[0];
  const hide = (colors) => {
    colors.mark.visibility = 'private';
  };

  test('the refusal gives the key to write', () => {
    const [error] = evaluate(system()).errors;
    expect(error.message).toMatch(
      /^value:token\(colors\.mark\)\/mark is incompatible on safari 18\.2 /,
    );
    expect(error.context.feature).toBe(KEY);
  });

  test('the key stays valid when the class prefix and the hash change', () => {
    const plain = system(KEY);
    const prefixed = system(KEY, null, { classNamePrefix: 'other' });
    expect(variableOf(prefixed)).not.toBe(variableOf(plain));
    for (const designSystem of [plain, prefixed]) {
      const { errors, warnings, facts } = evaluate(designSystem);
      expect(errors).toEqual([]);
      expect(warnings).toMatchObject([
        {
          code: 'PMS_TARGET_ENHANCEMENT_DEGRADED',
          context: { feature: KEY },
        },
      ]);
      expect(facts.features).toContainEqual(
        expect.objectContaining({ feature: KEY, required: false }),
      );
      expect(designSystem.snapshot.targetFacts.features).toContainEqual(
        expect.objectContaining({ feature: KEY, required: false }),
      );
    }
  });

  test('a renamed token names the policy that no longer matches', () => {
    const refusal = refusalOf(() =>
      system(KEY, (colors) => {
        colors.marker = colors.mark;
        delete colors.mark;
      }),
    );
    expect(refusal).toMatchObject({
      code: 'PMS_INVALID_ENHANCEMENT_POLICY',
      message: `Enhancement policy ${KEY} matches no token: "colors.mark" is not declared. If the token was renamed, write its new name in the key.`,
      context: { index: 0, feature: KEY },
    });
  });

  test('a generated name is refused, with the key to write', () => {
    const old = `value:${variableOf(system())}/mark`;
    expect(refusalOf(() => system(old))).toMatchObject({
      code: 'PMS_INVALID_ENHANCEMENT_POLICY',
      message: `Enhancement policy ${old} is written with a generated name, which is not stable. Write ${KEY}.`,
      context: { feature: old, expected: KEY },
    });
    expect(refusalOf(() => system('value:--stale/mark')).message).toMatch(
      /No public token has this name: write value:token\(<token>\)\/mark /,
    );
  });

  test('a private token is covered by its key, and never named', () => {
    const [error] = evaluate(system(null, hide)).errors;
    const covered = evaluate(system(KEY, hide));
    const wrong = refusalOf(() =>
      system('value:token(colors.mark)/nothing', hide),
    );
    const old = refusalOf(() =>
      system(`value:${variableOf(system())}/mark`, hide),
    );
    expect(error.message).toContain('the policy key is value:token(<token>)/');
    expect(covered.errors).toEqual([]);
    expect(JSON.stringify([error, covered, wrong, old])).not.toContain(
      'colors.mark',
    );
  });

  test('a change of visibility alone changes the key of a live session', () => {
    const accumulator = targets.createTargetAccumulator();
    const keys = [null, hide, null].map((edit) => {
      const { errors } = targets.evaluateProjectTargets({
        resolution,
        designSystem: system(null, edit),
        designSystemRules: [],
        pages: [],
        accumulator,
      });
      return errors[0].context.feature;
    });
    expect(keys).toEqual([KEY, `value:${variableOf(system())}/mark`, KEY]);
  });

  test('the literal is refused as what it is: a color to declare', () => {
    const refusal = refusalOf(() =>
      build((d) => {
        d.propertyDomains = {
          borderColor: { values: ['Mark'], tokens: ['colors'] },
        };
      }),
    );
    expect(refusal.message).toBe(
      `"Mark" cannot be approved for borderColor: the color literals it takes are ${refusal.context.admitted.join(', ')}. Declare any other color, a system color included, as a token in tokens.colors.`,
    );
  });
});
