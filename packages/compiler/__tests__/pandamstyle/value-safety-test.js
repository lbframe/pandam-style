/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-02.2 (#47) PR B: S1, the safety predicate of author text, and S2, the
 * re-read of emitted CSS (design note §4.2).
 *
 *   - S1 refusal classes: escapes, line continuations, raw `;`/`{`/`}` in
 *     strings, tokenizer errors, CDO/CDC, comments, `!important`, url tokens,
 *     functions outside APPROVED_FUNCTIONS at every depth (mixed case,
 *     Unicode lookalikes, vendor aliases, nested references), non-finite
 *     numbers; and the texts the fixtures, workloads and corpus use pass;
 *   - every entry point refuses: token values, theme overrides, condition
 *     definitions, condition-block keys for consumers and recipes (the
 *     breakout key `':hover}body{display:none}/*'`), `propertyDomains`
 *     literals; the S1 call sites are pinned;
 *   - S1 tokenizes each author text exactly once, before any verdict (a JS
 *     number from its canonical text), at every entry point;
 *   - every compiler-owned standard, default and opaque value passes S1;
 *   - the strict CSS reader refuses malformed CSS (stray `}`, unclosed
 *     blocks, unbalanced brackets, trailing text) and keeps strings exactly;
 *   - S2: every emitted rule re-reads, alone and inside the whole stylesheet,
 *     as the prelude, properties and value tokens derived independently from
 *     its source declaration (selector or condition, approved value, token
 *     definition); before and after the CE-01.2 transform stage.
 */

const fs = require('fs');
const path = require('path');
const { tokenize } = require('@csstools/css-tokenizer');
const { loadCompiler, openProject, measure } = require('./session-helpers');

const compiler = loadCompiler();
const REPO = path.resolve(__dirname, '../../../..');
const SRC = path.join(REPO, 'packages/compiler/src');
const { unsafeValueClass, APPROVED_FUNCTIONS } = compiler;

describe('S1 refusal classes', () => {
  test.each([
    // Escapes and line continuations re-spell what the rest would refuse.
    ['value', '\\75 rl(x)', 'escape'],
    ['value', 'r\\65 d', 'escape'],
    ['value', '"\\3b"', 'escape'],
    ['value', 'red\\7d', 'escape'],
    ['value', '"a\\\nb"', 'escape'],
    // Raw boundaries, strings included (the transform stage scans them).
    ['value', 'red;}body{display:none', 'breakout'],
    ['value', '"a;b"', 'breakout'],
    ['value', "'}'", 'breakout'],
    ['condition', ':hover}body{display:none}/*', 'breakout'],
    ['condition', '@media (min-width: 1px){', 'breakout'],
    // Tokenizer errors and balance.
    ['value', '"oops', 'tokenizer-error'],
    ['value', '"line\nbreak"', 'tokenizer-error'],
    ['value', 'red/*', 'tokenizer-error'],
    ['value', '[bad', 'unbalanced'],
    ['value', 'calc(1px', 'unbalanced'],
    ['value', 'calc(1px))', 'unbalanced'],
    ['value', '(a]', 'unbalanced'],
    // Comments, CDO/CDC, !important.
    ['value', 'red/*x*/', 'comment'],
    ['condition', '&:hover /* x */', 'comment'],
    ['value', '-->', 'token-kind'],
    ['value', '<!--', 'token-kind'],
    ['value', 'red !important', 'important'],
    ['value', 'red!important', 'important'],
    // Tokens outside the closed set.
    ['value', 'a:b', 'token-kind'],
    ['value', '@media', 'token-kind'],
    ['value', 'a > b', 'token-kind'],
    ['value', 'a < b', 'token-kind'],
    ['condition', '& ? b', 'token-kind'],
    // Resources and functions outside the list, at every depth.
    ['value', 'url(x)', 'url-token'],
    ['value', 'url( x y)', 'url-token'],
    ['value', 'uRl(x)', 'url-token'],
    ['value', 'url("x")', 'function-not-approved'],
    ['value', 'VAR(--x)', 'function-not-approved'],
    ['value', 'var(--x)', 'function-not-approved'],
    ['value', 'env(safe-area-inset-top)', 'function-not-approved'],
    ['value', 'attr(data-x)', 'function-not-approved'],
    ['value', 'expression(alert(1))', 'function-not-approved'],
    ['value', 'image-set("x" 1x)', 'function-not-approved'],
    ['value', '-webkit-image-set("x" 1x)', 'function-not-approved'],
    ['value', '-webkit-gradient(linear, 0 0, 0 100%)', 'function-not-approved'],
    ['value', '-moz-element(#a)', 'function-not-approved'],
    ['value', 'calc(var(--x))', 'function-not-approved'],
    ['value', 'rgb(from var(--x) r g b)', 'function-not-approved'],
    ['value', 'color-mix(in srgb, url(x), red)', 'url-token'],
    ['value', 'min(1px, max(2px, paint(x)))', 'function-not-approved'],
    // Unicode lookalikes never fold to a listed name.
    ['value', 'ｒgb(0 0 0)', 'function-not-approved'],
    ['value', 'rɡb(0 0 0)', 'function-not-approved'],
    ['value', 'сalc(1px)', 'function-not-approved'],
    ['condition', ':іs(.a)', 'function-not-approved'],
    // A value function is not a condition function, and vice versa.
    ['condition', ':nth-child(calc(1))', 'function-not-approved'],
    ['value', 'not(a)', 'function-not-approved'],
    ['value', 'style(--mode: on)', 'function-not-approved'],
    [
      'condition',
      '@container style(--mode: var(--x))',
      'function-not-approved',
    ],
    // Numbers.
    ['value', NaN, 'non-finite'],
    ['value', Infinity, 'non-finite'],
    ['value', -Infinity, 'non-finite'],
    ['value', 1e6 + 1, 'non-finite'],
    ['value', 1e308, 'non-finite'],
  ])('%s %j: %s', (kind, text, reason) => {
    expect(unsafeValueClass(text, kind)).toMatchObject({ reason });
  });

  test.each([
    ['value', '#112233'],
    ['value', 'rgba(0, 0, 0, 0.1)'],
    ['value', 'RGBA(0, 0, 0, 0.1)'],
    ['value', '0 1px 2px rgba(0, 0, 0, 0.1)'],
    ['value', '"Inter", system-ui, sans-serif'],
    ['value', "'Fira Code', monospace"],
    ['value', 'cubic-bezier(0.4, 0, 0.2, 1)'],
    ['value', 'calc(100% - 1px)'],
    ['value', 'clamp(1rem, 2vw, 2rem)'],
    ['value', 'oklch(50% 0.1 30)'],
    ['value', 'light-dark(#fff, #000)'],
    ['value', 'color-mix(in srgb, red 50%, blue)'],
    ['value', 'repeat(3, minmax(0, 1fr))'],
    ['value', 'translateY(1px)'],
    ['value', '1px / 2px'],
    ['value', '-4px'],
    ['value', ''],
    ['value', 0.5],
    ['value', 1e6],
    ['condition', '@media (min-width: 40rem)'],
    [
      'condition',
      '@media (width >= 40rem) and (prefers-reduced-motion: reduce)',
    ],
    ['condition', '@container (min-width: 20rem)'],
    ['condition', '@supports selector(:has(a))'],
    ['condition', '@container style(--mode: on)'],
    ['condition', '&:hover'],
    ['condition', ':hover'],
    ['condition', '&:focus-visible'],
    ['condition', '[dir=rtl] &'],
    ['condition', '[data-state="open"] &'],
    ['condition', '.dark &'],
    ['condition', ':is(.a, .b) > &'],
    ['condition', '&:nth-child(2n+1)'],
    ['condition', ':where(&) ~ .x'],
  ])('%s %j is safe', (kind, text) => {
    expect(unsafeValueClass(text, kind)).toBe(null);
  });

  test('the approved functions are the note proposal, frozen', () => {
    expect(APPROVED_FUNCTIONS).toEqual({
      value: [
        'blur',
        'calc',
        'clamp',
        'color',
        'color-mix',
        'cubic-bezier',
        'grayscale',
        'hsl',
        'hsla',
        'hwb',
        'inset',
        'lab',
        'lch',
        'light-dark',
        'linear',
        'max',
        'min',
        'minmax',
        'oklab',
        'oklch',
        'repeat',
        'rgb',
        'rgba',
        'rotate',
        'scale',
        'steps',
        'translate',
        'translatex',
        'translatey',
      ],
      condition: [
        'dir',
        'has',
        'is',
        'lang',
        'not',
        'nth-child',
        'nth-last-child',
        'nth-last-of-type',
        'nth-of-type',
        'scroll-state',
        'selector',
        'style',
        'where',
      ],
    });
    for (const never of [
      'url',
      'src',
      'image',
      'image-set',
      'element',
      'cross-fade',
      'paint',
      'attr',
      'var',
      'env',
      'if',
      'expression',
    ]) {
      expect(APPROVED_FUNCTIONS.value).not.toContain(never);
      expect(APPROVED_FUNCTIONS.condition).not.toContain(never);
    }
    expect(Object.isFrozen(APPROVED_FUNCTIONS.value)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Entry points.

function refusalOf(definition) {
  try {
    compiler.buildDesignSystem(definition);
    return [];
  } catch (error) {
    if (!Array.isArray(error.diagnostics)) throw error;
    return error.diagnostics.map((d) => ({
      code: d.code,
      phase: d.phase,
      rule: d.rule,
      context: d.context,
    }));
  }
}

const BASE = {
  systemId: 'ce022-safety',
  conditions: { hover: ':hover' },
  tokens: { colors: { a: { value: 'red', visibility: 'public' } } },
};

describe('S1 at every entry point', () => {
  test('a token value', () => {
    expect(
      refusalOf({
        ...BASE,
        tokens: {
          colors: { a: { value: 'red !important', visibility: 'public' } },
        },
      }),
    ).toEqual([
      {
        code: 'PMS_FORBIDDEN_VALUE',
        phase: 'registry',
        rule: 'value-safety.important',
        context: expect.objectContaining({ entity: { token: 'colors.a' } }),
      },
    ]);
  });

  test('a theme override value', () => {
    expect(
      refusalOf({
        ...BASE,
        themes: {
          dark: { tokens: { colors: { a: { value: 'var(--evil)' } } } },
        },
      }),
    ).toEqual([
      expect.objectContaining({
        code: 'PMS_FORBIDDEN_VALUE',
        rule: 'value-safety.function-not-approved',
        context: expect.objectContaining({
          entity: { theme: 'dark' },
          token: { token: 'colors.a' },
          reason: 'function-not-approved',
        }),
      }),
    ]);
  });

  test('a condition definition', () => {
    expect(
      refusalOf({ ...BASE, conditions: { evil: '}body{color:red}x' } }),
    ).toEqual([
      expect.objectContaining({
        code: 'PMS_UNKNOWN_CONDITION',
        phase: 'registry',
        rule: 'value-safety.breakout',
        context: expect.objectContaining({ entity: { condition: 'evil' } }),
      }),
    ]);
  });

  test('a propertyDomains literal', () => {
    const [d] = refusalOf({
      ...BASE,
      propertyDomains: { display: { values: ['flex;color:red'] } },
    });
    expect(d).toMatchObject({
      code: 'PMS_INVALID_PROPERTY_DOMAIN',
      rule: 'property-domains.unsafe-text',
      context: { property: 'display', reason: 'breakout' },
    });
  });

  const ds = compiler.buildDesignSystem(BASE);
  const compile = (namespaces, role = 'consumer', designSystem = ds) => {
    try {
      const out = compiler.compileStyles({
        registry: designSystem.registry,
        varsByToken: designSystem.varsByToken,
        namespaces,
        role,
        allowPrivateTokens: role === 'system',
      });
      return { css: compiler.renderCss(out.injected), diagnostics: [] };
    } catch (error) {
      if (!Array.isArray(error.diagnostics)) throw error;
      return { css: null, diagnostics: error.diagnostics };
    }
  };

  test.each([
    [':hover}body{display:none}/*', 'breakout'],
    ['@media (min-width: 1px)}body{x:y}', 'breakout'],
    [':hover /* x */', 'comment'],
    ['[data-x="\\7d"] &', 'escape'],
    [':is(url(x))', 'url-token'],
    ['@media screen and (min-width: env(x))', 'function-not-approved'],
  ])('the condition-block key %j, for every role', (key, reason) => {
    for (const role of ['consumer', 'system']) {
      const result = compile(
        { n: { [key]: { color: compiler.token('colors.a') } } },
        role,
      );
      expect(result.css).toBe(null);
      expect(
        result.diagnostics.map((d) => [d.code, d.phase, d.rule, d.context.key]),
      ).toEqual([
        ['PMS_UNKNOWN_CONDITION', 'policy', `value-safety.${reason}`, key],
      ]);
    }
  });

  test('a raw key that passes S1 still requires a declared condition', () => {
    const result = compile({
      n: { '[dir=rtl] &': { color: compiler.token('colors.a') } },
    });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PMS_UNKNOWN_CONDITION',
        rule: 'conditions.raw-key',
      }),
    ]);
    expect(result.css).toBe(null);
  });

  const recipeWith = (key) => ({
    base: { [key]: { opacity: 0.5 } },
    variants: { tone: { loud: { [key]: { opacity: 1 } } } },
  });

  const queries = (range) => [`@media ${range}`, `@container card ${range}`];
  test.each([
    ...[
      '(width < 48rem)',
      '(48rem < width)',
      '(width <= 48rem)',
      '(48rem<=width)',
      '(30rem <= width < 60rem)',
      '(30rem < width <= 60rem)',
      '(30rem < width < 60rem)',
      '(30rem <= width <= 60rem)',
      '(width>48rem)',
      '(48rem >= width)',
      '(width = 48rem)',
      '(width<48rem)',
      '(width<+.5px)',
      '(1 / 1 < aspect-ratio <= 16 / 9)',
      'not ((height < 48rem) or (width >= 60rem))',
    ].flatMap(queries),
    '@media screen and (width < 48rem), (height <= 20rem)',
    '@container (width < 48rem)',
  ])('a CSS range condition compiles at every entry: %s', (key) => {
    const designSystem = compiler.buildDesignSystem({
      ...BASE,
      conditions: { plain: key, wrapped: { atRule: key } },
      recipes: { box: recipeWith('_plain') },
    });
    expect(designSystem.registry.conditions.plain.definition).toBe(key);
    expect(designSystem.registry.conditions.wrapped.definition).toBe(key);
    expect(compiler.renderCss(designSystem.injected)).toContain(key);
    for (const role of ['consumer', 'system']) {
      const raw = compile(
        { n: { [key]: { opacity: 0.5 } } },
        role,
        designSystem,
      );
      expect(raw.css).toBe(null);
      expect(raw.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PMS_UNKNOWN_CONDITION',
          rule: 'conditions.raw-key',
        }),
      ]);
      for (const styles of [
        { _plain: { opacity: 0.5 } },
        { opacity: { plain: 0.5 } },
        { opacity: { wrapped: 0.5 } },
      ]) {
        const result = compile({ n: styles }, role, designSystem);
        expect(result.diagnostics).toEqual([]);
        expect(result.css).toContain(key);
      }
    }
  });

  test.each([
    ['@media (width </style>)', 'token-kind'],
    ['@media (width <script>)', 'token-kind'],
    ['@media (48rem<width)', 'token-kind'],
    ['@media (width <!DOCTYPE html>)', 'token-kind'],
    ['@media (width <!--x-->)', 'token-kind'],
    ['@media (width < / 48rem)', 'token-kind'],
    ['@media (width < = 48rem)', 'token-kind'],
    ['@media (30rem < width > 60rem)', 'token-kind'],
    ['@media (width < 48rem) <script>', 'token-kind'],
    ['@media (width < 48rem)}body{x:y}', 'breakout'],
    ['@container (width < var(--x))', 'token-kind'],
    ['@supports (width < 48rem)', 'token-kind'],
    ['@container style((width < 48rem))', 'token-kind'],
    [':is(.a < .b)', 'token-kind'],
  ])(
    'an unsafe angle bracket stays refused at every entry: %s',
    (key, reason) => {
      expect(unsafeValueClass(key, 'condition')).toMatchObject({ reason });
      const rule = `value-safety.${reason}`;
      for (const condition of [key, { atRule: key }]) {
        expect(
          refusalOf({ ...BASE, conditions: { example: condition } }),
        ).toEqual([
          expect.objectContaining({ code: 'PMS_UNKNOWN_CONDITION', rule }),
        ]);
      }
      for (const role of ['consumer', 'system']) {
        const { css, diagnostics } = compile(
          { n: { [key]: { opacity: 0.5 } } },
          role,
        );
        expect(css).toBe(null);
        expect(diagnostics).toEqual([
          expect.objectContaining({ code: 'PMS_UNKNOWN_CONDITION', rule }),
        ]);
      }
      const { base, variants } = recipeWith(key);
      for (const box of [{ base }, { variants }]) {
        expect(refusalOf({ ...BASE, recipes: { box } })).toEqual([
          expect.objectContaining({
            code: 'PMS_UNKNOWN_CONDITION',
            rule: `definition.recipes.css.${rule}`,
          }),
        ]);
      }
    },
  );

  test.each([
    ['letterSpacing', 'letterSpacings', '0.00938em', '0.0094em'],
    ['lineHeight', 'lineHeights', 1.33333, 1.3333],
  ])(
    'the migration guide precision replacement for %s compiles',
    (property, category, before, after) => {
      const designSystem = compiler.buildDesignSystem({
        ...BASE,
        tokens: {
          ...BASE.tokens,
          [category]: {
            before: { value: before, visibility: 'public' },
            after: { value: after, visibility: 'public' },
          },
        },
      });
      const use = (name) =>
        compile(
          { n: { [property]: compiler.token(`${category}.${name}`) } },
          'consumer',
          designSystem,
        );
      expect(use('before').diagnostics).toEqual([
        expect.objectContaining({
          code: 'PMS_FORBIDDEN_VALUE',
          rule: 'category-strict',
          context: expect.objectContaining({ cause: 'precision' }),
        }),
      ]);
      expect(use('after').diagnostics).toEqual([]);
      expect(use('after').css).toContain(
        designSystem.varsByToken[`${category}.after`],
      );
    },
  );

  test.each([
    '@supports (color: oklch(50% 0.1 30))',
    '@media (min-width: calc(40rem + 2rem))',
    '&::part(label)',
  ])('the migration guide condition %s is refused', (key) => {
    expect(refusalOf({ ...BASE, conditions: { example: key } })).toEqual([
      expect.objectContaining({
        code: 'PMS_UNKNOWN_CONDITION',
        rule: 'value-safety.function-not-approved',
      }),
    ]);
  });

  test('the migration guide color token and fixed threshold compile', () => {
    const designSystem = compiler.buildDesignSystem({
      ...BASE,
      tokens: {
        colors: { a: { value: 'oklch(50% 0.1 30)', visibility: 'public' } },
      },
      conditions: { wide: '@media (min-width: 42rem)' },
    });
    const result = compile(
      { n: { color: { wide: compiler.token('colors.a') } } },
      'consumer',
      designSystem,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.css).toContain('@media (min-width: 42rem)');
  });

  test.each([
    ['base', { base: { ':hover}x{': { color: { $t: 1 } } } }],
    [
      'a variant',
      { variants: { tone: { loud: { ':hover}x{': { opacity: 1 } } } } },
    ],
  ])('a recipe %s refuses its design system', (_, recipe) => {
    const recipes = {
      box: JSON.parse(JSON.stringify(recipe).replace('{"$t":1}', '"red"')),
    };
    const diagnostics = refusalOf({ ...BASE, recipes });
    expect(
      diagnostics.some(
        (d) =>
          d.code === 'PMS_UNKNOWN_CONDITION' &&
          d.rule === 'definition.recipes.css.value-safety.breakout',
      ),
    ).toBe(true);
  });
});

