/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.3 (#61): the opt-in interaction and control rows, their refusals and
 * the Electron scope of the platform rows. `interaction-controls-test.js` acts
 * on real controls, and `interaction-differential-test.js` shows that nothing
 * else changed.
 */

const fs = require('fs');
const { loadCompiler, openProject } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token, targets } = compiler;

const APPROVED = {
  cursor: { values: ['pointer', 'default', 'not-allowed', 'text', 'grab'] },
  touchAction: {
    values: ['auto', 'none', 'manipulation', 'pan-y', 'pan-x pan-y pinch-zoom'],
  },
  resize: { values: ['none', 'vertical', 'inline'] },
  appearance: { values: ['none', 'auto', 'textfield', 'menulist-button'] },
  accentColor: { values: ['auto'], tokens: ['colors'] },
  colorScheme: { values: ['normal', 'light dark', 'only light'] },
  forcedColorAdjust: { values: ['auto', 'none'] },
  fieldSizing: { values: ['fixed', 'content'] },
};
const ROWS = Object.keys(APPROVED);
const BASE = {
  systemId: 'ce053',
  tokens: {
    colors: {
      c: { value: '#123456', visibility: 'public' },
      d: { value: '#654321', visibility: 'public' },
    },
  },
  themes: { other: { tokens: { colors: { c: { value: '#abcdef' } } } } },
  conditions: {
    off: ':disabled',
    readonly: ':read-only',
    hover: ':hover',
    wide: '@media (min-width: 700px)',
  },
};
const definition = {
  ...BASE,
  propertyDomains: {
    ...APPROVED,
    userSelect: { values: ['none', 'text', 'all', 'auto'] },
    pointerEvents: { values: ['none', 'auto'] },
  },
};
const system = compiler.buildDesignSystem(definition);
const unapproved = compiler.buildDesignSystem(BASE);
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

