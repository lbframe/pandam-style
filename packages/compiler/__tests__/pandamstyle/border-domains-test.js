/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.1 (#59): the opt-in border, outline, table and border image rows, the
 * `outline` and `borderImage` records, and their refusals.
 * `border-cascade-test.js` compares their order, `focus-treatment-test.js`
 * what focus paints, and `border-differential-test.js` that nothing else
 * changed.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadCompiler } = require('./session-helpers');

const compiler = loadCompiler();
const { token, targets } = compiler;

const APPROVED = {
  outlineStyle: {
    values: [
      'auto',
      'dotted',
      'dashed',
      'solid',
      'double',
      'groove',
      'ridge',
      'inset',
      'outset',
    ],
  },
  outlineOffset: { values: ['0', '2px', '-2px'], tokens: ['spacing'] },
  borderCollapse: { values: ['collapse', 'separate'] },
  borderSpacing: { values: ['0', '4px'], tokens: ['spacing'] },
  columnRuleWidth: { values: ['2px', 'thin'], tokens: ['borderWidths'] },
  columnRuleStyle: { values: ['none', 'solid', 'dashed'] },
  columnRuleColor: { values: ['transparent'], tokens: ['colors'] },
  borderImageSource: { values: ['none'] },
  borderImageSlice: { values: [0, 1, '30%'] },
  borderImageWidth: { values: ['auto', 2, '4px', '10%'] },
  borderImageOutset: { values: ['0', 1, '2px'] },
  borderImageRepeat: { values: ['stretch', 'repeat', 'round', 'space'] },
};
// The two shorthands exist with the row that each record requires.
const RECORDS = { outline: 'outlineStyle', borderImage: 'borderImageSource' };
const ROWS = Object.keys(APPROVED);