// CE-02.2 §4.3: custom properties are compiler-owned; an unrecognized vendor
// key is a vendor extension, with the standard property when one exists.
describe('custom-property and vendor keys', () => {
  const ds = compiler.buildDesignSystem(BASE);
  const ruleOf = (property, value = 'x') => {
    try {
      compiler.compileStyles({
        registry: ds.registry,
        varsByToken: ds.varsByToken,
        namespaces: { n: { [property]: value } },
        role: 'consumer',
      });
      return null;
    } catch (error) {
      const [d] = error.diagnostics;
      return [d.code, d.rule, d.context.replacement ?? null];
    }
  };
  test.each([
    [
      '--x',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.custom-property',
        null,
      ],
    ],
    [
      '--',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.custom-property',
        null,
      ],
    ],
    [
      '--pms-color',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.custom-property',
        null,
      ],
    ],
    [
      'WebkitWidth',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.vendor-extension',
        'width',
      ],
    ],
    [
      'MozWidth',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.vendor-extension',
        'width',
      ],
    ],
    [
      'msOpacity',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.vendor-extension',
        'opacity',
      ],
    ],
    [
      '-webkit-width',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.vendor-extension',
        'width',
      ],
    ],
    [
      'msFlexGrow',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.vendor-extension',
        'flex-grow',
      ],
    ],
    [
      'WebkitFooBar',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.vendor-extension',
        null,
      ],
    ],
    // A recognized vendor variant keeps its CE-02.1 disposition rule.
    [
      'WebkitFlexGrow',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.deprecated',
        'flex-grow',
      ],
    ],
    [
      'OTransition',
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.deprecated',
        'transition',
      ],
    ],
    // Not vendor prefixes.
    [
      'Width',
      ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.unrecognized', null],
    ],
    [
      'msx',
      ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.unrecognized', null],
    ],
    [
      'Order',
      ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.unrecognized', null],
    ],
  ])('%s', (property, expected) => {
    expect(ruleOf(property)).toEqual(expected);
  });

  test('every context refuses a custom property', () => {
    for (const namespaces of [
      { n: { '--x': 'red' } },
      { n: { _hover: { '--x': 'red' } } },
      { n: { _hover: { '--x': 'red' } } },
    ]) {
      let error;
      try {
        compiler.compileStyles({
          registry: ds.registry,
          varsByToken: ds.varsByToken,
          namespaces,
          role: 'system',
          allowPrivateTokens: true,
        });
      } catch (e) {
        error = e;
      }
      expect(error.diagnostics.map((d) => d.rule)).toEqual([
        'supported-properties.custom-property',
      ]);
    }
  });
});

