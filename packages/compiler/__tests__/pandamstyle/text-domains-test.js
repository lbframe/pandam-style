/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.1 (#57): the opt-in text rows, the ellipsis and clamp bundles, and
 * their refusals. `text-layout-test.js` compares what they lay out, and
 * `text-differential-test.js` that nothing else changed.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadCompiler, openProject } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token, targets } = compiler;

const ROWS = [
  'verticalAlign',
  'whiteSpaceCollapse',
  'textWrapMode',
  'textWrap',
  'textWrapStyle',
  'wordBreak',
  'overflowWrap',
  'hyphens',
  'textOverflow',
  'textIndent',
  'lineClamp',
];
const APPROVED = {
  verticalAlign: { values: ['baseline', 'middle', 'top', '-2px', '25%'] },
  whiteSpaceCollapse: {
    values: [
      'collapse',
      'preserve',
      'preserve-breaks',
      'preserve-spaces',
      'break-spaces',
    ],
  },
  textWrapMode: { values: ['wrap', 'nowrap'] },
  textWrap: { values: ['wrap', 'nowrap', 'balance', 'stable', 'pretty'] },
  textWrapStyle: { values: ['auto', 'balance', 'stable', 'pretty'] },
  wordBreak: {
    values: ['normal', 'break-all', 'keep-all', 'break-word', 'auto-phrase'],
  },
  overflowWrap: { values: ['normal', 'break-word', 'anywhere'] },
  hyphens: { values: ['none', 'manual', 'auto'] },
  textOverflow: { values: ['clip', 'ellipsis'] },
  textIndent: { values: ['0', '2em', '-1em', '10%'], tokens: ['spacing'] },
  lineClamp: { values: [1, 2, 3, 'none'] },
};

const open = (value) => ({ value, visibility: 'public' });
const BASE = {
  systemId: 'ce061',
  tokens: {
    spacing: { a: open('4px'), n: open('-8px') },
    colors: { c: open('#123456') },
  },
  themes: { wide: { tokens: { spacing: { a: { value: '12px' } } } } },
  conditions: {
    wide: '@media (min-width: 700px)',
    list: ':hover, :focus-visible',
    not: ':not(:disabled)',
    before: '::before',
    supports: '@supports (display: grid)',
  },
};
const definition = {
  ...BASE,
  propertyDomains: {
    ...APPROVED,
    display: { values: ['block', 'none', 'flex', 'inline-flex', 'grid'] },
    overflow: { values: ['hidden', 'visible'] },
    whiteSpace: { values: ['nowrap', 'normal', 'pre', 'pre-wrap', 'pre-line'] },
  },
};
const system = compiler.buildDesignSystem(definition);
const unapproved = compiler.buildDesignSystem(BASE);

function compile(namespaces, options, design = system) {
  return compiler.compileStyles({
    registry: design.registry,
    varsByToken: design.varsByToken,
    namespaces,
    options,
  });
}

/** The rules of one style: `[priority, css without its class selector]`. */
const rules = (style, options) =>
  Object.values(compile({ n: style }, options).injected).map((rule) => [
    rule.priority,
    rule.ltr.replace(/\.x[a-z0-9]+/g, '&'),
  ]);

function refusals(run) {
  try {
    run();
  } catch (error) {
    if (Array.isArray(error.diagnostics)) return error.diagnostics;
    throw error;
  }
  throw new Error('Expected the compiler to refuse this input.');
}
const facts = (diagnostics) =>
  diagnostics.map(({ code, rule, context }) => ({
    code,
    rule,
    property: context.property,
    ...(context.reason === undefined ? {} : { reason: context.reason }),
  }));

const ref = (compiled) =>
  JSON.parse(JSON.stringify(toStyleRef(compiled, 'ce061')));
