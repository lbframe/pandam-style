/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const { loadCompiler, makeCounter } = require('./session-helpers');
const {
  definitionWith,
  emptyMutation,
  openAgentProject,
} = require('./agent-helpers');
const { props } = require('../../../core/src/index.js');

const compiler = loadCompiler();
const { token } = compiler;
const ref = (id) => ['$resource', id];
const hidden = 'hiddenResourceSentinel';
const shadow = [
  { x: 0, y: token('spacing.offset'), color: token('colors.accent') },
  { x: 0, y: 0, color: token('colors.base'), inset: true },
];
const gradient = [
  {
    direction: 'to left',
    colors: [token('colors.accent'), token('colors.base')],
  },
  { colors: [token('colors.base'), token('colors.accent')] },
];
const border = [
  {
    borderWidth: token('borderWidths.line'),
    borderStyle: 'solid',
    borderColor: token('colors.accent'),
  },
];
const font = [
  { fontFamily: token('fontFamilies.body'), fontSize: token('fontSizes.body') },
];
const animation = [
  { animationDuration: token('durations.slow'), animationName: ref('fade') },
];
const direct = {
  boxShadow: shadow,
  backgroundImage: gradient,
  border,
  font,
  animation,
};
const named = {
  boxShadow: ref('shadowAlias'),
  backgroundImage: ref('gradient'),
  border: ref('border'),
  font: ref('font'),
  animation: ref('animation'),
};
const definition = {
  systemId: 'resources-test',
  tokens: {
    colors: { accent: { value: '#123456' }, base: { value: '#abcdef' } },
    spacing: { offset: { value: '4px' } },
    shadows: { old: { value: '0 1px 2px #123456' } },
    borderWidths: { line: { value: '2px' } },
    fontFamilies: { body: { value: 'serif' } },
    fontSizes: { body: { value: '20px' } },
    durations: { slow: { value: '1s' } },
  },
  themes: { dark: { tokens: { colors: { accent: { value: '#123' } } } } },
  conditions: {
    wide: '@supports (display: grid)',
    state: ':not([data-off]), [data-show]::before',
  },
  resources: {
    shadow: { kind: 'shadow', value: shadow },
    shadowAlias: { kind: 'shadow', value: ref('shadow') },
    gradient: { kind: 'gradient', value: gradient },
    border: { kind: 'border', value: border },
    font: { kind: 'font', value: font },
    fade: {
      kind: 'keyframes',
      value: { from: { opacity: 0 }, to: { opacity: 1 } },
    },
    animation: { kind: 'animation', value: animation },
    panel: { kind: 'declarations', value: named },
    [hidden]: {
      kind: 'declarations',
      visibility: 'private',
      value: { opacity: 0.5 },
    },
  },
};

test.each([
  ['rgb(18, 52, 86)', null],
  ['#123 #456', 'single-color-required'],
  ['inherit', 'single-color-required'],
])('resource layer checks the resolved theme color %s', (value, reason) => {
  const themed = {
    ...definition,
    themes: { dark: { tokens: { colors: { accent: { value } } } } },
  };
  if (reason == null) {
    expect(
      compiler
        .buildDesignSystem(themed)
        .create({ n: { boxShadow: ref('shadow') } }).injected,
    ).not.toEqual({});
  } else {
    expect(refused(() => compiler.buildDesignSystem(themed))).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      context: { reason },
    });
  }
});

test('a null in a keyframe is refused at its property', () => {
  for (const [property, frames, at] of [
    ['color', { from: { color: null }, to: { color: 'red' } }, 'from'],
    ['opacity', { from: { opacity: 0 }, to: { opacity: null } }, 'to'],
  ])
    expect(
      refused(() =>
        compiler.buildDesignSystem({
          ...definition,
          resources: { fade: { kind: 'keyframes', value: frames } },
        }),
      ),
    ).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      message: expect.stringContaining(`null, at ${at}.${property} of`),
      context: {
        reason: 'null-value',
        property,
        path: [0, 'value', at, property],
      },
    });
});

function refused(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics != null) return error.diagnostics[0];
    throw error;
  }
  throw new Error('Expected resource validation to refuse the declaration.');
}