describe('the S1 call sites', () => {
  const callers = () => {
    const out = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.name.endsWith('.js')) {
          const text = fs.readFileSync(file, 'utf8');
          const count = (
            text.match(
              /(?:unsafeValueClass|inspectAuthorText|authorTextInspector)\(/g,
            ) ?? []
          ).length;
          if (count > 0) out.push([path.relative(SRC, file), count]);
        }
      }
    };
    walk(SRC);
    return out.sort();
  };

  test('are exactly the enumerated entry points', () => {
    expect(callers()).toEqual([
      // Definition and raw-key checks share the condition parser.
      ['design-system/policy/conditions.js', 1],
      // propertyDomains literals; a refused consumer literal's reason.
      ['design-system/policy/domains.js', 2],
      // The three definitions, their documentation comment, the call of
      // inspectAuthorText by unsafeValueClass and its two calls by the
      // memoising inspector.
      ['design-system/policy/value-safety.js', 7],
      // The registry's inspector (token, theme and condition texts, kept
      // across a session's rebuilds).
      ['design-system/registry/index.js', 1],
      // Condition-block keys of style objects (consumers, recipes).
    ]);
  });

  test('global rules have no authoring entry', () => {
    const registry = fs.readFileSync(
      path.join(SRC, 'design-system/registry/index.js'),
      'utf8',
    );
    const destructured =
      /const \{\n( {4}systemId,[\s\S]*?)\n {2}\} = definition;/.exec(
        registry,
      )[1];
    expect(
      destructured
        .split(',')
        .map((s) => s.trim().split(/\s|=/)[0])
        .filter(Boolean),
    ).toEqual([
      'systemId',
      'tokens',
      'themes',
      'conditions',
      // CE-07.2: a list of names, with no CSS text of its own.
      'markers',
      'recipes',
    ]);
  });
});