/** The classes `props` keeps for these styles, in this order, as CSS. */
function applied(styles, ...order) {
  const { compiled, injected } = compile(styles);
  const kept = props(...order.map((name) => ref(compiled[name])))
    .className.split(' ')
    .map((name) => injected[name].ltr.replace(/\.x[a-z0-9]+/g, '&'));
  return kept.sort();
}

describe('declarations', () => {
  test.each([
    ['verticalAlign', 'middle', 3000, 'vertical-align:middle'],
    ['verticalAlign', '-2px', 3000, 'vertical-align:-2px'],
    ['verticalAlign', '25%', 3000, 'vertical-align:25%'],
    ['whiteSpaceCollapse', 'preserve', 3001, 'white-space-collapse:preserve'],
    ['textWrapMode', 'nowrap', 3001, 'text-wrap-mode:nowrap'],
    ['textWrap', 'balance', 2000, 'text-wrap:balance'],
    ['textWrapStyle', 'pretty', 3000, 'text-wrap-style:pretty'],
    ['wordBreak', 'break-all', 3000, 'word-break:break-all'],
    ['overflowWrap', 'anywhere', 3000, 'overflow-wrap:anywhere'],
    ['hyphens', 'auto', 3000, 'hyphens:auto'],
    ['textIndent', '2em', 3000, 'text-indent:2em'],
    ['textIndent', 0, 3000, 'text-indent:0'],
    [
      'textOverflow',
      'clip',
      1000,
      'overflow:revert;white-space:revert;text-overflow:clip',
    ],
    [
      'textOverflow',
      'ellipsis',
      1000,
      'overflow:hidden;white-space:nowrap;text-overflow:ellipsis',
    ],
    [
      'lineClamp',
      3,
      1000,
      'display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:3',
    ],
    [
      'lineClamp',
      1,
      1000,
      'display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:1',
    ],
    [
      'lineClamp',
      'none',
      1000,
      'display:block;overflow:visible;-webkit-line-clamp:initial',
    ],
  ])('%s: %j', (property, value, priority, css) => {
    expect(rules({ [property]: value })).toEqual([[priority, `&{${css}}`]]);
  });

  test('a spacing token indents, and a theme changes it', () => {
    const variable = system.varsByToken['spacing.a'];
    expect(rules({ textIndent: token('spacing.a') })).toEqual([
      [3000, `&{text-indent:${variable}}`],
    ]);
    expect(rules({ textIndent: token('spacing.n') })).toHaveLength(1);
    expect(system.renderCss()).toContain('12px');
  });

  test('bundles keep their declarations under every condition', () => {
    const style = {
      lineClamp: { default: 2, wide: 'none', supports: 3 },
      textOverflow: { before: 'ellipsis', list: 'ellipsis', not: 'clip' },
    };
    const css = rules(style).map(([, text]) => text);
    const clamp = (n) =>
      `display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:${n}`;
    const ellipsis =
      'overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
    expect(css).toEqual(
      expect.arrayContaining([
        `&{${clamp(2)}}`,
        '@media (min-width: 700px){&&{display:block;overflow:visible;-webkit-line-clamp:initial}}',
        `@supports (display: grid){&&{${clamp(3)}}}`,
        `&::before{${ellipsis}}`,
        `&:focus-visible{${ellipsis}}`,
        `&:hover{${ellipsis}}`,
        '&:not(:disabled){overflow:revert;white-space:revert;text-overflow:clip}',
      ]),
    );
    expect(css).toHaveLength(7);
  });

  test('a clamp may exist under a condition only', () => {
    expect(rules({ lineClamp: { wide: 2 } })).toEqual([
      [
        1200,
        '@media (min-width: 700px){&&{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:2}}',
      ],
    ]);
    expect(rules({ _wide: { lineClamp: 2 } })).toEqual(
      rules({ lineClamp: { wide: 2 } }),
    );
  });
});