test('named forms and declaration sets share direct CSS, rules, resets and composition', () => {
  const system = compiler.buildDesignSystem(definition);
  const qualified = (value) => ({ _wide: { _state: value } });
  const a = system.create({ sample: qualified(direct) });
  const b = system.create({ sample: qualified({ $use: ref('panel') }) });
  const override = system.create({
    override: qualified({ borderLeftColor: token('colors.base') }),
  }).compiled.override;
  expect(b).toEqual(a);
  for (const compose of [
    (style) => [style, override],
    (style) => [override, style],
  ]) {
    expect(
      system.props(system.themes.dark, ...compose(b.compiled.sample)),
    ).toEqual(system.props(system.themes.dark, ...compose(a.compiled.sample)));
  }
  const css = system.renderCss();
  expect(css).toContain('@keyframes pms-kf-');
  expect(css).toContain('animation-timeline:initial');
  expect(css).toContain('border-image-source:initial');
  expect(css).toContain('font-kerning:initial');
  expect(css).toContain('linear-gradient(to left');
  expect(css).toMatch(/@supports .*:not\(\[data-off\]\)/);
  expect(css).toMatch(/@supports .*\[data-show\]::before/);
  expect(
    system.snapshot.registry.resourceGraph.nodes.shadow.dependencies,
  ).toContainEqual({
    kind: 'theme',
    id: 'dark',
    tokenId: 'colors.accent',
    path: ['0', 'color'],
  });
  expect(
    system.snapshot.registry.resourceGraph.nodes.panel.dependencies.some(
      ({ id }) => id === 'shadowAlias',
    ),
  ).toBe(true);
});

test.each([
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
])(
  '%s keeps scalar output and uses the direct verdict for named composites',
  (styleResolution) => {
    const { resources: _resources, ...scalar } = definition;
    const base = compiler.buildDesignSystem(scalar, { styleResolution });
    const system = compiler.buildDesignSystem(definition, { styleResolution });
    const value = {
      boxShadow: token('shadows.old'),
      fontFamily: token('fontFamilies.body'),
      animationDuration: token('durations.slow'),
    };
    expect(system.create({ value })).toEqual(base.create({ value }));
    expect(system.create({ value: { boxShadow: named.boxShadow } })).toEqual(
      system.create({ value: { boxShadow: direct.boxShadow } }),
    );
    if (styleResolution === 'property-specificity') {
      expect(system.create({ value: named })).toEqual(
        system.create({ value: direct }),
      );
    } else {
      for (const property of ['border', 'font', 'animation']) {
        const run = (value) => system.create({ value: { [property]: value } });
        expect(refused(() => run(named[property]))).toEqual(
          refused(() => run(direct[property])),
        );
      }
    }
  },
);

test.each([
  ['PMS_MISSING_RESOURCE', ref('missing'), 'shadow', ['1']],
  ['PMS_RESOURCE_KIND', ref('fade'), 'shadow', ['1']],
  [
    'PMS_PRIVATE_RESOURCE',
    { $use: ref(hidden) },
    'declarations',
    ['$use', '1'],
  ],
  ['PMS_RESOURCE_CYCLE', { $use: ref('probe') }, 'declarations', ['$use', '1']],
  [
    'PMS_RESOURCE_KIND',
    [{ x: token('colors.base'), y: 0, color: token('colors.accent') }],
    'shadow',
    ['boxShadow', '0', 'x'],
  ],
])(
  '%s is located in a declaration or reference edge',
  (code, value, kind, path) => {
    const fault = refused(() =>
      compiler.buildDesignSystem({
        ...definition,
        resources: { ...definition.resources, probe: { kind, value } },
      }),
    );
    expect(fault).toMatchObject({
      code,
      rule: 'definition.resources',
      context: { resource: 'probe' },
    });
    expect(fault.context.path.slice(-path.length)).toEqual(path);
    if (code === 'PMS_RESOURCE_CYCLE')
      expect(fault.context.cycle).toEqual(['probe', 'probe']);
    expect(JSON.stringify(fault)).not.toContain(hidden);
  },
);

test('public recipes can use private implementation resources through a slot without publishing their definitions', () => {
  const system = compiler.buildDesignSystem(
    {
      ...definition,
      recipes: {
        card: {
          slots: ['root', 'content'],
          base: {
            root: { $use: ref(hidden) },
            content: { $use: ref('panel') },
          },
        },
      },
    },
    {},
    { targets: compiler.targets.resolveTargets().record },
  );
  expect(system.manifest.resources.panel.kind).toBe('declarations');
  expect(system.manifest.resources[hidden]).toBeUndefined();
  expect(
    compiler.generateDesignSystemModule({ designSystem: system }),
  ).not.toContain(hidden);
  expect(
    compiler.generateDesignSystemDeclarations(system.snapshot),
  ).not.toContain(hidden);
  expect(props(system.recipes.card({}).root)).toHaveProperty('className');
  expect(
    system.snapshot.targetFacts.features.map(({ feature }) => feature),
  ).toEqual(
    expect.arrayContaining([
      'property:background-image',
      'property:animation-name',
      'function:linear-gradient',
    ]),
  );
});