// Codex round 1: S1 tokenizes the complete text before any verdict, a JS
// number from its canonical text; no entry point skips or repeats it.
describe('S1 tokenizes every author text exactly once', () => {
  const cssTokenizer = require('@csstools/css-tokenizer');
  /** The texts tokenized while `fn` runs, and its result or error. */
  const tokenizations = (fn) => {
    const spy = jest.spyOn(cssTokenizer, 'tokenize');
    try {
      let result;
      try {
        result = fn();
      } catch (error) {
        result = error;
      }
      return { texts: spy.mock.calls.map(([input]) => input.css), result };
    } finally {
      spy.mockRestore();
    }
  };
  const countIn = (texts, text) => texts.filter((t) => t === text).length;

  test.each([
    ['value', 'red'],
    ['value', 'calc(1px + 2px)'],
    ['value', 0.5],
    ['value', 12],
    ['value', NaN],
    ['value', 1e7],
    ['value', 'a\\62 c'],
    ['value', 'red;}body{x:y'],
    ['value', 'var(--x)'],
    ['value', 'red !important'],
    ['condition', ':hover'],
    ['condition', ':hover}body{display:none}/*'],
  ])(
    'unsafeValueClass(%s, %p): one tokenization of its text',
    (kind, input) => {
      const { texts } = tokenizations(() => unsafeValueClass(input, kind));
      expect(texts).toEqual([String(input)]);
    },
  );

  test('a design system: every token, theme and condition text once', () => {
    const definition = {
      systemId: 'ce022-once',
      conditions: {
        hover: ':hover:not(.s1-once)',
        wide: '@media (width>=31rem)',
      },
      tokens: {
        colors: {
          a: { value: 'rgb(1 2 3 / 0.25)', visibility: 'public' },
          b: { value: 'oklch(0.7 0.1 31)', visibility: 'public' },
        },
        spacing: { a: { value: 'calc(1rem + 3px)', visibility: 'public' } },
      },
      themes: {
        dark: { tokens: { colors: { a: { value: 'rgb(3 2 1 / 0.75)' } } } },
      },
    };
    const { texts, result } = tokenizations(() =>
      compiler.buildDesignSystem(definition),
    );
    expect(result).not.toBeInstanceOf(Error);
    for (const text of [
      ':hover:not(.s1-once)',
      '@media (width>=31rem)',
      'rgb(1 2 3 / 0.25)',
      'oklch(0.7 0.1 31)',
      'calc(1rem + 3px)',
      'rgb(3 2 1 / 0.75)',
    ]) {
      expect([text, countIn(texts, text)]).toEqual([text, 1]);
    }
  });

  test('a refused token value: tokenized once, then refused', () => {
    const { texts, result } = tokenizations(() =>
      compiler.buildDesignSystem({
        ...BASE,
        tokens: {
          colors: { a: { value: 'rgb(9 9 9);x', visibility: 'public' } },
        },
      }),
    );
    expect(result.diagnostics.map((d) => d.rule)).toEqual([
      'value-safety.breakout',
    ]);
    expect(countIn(texts, 'rgb(9 9 9);x')).toBe(1);
  });

  test('propertyDomains literals, string and number', () => {
    const { texts, result } = tokenizations(() =>
      compiler.buildDesignSystem({
        ...BASE,
        propertyDomains: {
          display: {
            values: ['flex', 'inline-flex', 'grid', 'inline-grid'],
          },
          opacity: { values: [0.35, 0.65] },
        },
      }),
    );
    expect(result).not.toBeInstanceOf(Error);
    for (const text of ['inline-grid', '0.35', '0.65']) {
      expect([text, countIn(texts, text)]).toEqual([text, 1]);
    }
  });

  // CE-02.2 performance: a session rebuilds its design system on every
  // definition edit; the texts an edit did not change are not tokenized
  // again, and a changed text never reuses a stale verdict or fact.
  const withSpacing = (definition, name, value) => ({
    ...definition,
    tokens: {
      ...definition.tokens,
      spacing: {
        ...definition.tokens.spacing,
        [name]: { ...definition.tokens.spacing[name], value },
      },
    },
  });

  test('rebuilds tokenize only the texts an edit changed', () => {
    const before = {
      systemId: 'ce022-rebuild',
      conditions: { hover: ':hover:not(.s1-rebuild)' },
      tokens: {
        colors: { a: { value: 'rgb(4 5 6 / 0.5)', visibility: 'public' } },
        spacing: {
          a: { value: 'calc(1rem + 5px)', visibility: 'public' },
          b: { value: '7px', visibility: 'public' },
        },
      },
      themes: { dark: { tokens: { colors: { a: { value: 'rgb(6 5 4)' } } } } },
    };
    const after = withSpacing(before, 'b', '9px');
    const texts = [
      ':hover:not(.s1-rebuild)',
      'rgb(4 5 6 / 0.5)',
      'calc(1rem + 5px)',
      'rgb(6 5 4)',
    ];
    const holder = {};
    const build = (definition) =>
      tokenizations(() =>
        compiler.buildDesignSystem(definition, {}, { authorTexts: holder }),
      );
    const first = build(before);
    expect(first.result).not.toBeInstanceOf(Error);
    for (const text of [...texts, '7px']) {
      expect([text, countIn(first.texts, text)]).toEqual([text, 1]);
    }
    const second = build(after);
    expect(second.result).not.toBeInstanceOf(Error);
    for (const text of texts) {
      expect([text, countIn(second.texts, text)]).toEqual([text, 0]);
    }
    expect(countIn(second.texts, '9px')).toBe(1);
    // The memo keeps one build's texts: `7px` left it and is read again.
    const third = build(before);
    expect(countIn(third.texts, '7px')).toBe(1);
    expect(countIn(third.texts, '9px')).toBe(0);
    // Without a holder, every build reads its texts.
    const alone = tokenizations(() => compiler.buildDesignSystem(before));
    for (const text of [...texts, '7px']) {
      expect([text, countIn(alone.texts, text)]).toEqual([text, 1]);
    }
  });

  test('a rebuild keeps the facts of an unchanged token, never of a changed one', () => {
    const before = {
      systemId: 'ce022-facts-rebuild',
      tokens: {
        spacing: {
          a: { value: '4px', visibility: 'public' },
          b: { value: '6px', visibility: 'public' },
        },
      },
    };
    const holder = {};
    const build = (definition) =>
      compiler.buildDesignSystem(definition, {}, { authorTexts: holder });
    const first = build(before);
    const a = compiler.numericFactsOf(first.registry, 'spacing.a');
    const b = compiler.numericFactsOf(first.registry, 'spacing.b');
    const second = build(withSpacing(before, 'b', '-6px'));
    const unchanged = measure(() =>
      compiler.numericFactsOf(second.registry, 'spacing.a'),
    );
    const changed = measure(() =>
      compiler.numericFactsOf(second.registry, 'spacing.b'),
    );
    expect(unchanged.value).toBe(a);
    expect(unchanged.counters.numeric_fact_entry_freezes ?? 0).toBe(0);
    expect(changed.counters.numeric_fact_entry_freezes).toBe(1);
    expect(changed.value).not.toBe(b);
    expect(changed.value.every(Object.isFrozen)).toBe(true);
    expect(changed.value).toEqual([
      { theme: null, facts: [{ value: -6, unit: 'px' }] },
    ]);
    expect(compiler.numericFactsOf(first.registry, 'spacing.b')).toEqual([
      { theme: null, facts: [{ value: 6, unit: 'px' }] },
    ]);
    // The use-site verdict follows the new value, never a kept one.
    const paddingOf = (ds) => {
      try {
        compiler.compileStyles({
          registry: ds.registry,
          varsByToken: ds.varsByToken,
          namespaces: { n: { paddingTop: compiler.token('spacing.b') } },
          role: 'consumer',
        });
        return [];
      } catch (error) {
        return error.diagnostics.map((d) => d.context?.reason);
      }
    };
    const third = build(before);
    expect(paddingOf(first)).toEqual([]);
    expect(paddingOf(second)).toEqual(['token-value-out-of-domain']);
    expect(paddingOf(third)).toEqual([]);
    expect(paddingOf(build(withSpacing(before, 'b', '-6px')))).toEqual([
      'token-value-out-of-domain',
    ]);
  });

  test('the memo keeps kinds, numbers and texts apart', () => {
    const inspect = compiler.authorTextInspector({});
    expect(inspect(1e7, 'value').unsafe).toMatchObject({
      reason: 'non-finite',
    });
    expect(inspect('10000000', 'value').unsafe).toBe(null);
    expect(inspect(0.5, 'value').unsafe).toBe(null);
    expect(inspect('0.5', 'value')).toBe(inspect(0.5, 'value'));
    expect(inspect(':hover', 'condition').unsafe).toBe(null);
    expect(inspect(':hover', 'value').unsafe).toMatchObject({
      reason: 'token-kind',
    });
    expect(inspect(':hover', 'condition').unsafe).toBe(null);
  });

  test('a Project Service token edit tokenizes only the edited text', () => {
    const h = openProject('valid');
    const original = h.reloadDefinition();
    const apply = (definition) =>
      tokenizations(() =>
        h.session.applyChanges({ definition, mutation: undefined }),
      ).texts;
    const first = apply(original);
    expect(countIn(first, '16px')).toBe(1);
    const edited = apply(withSpacing(original, 'xl', '40px'));
    expect(countIn(edited, '40px')).toBe(1);
    expect(countIn(edited, '16px')).toBe(0);
    expect(countIn(edited, '32px')).toBe(0);
  });

  test('a raw condition-block key: once per design system', () => {
    const ds = compiler.buildDesignSystem(BASE);
    const key = '[data-once="1"] &';
    const { texts, result } = tokenizations(() =>
      compiler.compileStyles({
        registry: ds.registry,
        varsByToken: ds.varsByToken,
        namespaces: {
          a: { [key]: { color: compiler.token('colors.a') } },
          b: { [key]: { display: 'flex' } },
        },
        role: 'consumer',
      }),
    );
    expect(result).toBeInstanceOf(Error);
    expect(countIn(texts, key)).toBe(1);
  });
});