// A class rule over the rows: a condition cannot remove the declarations of
// another value, so each value of a bundle row has to declare over all of them.
describe('every value of a bundle row undoes what another value sets', () => {
  // Inert once `display` is given back, which every value without it does.
  const INERT = { lineClamp: ['-webkit-box-orient'] };
  const bundles = compiler
    .descriptorKeys()
    .filter((key) => compiler.descriptorOf(key).composite?.kind === 'bundle');

  const design = (property, values) =>
    compiler.buildDesignSystem({
      ...BASE,
      propertyDomains: { [property]: { values } },
    });

  test('the rows that are checked', () => {
    expect(bundles).toEqual(['textOverflow', 'lineClamp']);
  });

  test.each(bundles)('%s', (property) => {
    const { keywords, numeric } = compiler.grammarOf(property);
    // Every value that a definition may approve, asked one at a time.
    const approvable = [
      ...keywords,
      ...(numeric.length > 0 ? [1, 3] : []),
      ...compiler.CSS_WIDE_KEYWORDS,
    ].filter((value) => {
      try {
        design(property, [value]);
        return true;
      } catch (error) {
        if (Array.isArray(error.diagnostics)) return false;
        throw error;
      }
    });
    const system = design(property, approvable);
    const declared = approvable.map((value) => {
      const { injected } = compile(
        { n: { [property]: value } },
        undefined,
        system,
      );
      const [rule] = Object.values(injected);
      return [
        value,
        rule.ltr
          .slice(rule.ltr.indexOf('{') + 1, -1)
          .split(';')
          .map((declaration) => declaration.split(':')[0]),
      ];
    });
    const all = [...new Set(declared.flatMap(([, names]) => names))];
    expect(
      declared.map(([value, names]) => ({
        value,
        leaves: all.filter(
          (name) =>
            !names.includes(name) && !(INERT[property] ?? []).includes(name),
        ),
      })),
    ).toEqual(approvable.map((value) => ({ value, leaves: [] })));
  });
});

describe('composition', () => {
  const styles = {
    two: { lineClamp: 2 },
    three: { lineClamp: 3 },
    none: { lineClamp: 'none' },
    dots: { textOverflow: 'ellipsis' },
    clip: { textOverflow: 'clip' },
    shown: { overflow: 'visible' },
    hidden: { display: 'none' },
    wraps: { whiteSpace: 'normal' },
  };

  test('one bundle replaces another in its slot', () => {
    expect(applied(styles, 'two', 'three')).toEqual(applied(styles, 'three'));
    expect(applied(styles, 'two', 'none')).toEqual(applied(styles, 'none'));
    expect(applied(styles, 'dots', 'clip')).toEqual([
      '&{overflow:revert;white-space:revert;text-overflow:clip}',
    ]);
  });

  test.each([
    ['two', 'hidden'],
    ['dots', 'shown'],
    ['dots', 'wraps'],
  ])(
    'a declaration of the author wins over %s in either order: %s',
    (bundle, own) => {
      expect(applied(styles, bundle, own)).toHaveLength(2);
      expect(applied(styles, bundle, own)).toEqual(
        applied(styles, own, bundle),
      );
      const { injected } = compile(styles);
      const priorityOf = (name) =>
        Math.max(
          ...Object.values(compile({ [name]: styles[name] }).injected).map(
            (rule) => rule.priority,
          ),
        );
      expect(priorityOf(own)).toBeGreaterThan(priorityOf(bundle));
      // The published sheet puts the author's rule after the bundle, with at
      // least its specificity.
      const sheet = compiler.processStylexRules(
        Object.entries(injected).map(([key, rule]) => [
          key,
          rule,
          rule.priority,
        ]),
        { useLayers: false },
      );
      const at = (name) => {
        const [cls] = Object.keys(compile({ n: styles[name] }).injected);
        return sheet.search(new RegExp(`\\.${cls}[:{]`));
      };
      expect(at(bundle)).toBeGreaterThanOrEqual(0);
      expect(at(own)).toBeGreaterThan(at(bundle));
    },
  );

  test('the wrap properties are ordered by priority, not by name', () => {
    const priorities = Object.fromEntries(
      [
        ['textWrap', 'balance'],
        ['whiteSpace', 'pre'],
        ['textWrapMode', 'wrap'],
        ['whiteSpaceCollapse', 'preserve'],
        ['textWrapStyle', 'balance'],
      ].map(([key, value]) => [key, rules({ [key]: value })[0][0]]),
    );
    expect(priorities.textWrap).toBeLessThan(priorities.whiteSpace);
    expect(priorities.textWrap).toBeLessThan(priorities.textWrapStyle);
    expect(priorities.whiteSpace).toBeLessThan(priorities.textWrapMode);
    expect(priorities.whiteSpace).toBeLessThan(priorities.whiteSpaceCollapse);
  });

  test('recipes and slot recipes lower the same classes as pages', () => {
    const design = compiler.buildDesignSystem({
      ...definition,
      recipes: {
        summary: {
          base: { textOverflow: 'ellipsis' },
          variants: {
            lines: { two: { lineClamp: 2 }, all: { lineClamp: 'none' } },
          },
          defaultVariants: { lines: 'two' },
        },
        card: {
          slots: ['title', 'body'],
          base: { title: { textOverflow: 'ellipsis' }, body: {} },
          variants: {
            lines: { two: { body: { lineClamp: 2 } } },
          },
        },
      },
    });
    const own = new Set(
      Object.values(
        compile({ a: { textOverflow: 'ellipsis' }, b: { lineClamp: 2 } })
          .injected,
      ).map((rule) => rule.ltr),
    );
    const published = Object.values(design.injected).map((rule) => rule.ltr);
    for (const rule of own) expect(published).toContain(rule);
  });
});