test('generated declaration types accept applicable public resources and reject unapproved selections', () => {
  const system = compiler.buildDesignSystem(definition);
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-resource-types-'));
  try {
    fs.symlinkSync(
      path.resolve(__dirname, '../../../../node_modules'),
      path.join(fixture, 'node_modules'),
      'dir',
    );
    fs.writeFileSync(
      path.join(fixture, 'design.d.ts'),
      compiler.generateDesignSystemDeclarations(system.snapshot),
    );
    const source = path.join(fixture, 'page.ts');
    fs.writeFileSync(
      source,
      [
        "import { create, token } from './design';",
        "create({ panel: { $use: ['$resource', 'panel'], boxShadow: ['$resource', 'shadow'] } });",
        "create({ panel: { backgroundImage: [{ colors: [token('colors.accent'), token('colors.base')] }] } });",
        "create({ panel: { animation: [{ animationDuration: token('durations.slow'), animationName: ['$resource', 'fade'] }] } });",
        "create({ panel: { animationName: ['$resource', 'fade'] } });",
        '// @ts-expect-error a literal names no keyframes rule',
        "create({ panel: { animationName: 'spin' } });",
        '// @ts-expect-error shadow is a box-shadow resource',
        "create({ panel: { border: ['$resource', 'shadow'] } });",
        '// @ts-expect-error private resources are absent from the declaration set type',
        `create({ panel: { $use: ['$resource', '${hidden}'] } });`,
        '// @ts-expect-error the gradient grammar is structured',
        "create({ panel: { backgroundImage: 'linear-gradient(red, blue)' } });",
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
});

test('the Project Service and consult surfaces redact private resource names and revalidate only affected references', async () => {
  const input = (base) => {
    base.resources = {
      chosen: { kind: 'declarations', value: ref('choiceBody') },
      choiceBody: { kind: 'declarations', value: { opacity: 0.5 } },
      [hidden]: {
        kind: 'declarations',
        visibility: 'private',
        value: { opacity: 0.25 },
      },
    };
    return base;
  };
  const { openProject } = require('./session-helpers');
  const base = openProject('valid');
  const project = await openAgentProject('valid', {
    definition: definitionWith(base, input),
  });
  try {
    const header =
      "import { create } from '../generated/design.pandamstyle';\n";
    const page = 'src/resource.js';
    const use = (id) =>
      `${header}export const style = create({ root: { $use: ['$resource', '${id}'] } });`;
    fs.writeFileSync(project.fixture.src(page), use('chosen'));
    await project.session.applyChanges(emptyMutation(await project.revision()));
    expect((await project.session.validate(await project.revision())).ok).toBe(
      true,
    );
    await project.session.compile(await project.revision());
    const css = () =>
      fs.readFileSync(path.join(project.fixture.outDir, 'styles.css'), 'utf8');
    const before = css();
    const next = input(project.definition());
    next.resources.choiceBody.value.opacity = 0.75;
    const collector = makeCounter();
    const dispose = compiler.installPerfCollector(collector);
    try {
      await project.session.applyChanges({
        ...emptyMutation(await project.revision()),
        definition: next,
      });
      expect(
        (await project.session.validate(await project.revision())).ok,
      ).toBe(true);
      await project.session.compile(await project.revision());
    } finally {
      dispose();
    }
    expect(collector.counts.resource_semantic_units).toBe(3);
    const incremental = css();
    expect(incremental).not.toEqual(before);
    const cleanFixture = openProject('valid');
    fs.writeFileSync(cleanFixture.src(page), use('chosen'));
    const fresh = cleanFixture.openPublicSession({ definition: next });
    try {
      const current = await fresh.initialize();
      expect((await fresh.validate(current.revision)).ok).toBe(true);
      await fresh.compile(current.revision);
      expect(
        fs.readFileSync(path.join(cleanFixture.outDir, 'styles.css'), 'utf8'),
      ).toEqual(incremental);
    } finally {
      await fresh.close();
    }
    fs.writeFileSync(project.fixture.src(page), use(hidden));
    await project.session.applyChanges(emptyMutation(await project.revision()));
    const rev = await project.revision();
    const verdict = await project.session.validate(rev);
    expect(verdict.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'PMS_MISSING_RESOURCE',
        location: expect.objectContaining({
          line: 2,
          column:
            use(hidden)
              .split('\n')[1]
              .indexOf("'" + hidden) + 1,
        }),
      }),
    );
    for (const [operation, args] of [
      [
        'context',
        {
          task: { objective: { text: 'resource' } },
          budget: { bytes: 100000 },
        },
      ],
      ['query', { text: 'resource' }],
    ]) {
      const response = await project.dispatch(operation, { rev, ...args });
      expect({
        operation,
        outcome: response.outcome,
        errors: response.diagnostics.map(({ context }) => context),
      }).toMatchObject({ outcome: 'success' });
      expect(JSON.stringify(response)).not.toContain(hidden);
    }
    // The page gets back the name it wrote: a missing one has the same answer.
    fs.writeFileSync(project.fixture.src(page), use('absentName'));
    await project.session.applyChanges(emptyMutation(rev));
    const absent = await project.session.validate(await project.revision());
    expect(absent.diagnostics).toHaveLength(1);
    expect(
      JSON.stringify(absent.diagnostics).replaceAll('absentName', hidden),
    ).toBe(JSON.stringify(verdict.diagnostics));
  } finally {
    await project.close();
  }
});

test('144 compiler and plain CSS comparisons in Chromium', () => {
  const system = compiler.buildDesignSystem(definition);
  const qualify = (style) => ({ _wide: { _state: style } });
  const styled = system.create({
    panel: qualify({ $use: ref('panel') }),
    override: qualify({ borderLeftColor: token('colors.base') }),
    logical: qualify({ paddingInlineStart: token('spacing.offset') }),
  }).compiled;
  const rows = [];
  for (const dir of ['ltr', 'rtl']) {
    for (const writing of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      for (const theme of ['base', 'dark']) {
        for (const order of [
          [styled.panel, styled.override],
          [styled.override, styled.panel],
        ]) {
          for (const layer of ['unlayered', 'layered', 'important']) {
            rows.push({
              dir,
              writing,
              theme,
              layer,
              className: system.props(
                system.themes[theme],
                ...order,
                styled.logical,
              ).className,
            });
          }
        }
      }
    }
  }
  const html = `<!doctype html><title>pending</title><style></style><section><div id=pms></div><div id=plain></div></section>
<script>window.addEventListener('error', event => { document.title = JSON.stringify([event.message]); });</script><script>
const compiledNode=document.getElementById('pms');
const plainNode=document.getElementById('plain');
const rows=${JSON.stringify(rows)};
const emitted=${JSON.stringify(system.renderCss())};
const keyframes=${JSON.stringify(system.snapshot.registry.resourceGraph.nodes.fade.cssName)};
const fields=['boxShadow','backgroundImage','borderTopWidth','borderTopColor','borderLeftColor','borderImageSource','fontFamily','fontSize','fontKerning','animationName','animationDuration','animationTimeline','paddingTop','paddingLeft','paddingRight','paddingBottom'];
const differences=rows.flatMap(({dir,writing,theme,layer,className},index)=>{
  document.querySelector('section').dir=dir;
  document.querySelector('section').style.writingMode=writing;
  compiledNode.className=className;
  for (const el of [compiledNode,plainNode]) {
    el.toggleAttribute('data-off',index%2===0);
    el.toggleAttribute('data-show',index%3!==0);
  }
  const color=theme==='dark'?'#123':'#123456';
  const plainCSS='@supports (display:grid){#plain:not([data-off]),#plain[data-show]::before{box-shadow:0 4px 0 0 '+color+',inset 0 0 0 0 #abcdef;background-image:linear-gradient(to left,'+color+',#abcdef),linear-gradient(#abcdef,'+color+');border:2px solid '+color+';border-left-color:#abcdef;font:20px serif;animation:'+keyframes+' 1s;padding-inline-start:4px}}';
  const seed='div::before{content:" "}div,div::before{border-image-source:linear-gradient(red,blue);font-kerning:none;animation-timeline:scroll()}';
  const both=emitted+plainCSS;
  document.querySelector('style').textContent=layer==='unlayered'?seed+both:layer==='layered'?'@layer seed,pms;@layer seed{'+seed+'}@layer pms{'+both+'}':'div{border-left-color:red!important}'+seed+both;
  return [null,'::before'].flatMap(pseudo=>{
    const a=getComputedStyle(compiledNode,pseudo),b=getComputedStyle(plainNode,pseudo);
    return fields.filter(key=>a[key]!==b[key]).map(key=>[index,pseudo,key,a[key],b[key]]);
  });
});
document.title=JSON.stringify(differences);
</script>`;
  const profile = fs.mkdtempSync(
    path.join(os.tmpdir(), 'pms-resource-browser-'),
  );
  try {
    const file = path.join(profile, 'comparisons.html');
    fs.writeFileSync(file, html);
    const child = spawnSync(
      process.env.PMS_CHROMIUM ?? 'chromium',
      [
        '--headless',
        '--disable-gpu',
        '--dump-dom',
        `--user-data-dir=${profile}`,
        pathToFileURL(file).href,
      ],
      { encoding: 'utf8', timeout: 30000 },
    );
    if (child.status !== 0)
      throw new Error(child.stderr || String(child.error));
    expect(rows).toHaveLength(72);
    const report = child.stdout.match(/<title>(.*?)<\/title>/s)?.[1];
    if (report == null)
      throw new Error(child.stdout.slice(0, 500) || child.stderr.slice(0, 500));
    expect(JSON.parse(report)).toEqual([]);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}, 35000);