describe('compiler-owned values', () => {
  test('every standard, default and opaque value passes S1', () => {
    const failures = [];
    for (const key of compiler.descriptorKeys()) {
      const d = compiler.descriptorOf(key);
      if (d.standard == null) continue;
      for (const v of [
        ...d.standard.values,
        ...d.default.values,
        ...d.opaqueValues,
      ]) {
        const unsafe = unsafeValueClass(v, 'value');
        if (unsafe != null) failures.push([key, v, unsafe.reason]);
      }
    }
    expect(failures).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// S2: re-read emitted CSS against independently derived expectations.

const {
  readCss,
  valueForm,
} = require('../../../../tests/support/css-reread.cjs');

/** The comparable value tokens of a text written by the test. */
const formOf = (text) =>
  valueForm(
    tokenize({ css: String(text) }).filter((t) => t[0] !== 'EOF-token'),
  );

/**
 * Every disagreement between emitted rules (`{ key: rule text }`) and the
 * expected rules (`{ key: [{ prelude, declarations }] }`): each rule read
 * alone must be exactly its expectation (prelude path, property list, value
 * tokens), every expected rule must be emitted, and the whole sheet must read
 * as the rules read alone. Empty when S2 holds.
 */
function s2Mismatches(texts, expected) {
  const mismatches = [];
  const alone = [];
  for (const [key, text] of Object.entries(texts)) {
    let rules;
    try {
      rules = readCss(text);
    } catch (error) {
      mismatches.push({ key, error: error.message });
      continue;
    }
    alone.push(...rules);
    if (!Object.hasOwn(expected, key)) {
      mismatches.push({ key, error: 'an unexpected rule' });
    } else if (JSON.stringify(rules) !== JSON.stringify(expected[key])) {
      mismatches.push({ key, got: rules, want: expected[key] });
    }
  }
  for (const key of Object.keys(expected)) {
    if (!Object.hasOwn(texts, key)) mismatches.push({ key, error: 'missing' });
  }
  try {
    const together = readCss(Object.values(texts).join('\n'));
    if (JSON.stringify(together) !== JSON.stringify(alone)) {
      mismatches.push({ error: 'the whole sheet reads differently' });
    }
  } catch (error) {
    mismatches.push({ error: `whole sheet: ${error.message}` });
  }
  return mismatches;
}

describe('the strict CSS reader', () => {
  test.each([
    ['a stray }', '.a{color:red}}.b{color:blue}', /stray \}/],
    ['an unclosed {', '.a{color:red', /unbalanced/],
    ['an unclosed at-rule', '@media (x){.a{color:red}', /unbalanced/],
    ['trailing garbage', '.a{color:red} junk', /trailing text/],
    ['a bracket closed twice', '.a{color:red)}', /unbalanced bracket/],
    ['mismatched brackets', '.a{color:rgb(1 2 3]}', /unbalanced bracket/],
    // Brackets in a prelude match as in declarations (Codex round 2).
    [
      'a stray ) in a prelude',
      '.a){color:red}',
      /unbalanced bracket in a prelude/,
    ],
    [
      'an unclosed [ before {',
      '.a[foo="x"{color:red}',
      /unclosed bracket in a prelude/,
    ],
    [
      'a ( closed by ] in an at-rule prelude',
      '@media (width > 1px]{.a{color:red}}',
      /unbalanced bracket in a prelude/,
    ],
    ['an unclosed ( at the end', '.a(', /unclosed bracket in a prelude/],
    [
      'an unclosed [ in an at-rule prelude',
      '@media [x{.a{color:red}}',
      /unclosed bracket in a prelude/,
    ],
    ['} inside a bracket', '.a{color:(red}}', /inside a bracket/],
    ['a tokenizer error', '.a{content:"x}', /tokenizer error/],
  ])('refuses %s', (_, css, message) => {
    expect(() => readCss(css)).toThrow(message);
  });

  test('keeps whitespace inside a quoted string exactly', () => {
    const [two] = readCss('[x="a  b"] .c{color:red}');
    const [one] = readCss('[x="a b"] .c{color:red}');
    expect(two.prelude).toEqual(['[x="a  b"] .c']);
    expect(one.prelude).not.toEqual(two.prelude);
    // Whitespace between tokens is one space.
    expect(readCss('.a   .b{color:red}')[0].prelude).toEqual(['.a .b']);
  });
});

const S2_TOKENS = {
  colors: { a: { value: 'rgba(0, 0, 0, 0.1)', visibility: 'public' } },
  fontFamilies: {
    a: { value: '"Inter", "Fira Code", sans-serif', visibility: 'public' },
  },
  shadows: {
    a: { value: '0 1px 2px rgba(0, 0, 0, 0.1)', visibility: 'public' },
  },
  easings: {
    a: { value: 'cubic-bezier(0.4, 0, 0.2, 1)', visibility: 'public' },
  },
  spacing: { a: { value: 'calc(1rem + 2px)', visibility: 'public' } },
  sizes: {
    a: {
      value: 'clamp(12rem, min(80dvw, 100cqi), calc(420px + 1em))',
      visibility: 'public',
    },
  },
  zIndices: { a: { value: -12, visibility: 'public' } },
  opacities: { a: { value: '60%', visibility: 'public' } },
  borderWidths: { a: { value: '2px', visibility: 'public' } },
  ratios: { a: { value: '16 / 9', visibility: 'public' } },
  transforms: {
    a: { value: 'translateX(1px) scale(0.9)', visibility: 'public' },
  },
  filters: { a: { value: 'blur(1px) grayscale(0.2)', visibility: 'public' } },
};
const S2_DARK = { colors: { a: { value: 'light-dark(#fff, #000)' } } };
const WIDE = '@media (min-width: 40rem)';
// The remaining legacy block-end spellings emit physical sides. CE-02.3
// corrected the three starts, which now emit their canonical logical names.
const BLOCK_AXIS = {
  'padding-block-end': 'padding-bottom',
  'margin-block-end': 'margin-bottom',
  'inset-block-end': 'bottom',
};
const DIRECTION_SELECTOR = '[dir=rtl]';

describe('S2: every emitted rule re-reads as its source declares', () => {
  const ds = compiler.buildDesignSystem({
    systemId: 'ce022-s2',
    conditions: { hover: ':hover', wide: WIDE, direction: DIRECTION_SELECTOR },
    tokens: S2_TOKENS,
    themes: { dark: { tokens: S2_DARK } },
  });
  const rows = Object.values(ds.snapshot.properties.descriptors).filter(
    (row) => row.domain != null,
  );

  // One namespace per (row, value, context): its single class is the rule
  // whose prelude, property and value tokens follow from that source alone.
  const CONTEXTS = {
    base: (key, value) => ({ [key]: value }),
    hover: (key, value) => ({ [key]: { hover: value } }),
    wide: (key, value) => ({ [key]: { wide: value } }),
    direction: (key, value) => ({ _direction: { [key]: value } }),
  };
  const preludeOf = (context, cls) =>
    ({
      base: [`.${cls}`],
      hover: [`.${cls}:hover`],
      // An at-rule condition doubles the class (its specificity step).
      wide: [WIDE, `.${cls}.${cls}`],
      direction: [`.${cls}${DIRECTION_SELECTOR}`],
    })[context];

  const namespaces = {};
  const sources = {};
  for (const row of rows) {
    const literals = row.domain.values.map((value) => [value, formOf(value)]);
    const tokens = row.domain.tokens
      .filter((category) => Object.hasOwn(S2_TOKENS, category))
      .map((category) => [
        compiler.token(`${category}.a`),
        formOf(ds.varsByToken[`${category}.a`]),
      ]);
    [...literals, ...tokens].forEach(([value, form], i) => {
      for (const [context, build] of Object.entries(CONTEXTS)) {
        const ns = `${row.key}_${i}_${context}`;
        namespaces[ns] = build(row.key, value);
        sources[ns] = { row, value, form, context };
      }
    });
  }
  const out = compiler.compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces,
    role: 'system',
    allowPrivateTokens: true,
  });

  function expectations(transform) {
    const expected = {};
    for (const [ns, { row, value, form, context }] of Object.entries(sources)) {
      const classes = Object.entries(out.compiled[ns]).filter(
        ([k]) => k !== '$$css',
      );
      expect({ ns, classes: classes.length }).toEqual({ ns, classes: 1 });
      const cls = classes[0][1];
      // The CE-02.2 transform table, the committed data the stage applies:
      // an aliased property gains its prefixed declaration first.
      const entry = transform
        ? compiler.targets.transformOfProperty(row.css)
        : null;
      const aliased =
        entry != null &&
        typeof value === 'string' &&
        entry.values.includes(value);
      const property = BLOCK_AXIS[row.css] ?? row.css;
      expected[cls] = [
        {
          prelude: preludeOf(context, cls),
          declarations: aliased
            ? [
                [entry.variant, form],
                [property, form],
              ]
            : [[property, form]],
        },
      ];
    }
    return expected;
  }
  const textsOf = (transform) =>
    Object.fromEntries(
      Object.entries(out.injected).map(([cls, rule]) => [
        cls,
        transform ? compiler.targets.applyTransforms(rule.ltr) : rule.ltr,
      ]),
    );

  test.each([
    ['before the transform stage', false],
    ['after the transform stage', true],
  ])('%s', (_, transform) => {
    const expected = expectations(transform);
    expect(Object.keys(expected).length).toBeGreaterThan(rows.length * 4);
    expect(s2Mismatches(textsOf(transform), expected)).toEqual([]);
  });

  test('the transform stage is exercised: an aliased declaration is expected', () => {
    const expected = expectations(true);
    expect(
      Object.values(expected).some(([rule]) => rule.declarations.length === 2),
    ).toBe(true);
  });

  // Codex round 1: a mutated selector must fail S2.
  test.each([
    ['before', false],
    ['after', true],
  ])(
    'a :hover rule emitted as :focus fails S2 (%s the transform)',
    (_, transform) => {
      const texts = textsOf(transform);
      const mutated = Object.fromEntries(
        Object.entries(texts).map(([k, text]) => [
          k,
          text.replaceAll(':hover', ':focus'),
        ]),
      );
      const hoverRules = Object.values(texts).filter((t) =>
        t.includes(':hover'),
      ).length;
      expect(hoverRules).toBeGreaterThan(100);
      const mismatches = s2Mismatches(mutated, expectations(transform));
      expect(mismatches.length).toBe(hoverRules);
    },
  );

  // The token and theme rules: the variable of each token, with the value
  // its definition declares, under the base and theme class.
  const varOf = (tokenId) =>
    /^var\((--[^)]+)\)$/.exec(ds.varsByToken[tokenId])[1];
  const themeClass = (name) =>
    Object.entries(ds.themes[name])
      .filter(([k]) => k !== '$$css')[0][1]
      .split(' ')[0];
  const flatten = (tree) =>
    Object.entries(tree).flatMap(([category, entries]) =>
      Object.entries(entries).map(([name, entry]) => [
        `${category}.${name}`,
        entry.value,
      ]),
    );
  const themeExpected = () => {
    const base = themeClass('base');
    const dark = themeClass('dark');
    return {
      [base]: [
        {
          prelude: [`:root, .${base}`],
          declarations: flatten(S2_TOKENS).map(([id, value]) => [
            varOf(id),
            formOf(value),
          ]),
        },
      ],
      [dark]: [
        {
          prelude: [`.${dark}, .${dark}:root`],
          declarations: flatten(S2_DARK).map(([id, value]) => [
            varOf(id),
            formOf(value),
          ]),
        },
      ],
    };
  };
  const themeTexts = (transform) =>
    Object.fromEntries(
      Object.entries(ds.injected).map(([cls, rule]) => [
        cls,
        transform ? compiler.targets.applyTransforms(rule.ltr) : rule.ltr,
      ]),
    );

  test.each([
    ['before', false],
    ['after', true],
  ])('the token and theme rules (%s the transform)', (_, transform) => {
    expect(s2Mismatches(themeTexts(transform), themeExpected())).toEqual([]);
  });

  // Codex round 1: a token value emitted differently must fail S2.
  test('a token emitted as `blue` instead of its rgba() value fails S2', () => {
    const texts = themeTexts(true);
    const mutated = Object.fromEntries(
      Object.entries(texts).map(([k, text]) => [
        k,
        text.replace('rgba(0, 0, 0, 0.1);', 'blue;'),
      ]),
    );
    expect(mutated).not.toEqual(texts);
    expect(s2Mismatches(mutated, themeExpected()).length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Through the Project Service: source-located, with the raw-key fixture.

describe('the breakout key through the Project Service', () => {
  test('unsafe and unauthorized raw condition keys are refused at their lines', () => {
    const h = openProject('valid');
    const calls = [
      "create({ n: { ':hover}body{display:none}/*': { color: token('colors.text.primary') } } })",
      "create({ n: { '[dir=rtl] &': { paddingLeft: token('spacing.md') } } })",
    ];
    fs.writeFileSync(
      h.src('src/ce022b.js'),
      [
        "import { create, token } from '../generated/design.pandamstyle';",
        ...calls.map((c, i) => `export const s${i} = ${c};`),
        '',
      ].join('\n'),
    );
    h.session.applyChanges({
      definition: h.reloadDefinition(),
      mutation: undefined,
    });
    const validation = h.session.validate();
    const file = h.src('src/ce022b.js');
    const byLine = calls.map((_, i) =>
      validation.diagnostics
        .filter((d) => d.location?.file === file && d.location.line === i + 2)
        .map((d) => [d.code, d.rule]),
    );
    expect(byLine).toEqual([
      [['PMS_UNKNOWN_CONDITION', 'value-safety.breakout']],
      [['PMS_UNKNOWN_CONDITION', 'conditions.raw-key']],
    ]);
  });
});