describe('refusals', () => {
  test.each(ROWS)(
    '%s is no vocabulary until the definition approves it',
    (property) => {
      const [value] = APPROVED[property].values;
      expect(
        facts(
          refusals(() =>
            compile({ n: { [property]: value } }, undefined, unapproved),
          ),
        ),
      ).toEqual([
        {
          code: 'PMS_UNSUPPORTED_PROPERTY',
          rule: 'supported-properties.not-admitted',
          property,
        },
      ]);
      expect(
        unapproved.snapshot.tooling.manifest.properties.byProperty,
      ).not.toHaveProperty(property);
      expect(
        compiler.generateDesignSystemDeclarations(unapproved.snapshot),
      ).not.toContain(property);
      // Approving the others does not admit it.
      const rest = compiler.buildDesignSystem({
        ...BASE,
        propertyDomains: Object.fromEntries(
          Object.entries(APPROVED).filter(([key]) => key !== property),
        ),
      });
      expect(
        rest.snapshot.tooling.manifest.properties.byProperty,
      ).not.toHaveProperty(property);
    },
  );

  test.each([
    ['lineClamp', 0, 'out-of-bounds'],
    ['lineClamp', 1.5, 'non-integer'],
    ['lineClamp', '3px', 'unit-not-applicable'],
    ['lineClamp', 'inherit', 'grammar-mismatch'],
    ['lineClamp', 'unset', 'grammar-mismatch'],
    ['lineClamp', 'Initial', 'grammar-mismatch'],
    ['textOverflow', 'fade', 'grammar-mismatch'],
    ['textOverflow', 'initial', 'grammar-mismatch'],
    ['textOverflow', 'inherit', 'grammar-mismatch'],
    ['textOverflow', '"..."', 'grammar-mismatch'],
    ['wordBreak', 'manual', 'grammar-mismatch'],
    ['textWrapStyle', 'avoid-short-last-line', 'grammar-mismatch'],
    ['whiteSpaceCollapse', 'discard', 'grammar-mismatch'],
    ['textIndent', '2em hanging', 'grammar-mismatch'],
    ['verticalAlign', 'central', 'grammar-mismatch'],
  ])('a definition cannot approve %s: %j', (property, value, rule) => {
    const diagnostics = refusals(() =>
      compiler.buildDesignSystem({
        ...BASE,
        propertyDomains: { [property]: { values: [value] } },
      }),
    );
    expect(diagnostics.map((d) => [d.code, d.rule])).toEqual([
      ['PMS_INVALID_PROPERTY_DOMAIN', `property-domains.${rule}`],
    ]);
  });

  test.each([
    ['lineClamp', 4, 'not-in-domain'],
    ['lineClamp', '2', 'non-canonical'],
    ['lineClamp', 'unset', 'css-wide-keyword'],
    ['lineClamp', 0, 'not-in-domain'],
    ['textOverflow', 'Ellipsis', 'non-canonical'],
    ['wordBreak', 'manual', 'not-in-domain'],
    ['textIndent', '3em', 'not-in-domain'],
  ])('a page cannot write %s: %j', (property, value, reason) => {
    expect(
      facts(refusals(() => compile({ n: { [property]: value } }))),
    ).toEqual([
      {
        code: 'PMS_FORBIDDEN_VALUE',
        rule: expect.stringMatching(/^(structural-domain|property-domain)$/),
        property,
        reason,
      },
    ]);
  });

  test.each([
    ['lineClamp', [2]],
    ['textOverflow', ['ellipsis']],
  ])('%s is written as a value, not as a tuple', (property, value) => {
    expect(
      facts(refusals(() => compile({ n: { [property]: value } })))[0],
    ).toMatchObject({ code: 'PMS_FORBIDDEN_VALUE', property });
  });

  test('a refusal in a page is located at the value', () => {
    const project = openProject('valid');
    const filename = project.src('src', 'text.js');
    fs.writeFileSync(
      filename,
      [
        "import { create } from '../generated/design.pandamstyle';",
        'export const s = create({ n: {',
        '  lineClamp: 3,',
        "  textOverflow: 'ellipsis',",
        '} });',
      ].join('\n'),
    );
    const found = refusals(() => project.full()).filter(
      (d) => d.location?.file === filename,
    );
    expect(
      found.map((d) => [d.code, d.rule, d.location.line, d.location.column]),
    ).toEqual([
      ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.not-admitted', 3, 14],
      ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.not-admitted', 4, 17],
    ]);
  });
});