function compile(namespaces, options, design = system) {
  return compiler.compileStyles({
    registry: design.registry,
    varsByToken: design.varsByToken,
    namespaces,
    options,
  });
}
const bare = (css) => css.replace(/\.x[a-z0-9]+/g, '&');
const rules = (style, options, design) =>
  Object.values(compile({ n: style }, options, design).injected).map((rule) => [
    rule.priority,
    bare(rule.ltr),
    rule.rtl == null ? null : bare(rule.rtl),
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
  diagnostics.map(({ code, rule, context }) => [code, rule, context.property]);

describe('accepted', () => {
  const each = Object.entries(definition.propertyDomains).flatMap(
    ([property, { values }]) => values.map((value) => [property, value]),
  );

  test.each(each)(
    '%s: %j is one rule in the three modes',
    (property, value) => {
      const css = property.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
      for (const styleResolution of MODES) {
        expect(rules({ [property]: value }, { styleResolution })).toEqual([
          [3000, `&{${css}:${value}}`, null],
        ]);
      }
    },
  );

  test('original requests: cursor, and userSelect text, under conditions', () => {
    const css = rules({
      cursor: { default: 'pointer', off: 'not-allowed' },
      userSelect: { default: 'none', wide: 'text' },
    }).map(([, text]) => text);
    expect(css).toHaveLength(4);
    expect(css).toEqual(
      expect.arrayContaining([
        '&{cursor:pointer}',
        '&{user-select:none}',
        '@media (min-width: 700px){&&{user-select:text}}',
      ]),
    );
    expect(css.join(' ')).toContain(':disabled{cursor:not-allowed}');
  });

  test('every selector branch and layer keeps its own rule', () => {
    const branches = {
      list: ':hover, :active',
      not: ':not(:disabled)',
      grid: '@supports (display: grid)',
      before: '::before',
    };
    const design = compiler.buildDesignSystem({
      ...definition,
      conditions: branches,
    });
    const style = {
      cursor: {
        default: 'default',
        list: 'grab',
        not: 'pointer',
        grid: 'text',
        before: 'not-allowed',
      },
      userSelect: { list: { grid: 'all' } },
    };
    for (const styleResolution of MODES) {
      const { injected } = compile({ n: style }, { styleResolution }, design);
      expect(Object.keys(injected).length).toBeGreaterThanOrEqual(6);
      for (const useLayers of [false, true]) {
        const sheet = compiler.processStylexRules(
          Object.entries(injected).map(([key, rule]) => [
            key,
            rule,
            rule.priority,
          ]),
          { useLayers },
        );
        for (const text of [
          'cursor:default',
          'cursor:grab',
          'cursor:pointer',
          'cursor:text',
          '::before{cursor:not-allowed}',
          '-webkit-user-select:all;user-select:all',
          '@supports (display: grid)',
        ]) {
          expect(sheet).toContain(text);
        }
        expect(sheet.includes('@layer')).toBe(useLayers);
      }
    }
  });

  test('the published sheet writes the vendor form of user-select itself', () => {
    const { injected } = compile({ n: { userSelect: 'text' } });
    const sheet = compiler.processStylexRules(
      Object.entries(injected).map(([key, rule]) => [key, rule, rule.priority]),
      { useLayers: false },
    );
    expect(sheet).toContain('-webkit-user-select:text;user-select:text');
    for (const key of ['WebkitUserSelect', 'WebkitAppearance']) {
      expect(facts(refusals(() => compile({ n: { [key]: 'none' } })))).toEqual([
        ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.deprecated', key],
      ]);
    }
  });

  test('recipes and slot recipes lower the same classes as pages', () => {
    const design = compiler.buildDesignSystem({
      ...definition,
      recipes: {
        field: {
          base: { cursor: 'text', userSelect: 'text' },
          variants: {
            state: { off: { cursor: 'not-allowed', pointerEvents: 'none' } },
          },
        },
        card: {
          slots: ['title'],
          base: { title: { resize: 'vertical', appearance: 'none' } },
        },
      },
    });
    const published = Object.values(design.injected).map((rule) => rule.ltr);
    const own = compile({
      a: { cursor: 'text', userSelect: 'text' },
      b: { cursor: 'not-allowed', pointerEvents: 'none' },
      c: { resize: 'vertical', appearance: 'none' },
    });
    for (const rule of Object.values(own.injected)) {
      expect(published).toContain(rule.ltr);
    }
  });

  test('a later reference replaces an earlier one, and a theme its color', () => {
    const { compiled, injected } = compile({
      a: { cursor: 'pointer', accentColor: token('colors.c') },
      b: { cursor: 'default', accentColor: 'auto' },
    });
    const ref = (name) =>
      JSON.parse(JSON.stringify(toStyleRef(compiled[name], 'ce053')));
    const kept = props(ref('a'), ref('b'))
      .className.split(' ')
      .map((name) => bare(injected[name].ltr))
      .sort();
    expect(kept).toEqual(['&{accent-color:auto}', '&{cursor:default}']);
    expect(system.renderCss()).toContain('#abcdef');
  });
});

describe('refusals', () => {
  test.each(ROWS)(
    '%s is no vocabulary until the definition approves it',
    (property) => {
      const [value] = APPROVED[property].values;
      for (const styleResolution of MODES) {
        expect(
          facts(
            refusals(() =>
              compile(
                { n: { [property]: value } },
                { styleResolution },
                unapproved,
              ),
            ),
          ),
        ).toEqual([
          [
            'PMS_UNSUPPORTED_PROPERTY',
            'supported-properties.not-admitted',
            property,
          ],
        ]);
      }
      expect(
        unapproved.snapshot.tooling.manifest.properties.byProperty,
      ).not.toHaveProperty(property);
      expect(
        compiler.generateDesignSystemDeclarations(unapproved.snapshot),
      ).not.toContain(property);
    },
  );

  test.each([
    ['cursor', 'hand', 'grammar-unsupported'],
    ['cursor', 'Pointer', 'non-canonical'],
    // An image needs an asset (CE-09): a URL is not safe text here.
    ['cursor', 'url(a.png), auto', 'unsafe-text'],
    ['touchAction', 'pan-x pan-left', 'grammar-mismatch'],
    ['touchAction', 'pan-y pan-x', 'grammar-mismatch'],
    ['touchAction', 'none pan-y', 'grammar-mismatch'],
    ['touchAction', 'pinch-zoom pinch-zoom', 'grammar-mismatch'],
    ['resize', 'auto', 'grammar-mismatch'],
    ['appearance', 'button', 'grammar-unsupported'],
    ['appearance', 'base-select', 'grammar-unsupported'],
    ['colorScheme', 'sepia', 'grammar-unsupported'],
    ['forcedColorAdjust', 'preserve-parent-color', 'grammar-mismatch'],
    ['fieldSizing', 'auto', 'grammar-mismatch'],
    ['accentColor', 'red', 'grammar-unsupported'],
    ['WebkitAppRegion', 'auto', 'grammar-mismatch'],
    ['WebkitFontSmoothing', 'grayscale', 'grammar-mismatch'],
  ])('a definition cannot approve %s: %j', (property, value, rule) => {
    const diagnostics = refusals(() =>
      compiler.buildDesignSystem({
        ...BASE,
        propertyDomains: { [property]: { values: [value] } },
      }),
    );
    expect(facts(diagnostics)).toEqual([
      ['PMS_INVALID_PROPERTY_DOMAIN', `property-domains.${rule}`, property],
    ]);
  });

  test.each(['WebkitUserDrag'])('%s stays recognition-only', (property) => {
    expect(
      facts(
        refusals(() =>
          compiler.buildDesignSystem({
            ...BASE,
            propertyDomains: { [property]: { values: ['auto'] } },
          }),
        ),
      ),
    ).toEqual([
      [
        'PMS_INVALID_PROPERTY_DOMAIN',
        'property-domains.platform-extension',
        property,
      ],
    ]);
  });

  test.each([
    ['cursor', 'wait'],
    ['touchAction', 'pan-x'],
    ['resize', 'both'],
    ['userSelect', 'contain'],
    ['accentColor', 'transparent'],
  ])('a page cannot write %s: %j', (property, value) => {
    expect(
      refusals(() => compile({ n: { [property]: value } })).map((d) => [
        d.code,
        d.context.property,
        d.context.reason,
      ]),
    ).toEqual([['PMS_FORBIDDEN_VALUE', property, 'not-in-domain']]);
  });

  test('a refusal in a page is located at the value', () => {
    const project = openProject('valid');
    const filename = project.src('src', 'controls.js');
    fs.writeFileSync(
      filename,
      [
        "import { create } from '../generated/design.pandamstyle';",
        'export const s = create({ n: {',
        "  cursor: 'wait',",
        "  WebkitAppRegion: 'drag',",
        '} });',
      ].join('\n'),
    );
    const found = refusals(() => project.full()).filter(
      (d) => d.location?.file === filename,
    );
    expect(
      found.map((d) => [d.code, d.rule, d.location.line, d.location.column]),
    ).toEqual([
      ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.not-admitted', 3, 11],
      [
        'PMS_UNSUPPORTED_PROPERTY',
        'supported-properties.platform-extension',
        4,
        20,
      ],
    ]);
  });
});

// A class rule over every approvable value of the new rows: which of them the
// default targets refuse (design note ce-05.3).
test('the default targets refuse only field-sizing and the one-way pans', () => {
  const { record } = targets.resolveTargets({
    profiles: ['pandamstyle:default@1'],
  });
  const refused = ROWS.flatMap((property) => {
    const css = property.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
    return compiler
      .descriptorOf(property)
      .standard.values.filter(
        (value) =>
          targets.evaluateTargets({
            resolution: record,
            sources: [
              {
                owner: { role: 'page', file: 'a' },
                css: `.x{${css}:${value}}`,
              },
            ],
          }).errors.length > 0,
      )
      .map((value) => `${property} ${value}`);
  });
  const oneWay = refused.filter((one) => /pan-(left|right|up|down)/.test(one));
  expect(oneWay).toHaveLength(24);
  expect(refused.filter((one) => !oneWay.includes(one))).toEqual([
    'fieldSizing fixed',
    'fieldSizing content',
  ]);
});

describe.each([
  ['WebkitAppRegion', '-webkit-app-region', ['drag', 'no-drag']],
  // CE-14.1.
  [
    'WebkitFontSmoothing',
    '-webkit-font-smoothing',
    ['antialiased', 'auto', 'none', 'subpixel-antialiased'],
  ],
])('%s belongs to the qualified Electron profile', (property, css, values) => {
  const APPROVAL = { [property]: { values } };
  const electron = 'pandamstyle:electron@1';
  const desktop = { desktop: { query: 'electron 44.7', platform: 'electron' } };
  const build = (config) =>
    compiler.buildDesignSystem(
      { ...BASE, propertyDomains: APPROVAL },
      {},
      config === null ? {} : { targets: targets.resolveTargets(config).record },
    );

  test.each([
    ['without a target record', null, ['pandamstyle:default@1']],
    ['advisory (no targets)', undefined, ['pandamstyle:default@1']],
    [
      'the default profile',
      { profiles: ['pandamstyle:default@1'] },
      ['pandamstyle:default@1'],
    ],
    [
      'Electron and a web profile',
      { profiles: [electron, 'pandamstyle:ios-safari@1'] },
      ['pandamstyle:ios-safari@1'],
    ],
    [
      'a project profile that only announces the platform',
      { profiles: ['project:desktop'], define: desktop },
      ['project:desktop'],
    ],
  ])('refused %s', (_, config, profiles) => {
    const diagnostics = refusals(() => build(config));
    expect(
      diagnostics.map((d) => [
        d.code,
        d.rule,
        d.context.property,
        d.context.feature,
        d.context.profile,
      ]),
    ).toEqual(
      profiles.map((profile) => [
        'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
        'targets.capability.required',
        property,
        `platform:electron/${css}`,
        profile,
      ]),
    );
  });

  test('the refusal says what to change, not to declare an enhancement', () => {
    const [first] = refusals(() => build(undefined));
    expect(first.repair).toMatchObject({
      kind: 'edit-design-system-definition',
      expected: { profile: electron },
    });
  });

  test('admitted under it, without a target finding', () => {
    const design = build({ profiles: [electron] });
    expect(
      design.snapshot.tooling.manifest.properties.byProperty[property],
    ).toMatchObject({ values, origin: 'approved' });
    expect(
      compiler.generateDesignSystemDeclarations(design.snapshot),
    ).toContain(
      `readonly "${property}": ${values.map((v) => `"${v}"`).join(' | ')};`,
    );
    const { injected } = compile(
      { n: { [property]: values[0] } },
      undefined,
      design,
    );
    expect(Object.values(injected).map((r) => bare(r.ltr))).toEqual([
      `&{${css}:${values[0]}}`,
    ]);
    expect(
      targets.evaluateTargets({
        resolution: targets.resolveTargets({ profiles: [electron] }).record,
        sources: Object.values(injected).map((r) => ({
          owner: { role: 'page', file: 'a' },
          css: r.ltr,
        })),
      }).errors,
    ).toEqual([]);
  });

  test('the project session and the full build refuse and admit alike', () => {
    const h = openProject('valid');
    const text = fs
      .readFileSync(h.sharedDefinitionPath, 'utf8')
      .replace(
        "systemId: 'conformance@0.1',",
        `systemId: 'conformance@0.1',\n  propertyDomains: { ${property}: { values: ['${values[0]}'] } },`,
      );
    fs.writeFileSync(h.sharedDefinitionPath, text);
    const refused = ['PMS_TARGET_CAPABILITY_INCOMPATIBLE'];
    expect(
      refusals(() => {
        h.reloadDefinition();
        h.full();
      }).map((d) => d.code),
    ).toEqual(refused);
    h.session.applyChanges({ definition: h.reloadDefinition() });
    expect(h.session.validate().diagnostics.map((d) => d.code)).toEqual(
      refused,
    );
    const config = { profiles: [electron] };
    h.setBuildOption('targets', config);
    h.session.applyChanges({
      definition: h.reloadDefinition(),
      config: { targets: config },
    });
    expect(h.session.validate().ok).toBe(true);
    expect(() => h.full()).not.toThrow();
  });
});