const open = (value) => ({ value, visibility: 'public' });
const ref = (id) => ['$resource', id];
const BASE = {
  systemId: 'ce051',
  tokens: {
    spacing: { a: open('4px'), two: open('2px 8px'), n: open('-3px') },
    percent: {},
    colors: { c: open('#123456'), d: open('#abcdef') },
    borderWidths: { w: open('3px') },
  },
  conditions: {
    focus: ':focus-visible',
    within: ':focus-within',
    off: ':disabled',
    fixed: ':read-only',
    wide: '@media (min-width: 700px)',
  },
  themes: { dense: { tokens: { spacing: { a: { value: '2px' } } } } },
  resources: {
    fade: {
      kind: 'gradient',
      value: [{ colors: [token('colors.c'), token('colors.d')] }],
    },
  },
};
delete BASE.tokens.percent;
const definition = {
  ...BASE,
  tokens: {
    ...BASE.tokens,
    spacing: { ...BASE.tokens.spacing, p: open('10%') },
  },
  propertyDomains: APPROVED,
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
const rules = (style, options, design) =>
  Object.values(compile({ n: style }, options, design).injected).map((rule) => [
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
  diagnostics.map(({ code, rule, context }) =>
    [code, rule, context.property, context.reason].filter(Boolean).join(' '),
  );
const manifestOf = (design) =>
  design.snapshot.tooling.manifest.properties.byProperty;

describe('opt-in', () => {
  test.each([...ROWS, ...Object.keys(RECORDS)])(
    '%s is no vocabulary until the definition approves it',
    (property) => {
      const gate = RECORDS[property] ?? property;
      expect(manifestOf(unapproved)).not.toHaveProperty(property);
      expect(
        compiler.generateDesignSystemDeclarations(unapproved.snapshot),
      ).not.toContain(`"${property}"`);
      const rest = compiler.buildDesignSystem({
        ...BASE,
        propertyDomains: Object.fromEntries(
          Object.entries(APPROVED).filter(([key]) => key !== gate),
        ),
      });
      expect(manifestOf(rest)).not.toHaveProperty(property);
      expect(manifestOf(system)).toHaveProperty(property);
      const value = RECORDS[property]
        ? [{ [gate]: APPROVED[gate].values[0] }]
        : APPROVED[property].values[0];
      expect(
        facts(
          refusals(() => compile({ n: { [property]: value } }, {}, unapproved)),
        ),
      ).toEqual([
        `PMS_UNSUPPORTED_PROPERTY supported-properties.not-admitted ${property}`,
      ]);
    },
  );

  test('the types admit the approved values and the records', () => {
    const types = compiler.generateDesignSystemDeclarations(system.snapshot);
    expect(types).toContain(
      'readonly "borderCollapse": "collapse" | "separate";',
    );
    expect(types).toContain('readonly "outlineStyle": "auto" |');
    expect(types).toContain('readonly "borderImageSource":');
    expect(manifestOf(system).outline.composite).toEqual({
      kind: 'record',
      fields: {
        outlineWidth: ['outlineWidth'],
        outlineStyle: ['outlineStyle'],
        outlineColor: ['outlineColor'],
      },
      resets: [],
      required: ['outlineStyle'],
    });
  });
});

describe('a record offers the fields that the system approves', () => {
  test.each(
    Object.entries(RECORDS).map(([property, gate]) => [property, gate]),
  )('%s with its required row alone', (property, gate) => {
    const design = compiler.buildDesignSystem({
      ...BASE,
      propertyDomains: { [gate]: APPROVED[gate] },
    });
    const value = APPROVED[gate].values[0];
    const [[, css]] = rules(
      { [property]: [{ [gate]: value }] },
      undefined,
      design,
    );
    // Every longhand is still set.
    expect(css.split(';')).toHaveLength(property === 'outline' ? 3 : 5);
    expect(
      compiler.generateDesignSystemDeclarations(design.snapshot),
    ).toContain(`readonly ${gate}:`);
    if (property === 'borderImage') {
      expect(
        Object.keys(manifestOf(design).borderImage.composite.fields),
      ).toEqual(['borderImageSource']);
      expect(
        facts(
          refusals(() =>
            compile(
              { n: { borderImage: [{ [gate]: value, borderImageSlice: 1 }] } },
              {},
              design,
            ),
          ),
        ),
      ).toEqual([
        // CE-08.2: the refusal of the row itself, as outside the record.
        'PMS_UNSUPPORTED_PROPERTY supported-properties.not-admitted borderImageSlice',
      ]);
    }
  });
});

const hovered = compiler.buildDesignSystem({
  ...definition,
  conditions: { ...definition.conditions, hover: ':hover' },
});

describe('declarations', () => {
  test.each(
    ROWS.flatMap((property) =>
      APPROVED[property].values.map((value) => [property, value]),
    ),
  )('%s: %j', (property, value) => {
    const css = property.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
    expect(rules({ [property]: value })).toEqual([
      [3000, `&{${css}:${value}}`],
    ]);
  });

  test('tokens of spacing, one or two for border-spacing', () => {
    const variable = (id) => system.varsByToken[`spacing.${id}`];
    for (const [property, css, id] of [
      ['outlineOffset', 'outline-offset', 'a'],
      ['outlineOffset', 'outline-offset', 'n'],
      ['borderSpacing', 'border-spacing', 'two'],
    ]) {
      expect(rules({ [property]: token(`spacing.${id}`) })).toEqual([
        [3000, `&{${css}:${variable(id)}}`],
      ]);
    }
  });

  test('tokens of the line between two columns', () => {
    for (const [property, id] of [
      ['columnRuleWidth', 'borderWidths.w'],
      ['columnRuleColor', 'colors.c'],
    ])
      expect(rules({ [property]: token(id) })).toEqual([
        [
          3000,
          `&{${property.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`)}:${system.varsByToken[id]}}`,
        ],
      ]);
    expect(
      facts(
        refusals(() =>
          compile({ n: { columnRuleColor: token('borderWidths.w') } }, {}),
        ),
      ),
    ).toEqual([
      expect.stringContaining(
        'PMS_INVALID_TOKEN_CATEGORY category-strict columnRuleColor',
      ),
    ]);
  });

  test.each([
    ['outlineOffset', 'p'],
    ['outlineOffset', 'two'],
    ['borderSpacing', 'n'],
    ['borderSpacing', 'p'],
  ])('%s refuses the spacing token %s', (property, id) => {
    expect(
      facts(
        refusals(() =>
          compile({ n: { [property]: token(`spacing.${id}`) } }, {}),
        ),
      ),
    ).toEqual([
      expect.stringContaining(
        `PMS_FORBIDDEN_VALUE category-strict ${property}`,
      ),
    ]);
  });

  test('a record declares all of its longhands, under every condition', () => {
    const longhands = (css) =>
      css
        .slice(css.lastIndexOf('{') + 1, css.indexOf('}'))
        .split(';')
        .map((declaration) => declaration.split(':')[0]);
    for (const [property, values] of [
      [
        'outline',
        [
          [{ outlineStyle: 'solid' }],
          [
            {
              outlineStyle: 'auto',
              outlineWidth: token('borderWidths.w'),
              outlineColor: token('colors.c'),
            },
          ],
        ],
      ],
      [
        'borderImage',
        [
          [{ borderImageSource: 'none' }],
          [{ borderImageSource: ref('fade'), borderImageSlice: 1 }],
        ],
      ],
    ]) {
      const [first, second] = values;
      const found = rules({
        [property]: { default: first, wide: second, off: first },
      });
      expect(found).toHaveLength(3);
      for (const [, css] of found) {
        expect(longhands(css)).toEqual(longhands(found[0][1]));
      }
      expect(longhands(found[0][1])).toHaveLength(
        property === 'outline' ? 3 : 5,
      );
    }
  });

  test.each([
    ['outline', [{ outlineWidth: token('borderWidths.w') }], 'outlineStyle'],
    ['borderImage', [{ borderImageSlice: 1 }], 'borderImageSource'],
  ])('%s requires its row', (property, value, missing) => {
    const [first] = refusals(() => compile({ n: { [property]: value } }));
    expect(first.context.reason).toBe(`missing ${missing}`);
  });

  test.each(['application-order', 'legacy-expand-shorthands'])(
    '%s writes the longhands and refuses the records',
    (styleResolution) => {
      for (const property of ROWS) {
        const style = { [property]: APPROVED[property].values[0] };
        expect(rules(style, { styleResolution })).toEqual(rules(style));
      }
      for (const [property, gate] of Object.entries(RECORDS)) {
        expect(
          facts(
            refusals(() =>
              compile(
                { n: { [property]: [{ [gate]: APPROVED[gate].values[0] }] } },
                { styleResolution },
              ),
            ),
          ),
        ).toEqual([
          `PMS_UNSUPPORTED_PROPERTY_FORM supported-properties.composite-mode ${property}`,
        ]);
      }
    },
  );

  // No condition, `:hover`, a media query. Up to three steps of 1/1024 order the
  // records of one level (#595): less than 0.01, the smallest difference between
  // two conditions. A change here changes what an existing style renders.
  test.each([
    ['border', 1000, 0],
    ['borderBlock', 1000, 1],
    ['borderInline', 1000, 1],
    ['borderBlockStart', 2000, 2],
    ['borderBlockEnd', 2000, 2],
    ['borderInlineStart', 2000, 2],
    ['borderInlineEnd', 2000, 2],
    ['borderTop', 2000, 3],
    ['borderRight', 2000, 3],
    ['borderBottom', 2000, 3],
    ['borderLeft', 2000, 3],
  ])('the %s record has its level and its step', (property, level, step) => {
    const record = [{ borderStyle: 'solid' }];
    expect(
      [record, { hover: record }, { wide: record }].map(
        (value) => rules({ [property]: value }, undefined, hovered)[0][0],
      ),
    ).toEqual(
      [level, level + 130, level + 200].map((sum) => sum + step / 1024),
    );
  });
});

describe('focus: no value turns the ring off', () => {
  const approve = (property, value) =>
    compiler.buildDesignSystem({
      ...BASE,
      propertyDomains: {
        outlineStyle: { values: ['solid'] },
        [property]: { values: [value] },
      },
    });

  test.each(['outlineStyle', 'outline'])('%s', (property) => {
    for (const value of [
      'none',
      'hidden',
      'initial',
      'unset',
      'inherit',
      'revert',
      'Initial',
      'revert-layer',
    ]) {
      const [first] = refusals(() => approve(property, value));
      expect([value, first.code]).toEqual([
        value,
        'PMS_INVALID_PROPERTY_DOMAIN',
      ]);
    }
  });

  test.each([
    [{ outlineStyle: 'none' }],
    [{ outlineStyle: { focus: 'none' } }],
    [{ outlineStyle: { default: 'solid', focus: 'initial' } }],
    [{ outline: [{ outlineStyle: 'none' }] }],
    [{ outline: 'none' }],
  ])('a page cannot write %j', (style) => {
    expect(refusals(() => compile({ n: style }))[0].code).toMatch(
      /^PMS_(FORBIDDEN_VALUE|UNSUPPORTED_PROPERTY)$/,
    );
  });

  test('a system resource cannot hold `outline: none` either', () => {
    const [first] = refusals(() =>
      compiler.buildDesignSystem({
        ...definition,
        resources: {
          ring: {
            kind: 'declarations',
            value: { outlineStyle: { focus: 'none' } },
          },
        },
      }),
    );
    expect(first.code).toBe('PMS_INVALID_RESOURCE');
  });

  test('a system writes its ring once, under the conditions of CE-07.2', () => {
    const design = compiler.buildDesignSystem({
      ...definition,
      resources: {
        ring: {
          kind: 'declarations',
          value: {
            outlineStyle: { focus: 'solid', within: 'dashed' },
            outlineOffset: { focus: '-2px' },
          },
        },
      },
    });
    const found = rules({ $use: ref('ring') }, undefined, design).map(
      ([, css]) => css,
    );
    expect(found.sort()).toEqual([
      '&:focus-visible{outline-offset:-2px}',
      '&:focus-visible{outline-style:solid}',
      '&:focus-within{outline-style:dashed}',
    ]);
  });
});

describe('refusals of the definition', () => {
  test.each([
    ['outlineStyle', 'wavy', 'grammar-mismatch'],
    ['outlineOffset', '10%', 'unit-not-applicable'],
    ['borderCollapse', 'hidden', 'grammar-mismatch'],
    ['borderSpacing', '-1px', 'out-of-bounds'],
    ['borderSpacing', 'auto', 'grammar-mismatch'],
    ['columnRuleWidth', '-1px', 'out-of-bounds'],
    ['columnRuleWidth', '10%', 'unit-not-applicable'],
    ['columnRuleStyle', 'auto', 'grammar-mismatch'],
    ['columnRuleColor', 'red', 'grammar-unsupported'],
    ['borderImageSlice', -1, 'out-of-bounds'],
    ['borderImageSlice', 'fill', 'grammar-mismatch'],
    ['borderImageWidth', '-1px', 'out-of-bounds'],
    ['borderImageOutset', '10%', 'unit-not-applicable'],
    ['borderImageRepeat', 'no-repeat', 'grammar-mismatch'],
    ['borderImageSource', 'url(a.png)', 'unsafe-text'],
    ['borderTopStyle', 'auto', 'grammar-unsupported'],
    ['borderTopWidth', '-1px', 'out-of-bounds'],
  ])('%s: %j', (property, value, rule) => {
    const [first] = refusals(() =>
      compiler.buildDesignSystem({
        ...BASE,
        propertyDomains: { [property]: { values: [value] } },
      }),
    );
    expect(first.code).toBe('PMS_INVALID_PROPERTY_DOMAIN');
    expect(first.rule).toMatch(/^property-domains\./);
    if (rule !== 'grammar-unsupported' && rule !== 'unsafe-text') {
      expect(first.rule).toBe(`property-domains.${rule}`);
    }
  });

  test('a page refusal is located at the value', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-border-'));
    try {
      fs.mkdirSync(path.join(root, 'src'));
      fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
      const filename = path.join(root, 'src', 'page.js');
      fs.writeFileSync(
        filename,
        [
          "import { create } from '../generated/design.pandamstyle';",
          'export const s = create({ n: {',
          "  outlineStyle: 'none',",
          '} });',
        ].join('\n'),
      );
      const session = compiler.createProjectSession({
        rootDir: root,
        definition,
        roots: [path.join(root, 'src')],
        outDir: path.join(root, 'generated'),
        designSystemFile: 'design.pandamstyle.js',
      });
      return (async () => {
        try {
          const { revision } = await session.initialize();
          const { diagnostics } = await session.validate(revision);
          expect(
            diagnostics.map((d) => [d.code, d.location?.line]),
          ).toContainEqual(['PMS_FORBIDDEN_VALUE', 3]);
        } finally {
          await session.close();
          fs.rmSync(root, { recursive: true, force: true });
        }
      })();
    } catch (error) {
      fs.rmSync(root, { recursive: true, force: true });
      throw error;
    }
  });
});

describe('border images use the gradient resources of #50', () => {
  const image = (variable) =>
    `linear-gradient(${variable('c')},${variable('d')})`;
  const variable = (id) => system.varsByToken[`colors.${id}`];

  test('by name and by layers, where the row is approved', () => {
    const expected = [[3000, `&{border-image-source:${image(variable)}}`]];
    expect(rules({ borderImageSource: ref('fade') })).toEqual(expected);
    expect(
      rules({
        borderImageSource: [{ colors: [token('colors.c'), token('colors.d')] }],
      }),
    ).toEqual(expected);
    expect(system.snapshot.vocabulary.resources.fade.properties).toEqual([
      'backgroundImage',
      'borderImageSource',
    ]);
  });

  test('a system that does not approve the row sees no change', () => {
    expect(unapproved.snapshot.vocabulary.resources.fade.properties).toEqual([
      'backgroundImage',
    ]);
    expect(
      facts(
        refusals(() =>
          compile({ n: { borderImageSource: ref('fade') } }, {}, unapproved),
        ),
      ),
    ).toEqual(['PMS_RESOURCE_KIND registry.resources borderImageSource']);
    expect(
      compiler.generateDesignSystemDeclarations(unapproved.snapshot),
    ).not.toContain('borderImage');
  });
});

describe('the generated types take what the compiler takes', () => {
  // Forms are values for the compiler, and written out for TypeScript.
  const paths = new Map();
  const color = (path) => {
    const value = token(path);
    paths.set(value, path);
    return value;
  };
  const write = (value) => {
    if (paths.has(value)) return `token('${paths.get(value)}')`;
    if (Array.isArray(value)) return `[${value.map(write).join(', ')}]`;
    if (value == null || typeof value !== 'object') {
      return JSON.stringify(value);
    }
    const members = Object.entries(value).map(
      ([key, own]) => `${key}: ${write(own)}`,
    );
    return `{ ${members.join(', ')} }`;
  };
  const layers = [{ colors: [color('colors.c'), color('colors.d')] }];
  const record = (fields) => ({ borderImage: [fields] });
  const named = { borderImageSource: ref('fade') };
  const forms = {
    accepted: [
      record(named),
      record({ ...named, borderImageSlice: 1 }),
      record({ borderImageSource: 'none' }),
      { borderImage: { wide: [named] } },
      named,
      { borderImageSource: layers },
    ],
    refused: [
      record({ borderImageSource: layers }),
      record({ borderImageSource: ref('hidden') }),
      record({ borderImageSource: ref('edge') }),
      record({ borderImageSource: 'none', borderImageSlice: ref('fade') }),
      record({ borderImageSlice: 1 }),
    ],
  };
  const design = compiler.buildDesignSystem({
    ...definition,
    resources: {
      ...definition.resources,
      hidden: { ...definition.resources.fade, visibility: 'private' },
      edge: { kind: 'border', value: [{ borderStyle: 'solid' }] },
    },
  });
  test('the compiler', () => {
    for (const style of forms.accepted) {
      expect(
        Object.keys(compile({ n: style }, {}, design).injected),
      ).toHaveLength(1);
    }
    for (const style of forms.refused) {
      expect(() =>
        refusals(() => compile({ n: style }, {}, design)),
      ).not.toThrow();
    }
  });

  test('the types', () => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-border-types-'));
    try {
      fs.symlinkSync(
        path.resolve(__dirname, '../../../../node_modules'),
        path.join(fixture, 'node_modules'),
        'dir',
      );
      fs.writeFileSync(
        path.join(fixture, 'design.d.ts'),
        compiler.generateDesignSystemDeclarations(design.snapshot),
      );
      const source = path.join(fixture, 'page.ts');
      fs.writeFileSync(
        source,
        [
          "import { create, token } from './design';",
          ...forms.accepted.map((form) => `create({ n: ${write(form)} });`),
          // Each refused form is one line: an unused directive is an error.
          ...forms.refused.flatMap((form) => [
            '// @ts-expect-error the compiler refuses it',
            `create({ n: ${write(form)} });`,
          ]),
        ].join('\n'),
      );
      const result = spawnSync(
        process.execPath,
        [
          require.resolve('typescript/bin/tsc'),
          '--noEmit',
          '--strict',
          '--module',
          'nodenext',
          '--target',
          'es2022',
          source,
        ],
        { encoding: 'utf8' },
      );
      expect({
        status: result.status,
        diagnostics: result.stdout + result.stderr,
      }).toEqual({ status: 0, diagnostics: '' });
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  }, 60000);
});

describe('recipes, slots and themes', () => {
  test('lower the same classes as pages', () => {
    const style = {
      outlineStyle: { focus: 'solid' },
      outlineOffset: token('spacing.a'),
    };
    const design = compiler.buildDesignSystem({
      ...definition,
      recipes: {
        field: {
          base: style,
          variants: { joined: { yes: { borderCollapse: 'collapse' } } },
        },
        table: {
          slots: ['root', 'cell'],
          base: {
            root: { borderSpacing: token('spacing.two') },
            cell: style,
          },
          variants: {},
        },
      },
    });
    const published = Object.values(design.injected).map((rule) => rule.ltr);
    const own = Object.values(
      compile({
        a: style,
        b: { borderCollapse: 'collapse' },
        c: { borderSpacing: token('spacing.two') },
      }).injected,
    ).map((rule) => rule.ltr);
    expect(own).toHaveLength(4);
    for (const rule of own) expect(published).toContain(rule);
    // The dense theme changes the offset through the same variable.
    expect(design.renderCss()).toContain('2px');
  });
});

describe('the side and outline requests of Alpha 2', () => {
  const sides = ['Top', 'Right', 'Bottom', 'Left'];
  const style = {
    ...Object.fromEntries(
      sides.flatMap((side) => [
        [`border${side}Width`, token('borderWidths.w')],
        [`border${side}Style`, 'dashed'],
        [`border${side}Color`, token('colors.c')],
      ]),
    ),
    outlineWidth: token('borderWidths.w'),
    outlineStyle: 'solid',
    outlineColor: token('colors.d'),
    outlineOffset: '2px',
  };
  const state = Object.fromEntries(
    Object.entries(style).map(([key, value]) => [key, { focus: value }]),
  );
  const approved = {
    ...definition,
    propertyDomains: {
      ...APPROVED,
      ...Object.fromEntries(
        sides.map((side) => [
          `border${side}Style`,
          { values: ['none', 'dashed'] },
        ]),
      ),
    },
  };

  test('compile in base, state, recipe and slot contexts', () => {
    const design = compiler.buildDesignSystem({
      ...approved,
      recipes: {
        field: { base: style, variants: {} },
        card: { slots: ['root'], base: { root: state }, variants: {} },
      },
    });
    const published = new Set(
      Object.values(design.injected).map((rule) => rule.ltr),
    );
    for (const context of [style, state]) {
      const own = Object.values(
        compile({ n: context }, undefined, design).injected,
      ).map((rule) => rule.ltr);
      expect(own).toHaveLength(16);
      expect(own.filter((rule) => !published.has(rule))).toEqual([]);
    }
  });
});

describe('targets', () => {
  const sources = (style) =>
    Object.values(compile({ n: style }).injected).map(({ ltr }) => ({
      owner: { role: 'page', file: 'page.js' },
      css: ltr,
    }));

  test('every approved value has evidence on the default profile', () => {
    const { record: resolution } = targets.resolveTargets(null);
    const found = ROWS.flatMap((property) =>
      APPROVED[property].values.flatMap((value) =>
        targets
          .evaluateTargets({
            resolution,
            sources: sources({ [property]: value }),
          })
          .errors.map(
            (error) => `${property} ${value} ${error.context.feature}`,
          ),
      ),
    );
    expect(found).toEqual([]);
  });
});