describe.each(['application-order', 'legacy-expand-shorthands'])(
  '%s',
  (styleResolution) => {
    test.each([
      ['textOverflow', 'ellipsis'],
      ['lineClamp', 2],
      ['lineClamp', 'none'],
    ])('refuses the %s bundle of %j', (property, value) => {
      for (const style of [value, { wide: value }]) {
        expect(
          facts(
            refusals(() =>
              compile({ n: { [property]: style } }, { styleResolution }),
            ),
          ),
        ).toEqual([
          {
            code: 'PMS_UNSUPPORTED_PROPERTY_FORM',
            rule: 'supported-properties.composite-mode',
            property,
          },
        ]);
      }
    });

    test('keeps the values that need no bundle', () => {
      // `clip` has nothing to give back here: it is written alone.
      expect(rules({ textOverflow: 'clip' }, { styleResolution })).toEqual([
        [1000, '&{text-overflow:clip}'],
      ]);
      for (const [property, value] of [
        ['textWrap', 'balance'],
        ['overflowWrap', 'anywhere'],
        ['textIndent', '2em'],
        ['verticalAlign', 'middle'],
      ]) {
        expect(rules({ [property]: value }, { styleResolution })).toEqual(
          rules({ [property]: value }),
        );
      }
    });
  },
);

describe('generated vocabulary', () => {
  const manifest = system.snapshot.tooling.manifest.properties.byProperty;

  test('the manifest states what each bundle declares', () => {
    expect(manifest.textOverflow).toEqual({
      values: ['clip', 'ellipsis'],
      composite: {
        kind: 'bundle',
        sets: {
          ellipsis: { overflow: 'hidden', whiteSpace: 'nowrap' },
          clip: { overflow: 'revert', whiteSpace: 'revert' },
        },
      },
      origin: 'approved',
    });
    expect(manifest.lineClamp.composite).toEqual({
      kind: 'bundle',
      property: 'WebkitLineClamp',
      sets: {
        '<integer>': {
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        },
        none: {
          display: 'block',
          overflow: 'visible',
          WebkitLineClamp: 'initial',
        },
      },
    });
    const module = compiler.generateDesignSystemModule({
      designSystem: system,
    });
    expect(module).toContain('"kind":"bundle"');
  });

  test('the types admit the approved values and name the bundle', () => {
    const types = compiler.generateDesignSystemDeclarations(system.snapshot);
    expect(types).toContain('readonly "lineClamp": 1 | 2 | 3 | "none";');
    expect(types).toContain('readonly "textOverflow": "clip" | "ellipsis";');
    expect(types).toContain("| { kind: 'bundle';");
    expect(
      compiler.generateDesignSystemDeclarations(unapproved.snapshot),
    ).not.toContain('bundle');
  });

  test('repair queries read the same domain', () => {
    expect(
      compiler.repairDomainOf(system.snapshot, {
        kind: 'property',
        property: 'lineClamp',
      }),
    ).toEqual({ values: [1, 2, 3, 'none'], tokens: [], resources: [] });
  });
});

describe('targets', () => {
  const { record: resolution } = targets.resolveTargets(null);
  function outcome(property, value) {
    const sources = Object.values(
      compile({ n: { [property]: value } }).injected,
    ).map(({ ltr }) => ({
      owner: { role: 'page', file: 'page.js' },
      css: ltr,
    }));
    const { errors } = targets.evaluateTargets({ resolution, sources });
    return errors.map((error) => `${error.code} ${error.context.feature}`);
  }

  // Refused on the default profile, with the feature that each diagnostic
  // names. Every other approved value passes it.
  const REFUSED = {
    'whiteSpaceCollapse collapse': 'property:white-space-collapse',
    'whiteSpaceCollapse preserve': 'property:white-space-collapse',
    'whiteSpaceCollapse preserve-breaks': 'property:white-space-collapse',
    'whiteSpaceCollapse preserve-spaces':
      'value:white-space-collapse/preserve-spaces',
    'whiteSpaceCollapse break-spaces': 'property:white-space-collapse',
    'textWrapMode wrap': 'property:text-wrap-mode',
    'textWrapMode nowrap': 'property:text-wrap-mode',
    'textWrap wrap': 'value:text-wrap/wrap',
    'textWrap nowrap': 'value:text-wrap/nowrap',
    'textWrap stable': 'value:text-wrap/stable',
    'textWrap pretty': 'value:text-wrap/pretty',
    'textWrapStyle auto': 'property:text-wrap-style',
    'textWrapStyle balance': 'property:text-wrap-style',
    'textWrapStyle stable': 'property:text-wrap-style',
    'textWrapStyle pretty': 'value:text-wrap-style/pretty',
    'wordBreak auto-phrase': 'value:word-break/auto-phrase',
  };
  test.each(
    Object.entries(APPROVED).flatMap(([property, { values }]) =>
      values.map((value) => [property, value]),
    ),
  )('%s: %j', (property, value) => {
    const expected = REFUSED[`${property} ${value}`];
    const found = outcome(property, value);
    if (expected == null) expect(found).toEqual([]);
    else {
      expect(found).toContain(`PMS_TARGET_CAPABILITY_INCOMPATIBLE ${expected}`);
    }
  });

  test('a CSS-wide keyword is not the two-value `white-space`', () => {
    const subfeatures = (value) =>
      targets
        .evaluateTargets({
          resolution,
          sources: [
            {
              owner: { role: 'page', file: 'page.js' },
              css: `.x{white-space:${value}}`,
            },
          ],
        })
        .facts.features.map(({ feature }) => feature)
        .filter(
          (feature) => feature === 'property:white-space/shorthand-values',
        );
    for (const value of ['revert', 'initial', 'inherit', 'unset']) {
      expect({ value, found: subfeatures(value) }).toEqual({
        value,
        found: [],
      });
    }
    expect(subfeatures('preserve nowrap')).toHaveLength(1);
  });

  test('the clamp is judged by its prefixed statement', () => {
    const [{ ltr }] = Object.values(compile({ n: { lineClamp: 2 } }).injected);
    const { facts: found, errors } = targets.evaluateTargets({
      resolution,
      sources: [{ owner: { role: 'page', file: 'page.js' }, css: ltr }],
    });
    expect(errors).toEqual([]);
    expect(found.features.map(({ feature }) => feature)).toEqual(
      expect.arrayContaining([
        'property:-webkit-line-clamp',
        'property:-webkit-box-orient',
        'value:display/-webkit-box',
      ]),
    );
  });
});

describe('incremental builds', () => {
  test('a token edit and a page edit match a fresh build', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-text-rows-'));
    const page = (lines) =>
      [
        "import { create, token } from '../generated/design.pandamstyle';",
        'export const s = create({ n: {',
        `  lineClamp: ${lines},`,
        "  textOverflow: 'ellipsis',",
        "  textIndent: token('spacing.a'),",
        '} });',
      ].join('\n');
    const project = (name, lines, value) => {
      const dir = path.join(root, name);
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
      fs.writeFileSync(path.join(dir, 'src', 'page.js'), page(lines));
      const tokens = {
        ...definition.tokens,
        spacing: { ...definition.tokens.spacing, a: open(value) },
      };
      return { dir, definition: { ...definition, tokens } };
    };
    const session = ({ dir, definition: own }) =>
      compiler.createProjectSession({
        rootDir: dir,
        definition: own,
        roots: [path.join(dir, 'src')],
        outDir: path.join(dir, 'generated'),
        designSystemFile: 'design.pandamstyle.js',
      });
    const output = (dir) =>
      ['styles.css', 'design.pandamstyle.js', 'design.pandamstyle.d.ts'].map(
        (file) => fs.readFileSync(path.join(dir, 'generated', file), 'utf8'),
      );
    async function build(current, revision) {
      const validation = await current.validate(revision);
      expect(validation.diagnostics ?? []).toEqual([]);
      await current.compile(revision);
    }
    async function fresh(name, lines, value) {
      const own = project(name, lines, value);
      const current = session(own);
      try {
        await build(current, (await current.initialize()).revision);
        return output(own.dir);
      } finally {
        await current.close();
      }
    }

    const edited = project('edited', 2, '4px');
    const current = session(edited);
    try {
      let { revision } = await current.initialize();
      await build(current, revision);
      const apply = async (change) => {
        ({ revision } = await current.applyChanges({
          baseRevision: revision,
          mode: 'verified-explicit',
          changed: [],
          added: [],
          removed: [],
          renamed: [],
          ...change,
        }));
        await build(current, revision);
      };

      await apply({ definition: project('unused', 2, '12px').definition });
      expect(output(edited.dir)).toEqual(await fresh('token', 2, '12px'));
      expect(output(edited.dir)[0]).toContain('12px');

      fs.writeFileSync(path.join(edited.dir, 'src', 'page.js'), page(3));
      await apply({ changed: ['src/page.js'] });
      expect(output(edited.dir)).toEqual(await fresh('page', 3, '12px'));
      expect(output(edited.dir)[0]).toContain('-webkit-line-clamp:3');
      expect(output(edited.dir)[0]).not.toContain('-webkit-line-clamp:2');
    } finally {
      await current.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60000);
});
