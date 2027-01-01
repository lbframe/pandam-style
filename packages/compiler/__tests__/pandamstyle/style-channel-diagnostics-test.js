/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compiler, emptyMutation, request } = require('./agent-helpers');

const header =
  "import { create, patterns, props, themes, token } from '../generated/design.pandamstyle';\n";
const conditionCode = 'PMS_UNKNOWN_CONDITION';
const channelCode = 'PMS_FORBIDDEN_STYLE_CHANNEL';
const spreadCode = 'PMS_UNVERIFIED_JSX_SPREAD';

async function withPage(text, run, options = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-sd-'));
  const root = path.join(scratch, 'project');
  const definition = {
    systemId: 'style-probe',
    tokens: {},
    conditions: { hover: ':hover' },
    ...options.definition,
  };
  let session;
  let bridge;
  let workspace;
  try {
    const src = path.join(root, 'src');
    const file = path.join(src, 'probe.jsx');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(file, header + text);
    options.prepare?.(root);
    session = compiler.createPublicProjectSession({
      projectId: 'style-diagnostic',
      rootDir: root,
      roots: [src],
      outDir: path.join(root, 'generated'),
      targets: options.targets,
      definition,
    });
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
    });
    const capability = binding.mintCapability({ grants: ['consult'] });
    const dispatch = (name, input, view = 'compact') =>
      binding.dispatch(request(name, input, { view }), { capability });
    let remote;
    if (options.bridge) {
      const runtimeDir = path.join(scratch, 'rt');
      bridge = await compiler.startOwnerBridge({
        session,
        host: 'test',
        runtimeDir,
      });
      expect(bridge.started).toBe(true);
      workspace = compiler.createWorkspaceBinding({
        projectDir: root,
        runtimeDir,
      });
      const capability = workspace.mintCapability({ grants: ['consult'] });
      remote = (name, input, view = 'compact') =>
        workspace.dispatch(request(name, input, { view }), { capability });
      expect(
        (await remote('session.attach', { protocolVersions: [1] })).outcome,
      ).toBe('success');
    }
    const revision = async () =>
      (await dispatch('session.status', {}, 'detail')).identities.revision;
    return await run({
      root,
      readArtifact: async () =>
        session.readArtifact(await revision(), 'src/probe.jsx'),
      dispatch,
      remote,
      revision,
      async check(view = 'detail') {
        return dispatch('check', { rev: await revision() }, view);
      },
      async edit(next) {
        fs.writeFileSync(file, header + next);
        await session.applyChanges(emptyMutation(await revision()));
      },
      async declare(conditions) {
        await session.applyChanges({
          ...emptyMutation(await revision()),
          definition: { ...definition, conditions },
        });
      },
      async approve(approvedStylesheets) {
        await session.applyChanges({
          ...emptyMutation(await revision()),
          definition: { ...definition, approvedStylesheets },
        });
      },
    });
  } finally {
    try {
      await workspace?.dispose();
    } finally {
      try {
        await bridge?.close();
      } finally {
        try {
          await session?.close();
        } finally {
          fs.rmSync(scratch, { force: true, recursive: true });
        }
      }
    }
  }
}

function expectPageSite(record, anchor, source = {}) {
  expect(record).toMatchObject({
    source: {
      file: 'src/probe.jsx',
      line: expect.any(Number),
      column: expect.any(Number),
      label: null,
      ...source,
    },
    role: 'page',
    coverage: { analysed: true, failed: true, origin: 'root' },
    identity: {
      anchor,
      scope: { kind: 'file', file: 'src/probe.jsx' },
      sourceDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
    },
    autofix: null,
    relations: [],
  });
}

async function parity(project) {
  const compact = await project.check('compact');
  const detail = await project.check('detail');
  expect(compact.outcome).toBe('constraint-violation');
  expect(detail.outcome).toBe(compact.outcome);
  const projectDocument = (document, limit) => ({
    ...document,
    diagnostics: document.diagnostics.map((diagnostic) => {
      const { limit: bound, ...candidatesQuery } = diagnostic.candidatesQuery;
      if (bound != null) expect(bound).toBe(limit);
      return { ...diagnostic, candidatesQuery };
    }),
  });
  expect(projectDocument(compact.result.document, 8)).toEqual(
    projectDocument(detail.result.document, 32),
  );
  expect(detail.result.document).toMatchObject({
    ok: false,
    completeness: { status: 'complete' },
  });
  return detail.result.document.diagnostics;
}

test.each([
  [
    'style',
    'export const page = <div style={{ color: "red" }} />;',
    'coverage',
    { attribute: 'style' },
    'position',
  ],
  [
    'raw className',
    'export const page = <div className="raw" />;',
    'coverage',
    { attribute: 'className' },
    'position',
  ],
  [
    'side-effect import',
    "import './bad.css';",
    'imports',
    { source: './bad.css', form: 'import' },
    'position',
  ],
  [
    'bound import',
    "import styles from './bad.module.css';",
    'imports',
    { source: './bad.module.css', form: 'import' },
    'structural',
  ],
  [
    'dynamic import',
    "export const load = () => import('./bad.css');",
    'imports',
    { source: './bad.css', form: 'import()' },
    'position',
  ],
  [
    'unbound require',
    "export const load = () => require('./bad.css');",
    'imports',
    { source: './bad.css', form: 'require()' },
    'position',
  ],
  [
    'query',
    "import css from './bad.css?inline';",
    'imports',
    { source: './bad.css?inline', form: 'import' },
    'structural',
  ],
  [
    're-export',
    "export * from './bad.css';",
    'imports',
    { source: './bad.css', form: 'export' },
    'position',
  ],
])(
  '%s exposes the forbidden channel without granting an edit',
  async (_title, text, phase, target, anchor) => {
    await withPage(text, async (project) => {
      const [diagnostic] = await parity(project);
      expectPageSite(diagnostic, anchor, { line: 2 });
      expect(diagnostic).toMatchObject({
        code: channelCode,
        rule: 'profile.closed.style-channel',
        phase,
        cause: {
          class: 'composition',
          confidence: 'established',
          exhaustive: false,
        },
        fixes: [
          {
            kind: 'remove-the-channel',
            applicability: 'placeholder',
            target,
            prerequisites: [],
            unavailable: null,
          },
        ],
        repair: { kind: 'remove-the-channel' },
        candidates: [],
        candidatesQuery: {},
        next: [{ step: 'edit-source' }],
      });
    });
  },
);

// #620: a bundler takes the query away, and loads the file before it.
describe('a request whose path is a stylesheet', () => {
  const forms = {
    import: (request) => `import '${request}';`,
    binding: (request) => `import css from '${request}'; export { css };`,
    'export *': (request) => `export * from '${request}';`,
    'export * as': (request) => `export * as css from '${request}';`,
    'export named': (request) => `export { default as css } from '${request}';`,
    'import()': (request) => `export const css = () => import('${request}');`,
    require: (request) => `export const css = () => require('${request}');`,
  };
  const codesOf = async (project, text) => {
    await project.edit(text);
    const { result } = await project.check();
    return result.document.diagnostics.map(({ code, target, context }) => [
      code,
      (target ?? context)?.source,
    ]);
  };

  test.each(Object.entries(forms))(
    'is refused with each query and fragment: %s',
    async (_form, write) => {
      await withPage('', async (project) => {
        for (const name of ['x.css', 'x.module.scss', 'x.less'])
          fs.writeFileSync(path.join(project.root, 'src', name), '');
        for (const request of [
          ...['', '?inline', '?url', '?raw', '?module', '?x', '?', '#x'].map(
            (end) => `./x.css${end}`,
          ),
          ...['./x.module.scss?inline', './x.less?a=b#c'],
          ...['pkg/x.css?inline', '@/x.css?raw', '#styles/x.css?url'],
          '!!raw-loader!./x.css?y',
          // Each extension that a host takes as a stylesheet, in capitals too.
          ...[
            'sass',
            'styl',
            'stylus',
            'pcss',
            'postcss',
            'sss',
            'CSS',
          ].flatMap((end) => [
            `./y.${end}`,
            `pkg/y.${end}`,
            `@/y.module.${end}?inline`,
          ]),
          './Y.Module.Scss',
          // The styles of another file.
          './x.vue?type=style&lang=scss',
        ])
          expect([request, await codesOf(project, write(request))]).toEqual([
            request,
            [[channelCode, request]],
          ]);
      });
    },
  );

  test.each(Object.entries(forms))(
    'is not one that only looks like it: %s',
    async (_form, write) => {
      await withPage('', async (project) => {
        for (const name of ['css.js', 'x.css.js'])
          fs.writeFileSync(
            path.join(project.root, 'src', name),
            'export default 1;\n',
          );
        for (const request of [
          './css',
          './x.css.js',
          'pkg/css?x',
          'pkg/x.css.js?x',
        ])
          expect([request, await codesOf(project, write(request))]).toEqual([
            request,
            [],
          ]);
        // The compiler does not resolve this one, as before: no style channel.
        for (const request of ['./css?x', './x.css.js?x'])
          expect([request, await codesOf(project, write(request))]).toEqual([
            request,
            expect.not.arrayContaining([[channelCode, request]]),
          ]);
      });
    },
  );

  test('is accepted as a type, and in a file outside the roots', async () => {
    await withPage('', async (project) => {
      const outside = path.join(project.root, 'test');
      fs.mkdirSync(outside);
      fs.writeFileSync(
        path.join(outside, 'published.test.js'),
        "import css from '../generated/styles.css?raw';\nexport { css };\n",
      );
      expect(
        await codesOf(project, "export type { Css } from './x.css?inline';"),
      ).toEqual([]);
    });
  });
});

// #625: `export ... from` loads the library as an import does.
test.each([
  "export * from 'NAME';",
  "export * as x from 'NAME';",
  "export { create } from 'NAME';",
  "export {} from 'NAME';",
])('a style library is refused in %s', async (text) => {
  await withPage('', async (project) => {
    for (const name of [
      '@stylexjs/stylex',
      '@stylexjs/stylex/lib/x',
      '@stylexjs/atoms',
      '@stylexjs/babel-plugin',
      '@pandacss/dev',
    ]) {
      const found = [];
      for (const line of [`import '${name}';`, text.replace('NAME', name)]) {
        await project.edit(line);
        const { diagnostics } = (await project.check()).result.document;
        found.push(diagnostics.map(({ code, rule }) => [name, code, rule]));
      }
      expect(found[1]).toEqual(found[0]);
      expect(found[0]).toEqual([
        [name, 'PMS_FORBIDDEN_IMPORT', 'profile.closed.imports'],
      ]);
    }
    for (const line of [
      "export type * from '@stylexjs/stylex';",
      "export type { X } from '@stylexjs/stylex';",
      "export { x } from '@stylexjs-tools/x';",
    ]) {
      await project.edit(line);
      expect([line, (await project.check()).outcome]).toEqual([
        line,
        'success',
      ]);
    }
  });
});

// Each name of a group, in the place of the extension: 900 of them, or the last.
const names = (count, last = []) =>
  `{${[...Array.from({ length: count }, (_, index) => `n${index}`), ...last].join(',')}}`;
const REFUSED_GLOBS = [
  ["import.meta.glob('./*.css')", './*.css'],
  ["import.meta.glob('./*.CSS', { eager: true })", './*.CSS'],
  [
    "import.meta.glob('./src/**/*.module.scss', { query: '?inline', import: 'default' })",
    './src/**/*.module.scss',
  ],
  ['import.meta.glob(`./a/*.pcss`)', './a/*.pcss'],
  ["import.meta.glob<string>('./*.less')", './*.less'],
  ["import.meta['glob']('./*.css')", './*.css'],
  ["import.meta.glob(['./*.js', './*.css'])", './*.css'],
  ["import.meta.glob('./*.{js,css}')", './*.{js,css}'],
  ["import.meta.glob('./*.s[ac]ss')", './*.s[ac]ss'],
  ["import.meta.glob('./*.@(sass|js)')", './*.@(sass|js)'],
  ["import.meta.glob('./{a.js,b/*.{ts,css}}')", './{a.js,b/*.{ts,css}}'],
  // #631: the end is in a group, or an open group holds a dot after it.
  ["import.meta.glob('./*.?(s)css')", './*.?(s)css'],
  ["import.meta.glob('./*.{c,sc}ss')", './*.{c,sc}ss'],
  ["import.meta.glob('./{*.{ts,js},b.css,c.js}')", './{*.{ts,js},b.css,c.js}'],
  ["import.meta.glob([\n  './*.js',\n  './*.{js,css}',\n])", './*.{js,css}'],
];

// #625: the text of a glob says that it takes stylesheets, or the page passes.
test('import.meta.glob of stylesheets is refused, and no other one', async () => {
  const codes = async (project, call) => {
    await project.edit(`export const all = ${call};`);
    const { diagnostics } = (await project.check()).result.document;
    return diagnostics.map(({ code, rule, context, fixes }) => [
      code,
      rule,
      (fixes?.[0]?.target ?? context).source,
    ]);
  };
  await withPage('', async (project) => {
    for (const [call, source] of [
      ...REFUSED_GLOBS,
      // The groups before the end say nothing of it, however many they are.
      ...[`./${'{a,b}'.repeat(40)}.{css,js}`, `./${names(900)}/*.{js,css}`].map(
        (pattern) => [`import.meta.glob('${pattern}')`, pattern],
      ),
      // More ends than can be read: nothing says that none is a stylesheet.
      ...[
        `./*.${names(30)}${names(30)}${names(30)}`,
        `./*.${names(900).repeat(3)}`,
      ].map((pattern) => [`import.meta.glob('${pattern}')`, pattern]),
    ])
      expect([call, await codes(project, call)]).toEqual([
        call,
        [[channelCode, 'profile.closed.style-channel', source]],
      ]);
    for (const call of [
      "import.meta.glob('./pages/*.jsx')",
      "import.meta.glob('./pages/**/*.{js,jsx,ts,tsx}', { eager: true })",
      "import.meta.glob(['./icons/*.svg', '!./icons/*.css'])",
      "import.meta.glob('./css/*.js')",
      "import.meta.glob('./{css,js}')",
      "import.meta.glob('./*.css.js')",
      "import.meta.glob('./*.!(css)')",
      "other.glob('./*.css')",
      "globalThis.meta.glob('./*.css')",
      // Not seen, as the page of the packages says.
      "import.meta.glob('./themes/*')",
      "import.meta.glob('./*.s[a-c]ss')",
      "import.meta?.glob('./*.css')",
      "(import.meta as any).glob('./*.css')",
      "import.meta.glob('./*.css' as string)",
      "import.meta.globEager('./*.css')",
      "((name) => import.meta.glob(`./${name}/*.css`))('x')",
      "new URL('./theme.css', import.meta.url).href",
      "import.meta.webpackContext('./themes', { regExp: /\\.css$/ })",
      "require.context('./themes', false, /\\.css$/)",
      // The end alone is read.
      `import.meta.glob('./${'{a,b}'.repeat(40)}.js')`,
      `import.meta.glob('./${names(900).repeat(3)}/*.{js,ts}')`,
      `import.meta.glob('./*.${names(900)}')`,
    ])
      expect([call, await codes(project, call)]).toEqual([call, []]);
  });
});

// #631: a project finds its lines with the command of the page before it moves.
test('search 5 of the version changes finds each refused form', () => {
  const page = fs.readFileSync(
    path.join(__dirname, '../../../../docs/reference/version-changes.md'),
    'utf8',
  );
  const [, pattern] = /^# 5\..*\ngrep -rniE "(.*)" src$/m.exec(page);
  // The text that the shell gives to grep.
  const line = new RegExp(pattern.replace(/\\(["`])/g, '$1'), 'i');
  const found = (text) => text.split('\n').some((one) => line.test(one));
  const forms = [
    ...REFUSED_GLOBS.map(([call]) => `export const all = ${call};`),
    "import './theme.css';",
    "import css from '@acme/ui/theme.css?inline';",
    "import {\n  a,\n} from './a.module.scss';",
    "export * from './theme.css';",
    "export * from '@stylexjs/stylex';",
    "import { css } from '@pandacss/dev';",
    "import 'normalize.css';",
    "await import(\n  './theme.sass'\n);",
    'require(`./theme.sss`);',
    "import './x.vue?type=style&lang=postcss';",
    "import './x.vue?vue&type=style&index=0&lang.less';",
    ...['styl', 'stylus', 'less', 'pcss', 'postcss'].map(
      (name) => `import '@acme/ui/theme.${name}';`,
    ),
  ];
  expect(forms.filter((form) => !found(form))).toEqual([]);
  for (const other of [
    "import { create } from '../.pandamstyle/design.pandamstyle.js';",
    "import css from './css/index.js';",
    'const less = more.css;',
    'const url = import.meta.url;',
  ])
    expect([other, found(other)]).toEqual([other, false]);
});

const UI = '@acme/ui/styles.css';
const write = (root, name, text) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
};
const install = (root, name = '@acme/ui', at = 'node_modules') =>
  write(root, `${at}/${name}/package.json`, JSON.stringify({ name }));
const approvedUi = {
  definition: { approvedStylesheets: [UI] },
  prepare: (root) => install(root),
};

test('a page imports the stylesheet of a package that the definition names, for its effect', async () => {
  const page = `import '${UI}';\nexport const sheet = create({ root: { display: 'block' } });`;
  const installed = { prepare: (root) => install(root) };
  const run = async (project) => {
    const [refused] = await parity(project);
    expect(refused).toMatchObject({
      code: channelCode,
      rule: 'profile.closed.style-channel',
      fixes: [{ target: { source: UI, form: 'import' } }],
    });
    expect(refused.message).toContain('`approvedStylesheets`');
    // The page has no edit, and each change of the list reads it again.
    await project.approve([UI]);
    expect((await project.check()).outcome).toBe('success');
    expect((await project.readArtifact()).javascript).toContain(
      `import '${UI}';`,
    );
    await project.approve(['@acme/ui/print.css']);
    await parity(project);
    await project.approve([UI, '@acme/ui/print.css']);
    expect((await project.check()).outcome).toBe('success');
    await project.approve(undefined);
    await parity(project);
  };
  await withPage(page, run, installed);
});

// #622: what the name leads to, whatever the definition says of it.
describe('an approved stylesheet', () => {
  const link = (root, target, name) => {
    fs.mkdirSync(path.dirname(path.join(root, 'node_modules', name)), {
      recursive: true,
    });
    fs.symlinkSync(target, path.join(root, 'node_modules', name), 'dir');
  };
  const answer = async (name, prepare, specifier = '') => {
    let message;
    await withPage(
      `import ${specifier}'${name}';`,
      async (project) => {
        const { outcome, result } = await project.check();
        if (outcome === 'success') return;
        const [refused, ...more] = result.document.diagnostics;
        expect(more).toEqual([]);
        expect(refused.code).toBe(channelCode);
        message = refused.message;
      },
      { definition: { approvedStylesheets: [name] }, prepare },
    );
    return message;
  };

  test.each([
    ['an installed package', (root) => install(root)],
    [
      'a package above the project',
      (root) => install(path.dirname(root), '@acme/ui'),
    ],
    [
      'a workspace beside the project',
      (root) => {
        write(root, 'package.json', '{"name":"@acme/site"}');
        install(path.dirname(root), '@acme/ui', 'packages');
        link(
          path.dirname(root),
          path.join(path.dirname(root), 'packages/@acme/ui'),
          '@acme/ui',
        );
      },
    ],
    [
      'a workspace below the project',
      (root) => {
        write(root, 'package.json', '{"name":"@acme/root"}');
        install(root, '@acme/ui', 'packages');
        link(root, path.join(root, 'packages/@acme/ui'), '@acme/ui');
      },
    ],
  ])('is the one of %s', async (_title, prepare) => {
    expect(await answer(UI, prepare)).toBeUndefined();
  });

  const own = expect.stringContaining('of the project itself');
  const missing = expect.stringContaining('no stylesheet of an installed');
  test.each([
    ['an alias of the bundler', '~/global.css', () => {}, missing],
    ['a package that is not installed', UI, () => {}, missing],
    [
      'a directory of `node_modules` that is no package',
      UI,
      (root) => write(root, 'node_modules/@acme/ui/styles.css', ''),
      missing,
    ],
    [
      'the name of the project, through its `exports`',
      UI,
      (root) => {
        write(
          root,
          'package.json',
          '{"name":"@acme/ui","exports":{"./styles.css":"./src/site.css"}}',
        );
        // Its own name comes before an installed package.
        install(root);
      },
      own,
    ],
    [
      'a link to the project',
      'site/src/site.css',
      (root) => {
        write(root, 'package.json', '{"name":"@acme/site"}');
        link(root, root, 'site');
      },
      own,
    ],
    [
      'a link to the sources of the project',
      'site/site.css',
      (root) => {
        write(root, 'src/package.json', '{"type":"module"}');
        link(root, path.join(root, 'src'), 'site');
      },
      own,
    ],
  ])('is not %s', async (_title, name, prepare, message) => {
    expect(await answer(name, prepare)).toEqual(message);
  });
});

test.each([
  ['another file of the package', "import '@acme/ui/other.css';"],
  ['a longer path', "import '@acme/ui/dist/../styles.css';"],
  ['the same words in a path', "import './@acme/ui/styles.css';"],
  ['a binding', `import styles from '${UI}';`],
  ['a namespace', `import * as styles from '${UI}';`],
  ['an import when it runs', `export const load = () => import('${UI}');`],
  ['a require', `export const load = () => require('${UI}');`],
  // The approval opens no other way for a style.
  [
    'a raw class beside it',
    `import '${UI}';\nexport const page = <div className="ui-button" />;`,
  ],
  [
    'an inline style beside it',
    `import '${UI}';\nexport const page = <div style={{ color: 'red' }} />;`,
  ],
])('an approved stylesheet does not admit %s', async (_title, text) => {
  await withPage(
    text,
    async (project) => {
      const [refused] = await parity(project);
      expect(refused.code).toBe(channelCode);
    },
    approvedUi,
  );
});

test.each([
  [null, 'stylesheet-list'],
  [UI, 'stylesheet-list'],
  [{ 0: UI }, 'stylesheet-list'],
  [[UI, UI], 'stylesheet-duplicate'],
  ...[
    42,
    '',
    'styles.css',
    './styles.css',
    '../ui/styles.css',
    '/ui/styles.css',
    '#ui/styles.css',
    '@acme/ui',
    '@acme/styles.css',
    '@acme/ui/',
    '@acme/ui/*.css',
    '@acme/ui/../styles.css',
    '@acme/ui/./styles.css',
    '@acme/ui//styles.css',
    '@acme\\ui\\styles.css',
    '@acme/ui/styles.css?inline',
    '@acme/ui/styles.scss',
    '@acme/ui/styles',
    'https://cdn.example.com/styles.css',
    'file:///ui/styles.css',
  ].map((name) => [[name], 'stylesheet-name']),
])('the approval %j is refused with its place', (list, reason) => {
  const given = { systemId: 'style-probe', approvedStylesheets: list };
  let refusal;
  try {
    compiler.buildDesignSystem(given);
  } catch (error) {
    [refusal] = error.diagnostics;
  }
  expect(refusal).toMatchObject({
    code: 'PMS_INVALID_DEFINITION',
    rule: 'definition.shape',
    context: {
      reason,
      field: Array.isArray(list)
        ? ['approvedStylesheets', { index: list.length - 1 }]
        : ['approvedStylesheets'],
    },
  });
});

test('opening later checks by removing a stylesheet does not imply resolution', async () => {
  const invalid =
    "export const sheet = create({ root: { display: { typo: 'block' } } });";
  await withPage("import './bad.css';\n" + invalid, async (project) => {
    const [first] = await parity(project);
    const {
      group: _group,
      schemaVersion: _version,
      ...identity
    } = first.identity;
    const baseline = {
      origin: await project.revision(),
      entries: [{ ...identity, code: first.code, rule: first.rule }],
    };
    expect(first.code).toBe(channelCode);
    await project.edit(invalid);
    const [remaining] = await parity(project);
    expect(remaining.code).toBe(conditionCode);
    const compared = await project.dispatch('diagnostics.compare', {
      rev: await project.revision(),
      baseline,
    });
    expect(compared.outcome).toBe('success');
    expect(compared.result.page.records).toEqual([
      { index: 0, state: 'unknown', evidence: 'unanchored-source-changed' },
    ]);
  });
});

test('an unproven spread stays ambiguous when a nearby escape is removed', async () => {
  const prefix = "const sheet = create({ root: { display: 'block' } });\n";
  const invalid = 'export const Page = (input) => <div {...input} />;';
  await withPage(
    prefix + 'escape(sheet.root);\n' + invalid,
    async (project) => {
      const before = await parity(project);
      expect(before.map(({ code }) => code)).toContain(
        'PMS_UNVERIFIED_PROVENANCE',
      );
      await project.edit(prefix + invalid);
      const after = await parity(project);
      expect(after.map(({ code }) => code)).toEqual([spreadCode]);
      for (const [diagnostic, line] of [
        [before.find(({ code }) => code === spreadCode), 4],
        [after[0], 3],
      ]) {
        expectPageSite(diagnostic, 'position', { line });
        expect(diagnostic).toMatchObject({
          phase: 'coverage',
          rule: 'profile.closed.jsx-spread',
          cause: {
            class: null,
            confidence: 'ambiguous',
            alternatives: ['composition', 'compiler-capability'],
          },
          fixes: [
            {
              kind: 'spread-proven-props',
              applicability: 'placeholder',
              target: {},
              prerequisites: [],
            },
          ],
          candidates: [],
          candidatesQuery: {},
          next: [{ step: 'edit-source' }],
        });
      }
      await project.edit(
        prefix + 'export const Page = () => <div {...props(sheet.root)} />;',
      );
      expect((await project.check()).result.document.ok).toBe(true);
      await project.edit(
        'export const Page = ({ className, style, ...rest }) => <div {...rest} />;',
      );
      expect((await project.check()).result.document.ok).toBe(true);
    },
  );
});

const isolated = [
  [
    'map',
    "export const sheet = create({ root: { display: { typo: 'block' } } });",
    'policy',
    'conditions.named-only',
    { namespace: 'root', property: 'display' },
  ],
  [
    'block',
    "export const sheet = create({ root: { _typo: { display: 'block' } } });",
    'policy',
    'conditions.named-only',
    { namespace: 'root', property: null },
  ],
  [
    'pattern',
    'export const sheet = patterns.grid({ columns: { typo: 2 } });',
    'patterns',
    'patterns.constrained-domain',
    { patternId: 'grid', parameter: 'columns' },
  ],
];

test.each(isolated)(
  '%s offers only site-validated public conditions',
  async (_name, text, phase, rule, target) => {
    const other =
      "\nexport const other = create({ root: { display: 'not-display' } });";
    await withPage(
      text + other,
      async (project) => {
        const diagnostics = await parity(project);
        const diagnostic = diagnostics.find(
          ({ code }) => code === conditionCode,
        );
        expectPageSite(diagnostic, 'structural', {
          line: 2,
          column: text.indexOf('typo:') + 1 - (text.includes('_typo:') ? 1 : 0),
        });
        expect(JSON.stringify(diagnostic)).not.toContain(project.root);
        expect(diagnostic).toMatchObject({
          phase,
          rule,
          cause: { class: 'composition', confidence: 'established' },
          expected: { category: null, domain: null },
          fixes: [
            {
              kind: 'use-declared-condition',
              applicability: 'valid-choice',
              target: { ...target, condition: 'typo' },
              prerequisites: [],
              candidates: {
                kind: 'condition',
                scope: 'consumer-visible',
                complete: true,
                total: 2,
              },
            },
          ],
          next: [{ step: 'choose-candidate' }, { step: 'edit-source' }],
        });
        expect(diagnostic.context).not.toHaveProperty('admitted');
        const { domain } = diagnostic.candidatesQuery;
        const offered = [];
        for (const offset of [0, 1]) {
          const page = await project.dispatch(
            'diagnostics.candidates',
            {
              rev: await project.revision(),
              domain,
              page: { offset, limit: 1 },
            },
            'detail',
          );
          expect(page.outcome).toBe('success');
          expect(page.page.total).toBe(2);
          offered.push(page.result.page.records[0].value);
        }
        expect(offered).toEqual(['hover', 'focus']);
        for (const name of offered) {
          const fixed = text.replace('typo:', `${name}:`);
          await project.edit(fixed + other);
          const remaining = await parity(project);
          expect(remaining.map(({ code }) => code)).toEqual([
            'PMS_FORBIDDEN_VALUE',
          ]);
          await project.edit(fixed);
          expect((await project.check()).result.document.ok).toBe(true);
        }
        await project.edit(text.replace('typo:', 'hasChild:'));
        const [targetError] = await parity(project);
        expect(targetError.code).toBe('PMS_TARGET_CAPABILITY_INCOMPATIBLE');
      },
      {
        targets: {
          profiles: ['project:minimum'],
          define: { minimum: { query: 'firefox 100' } },
        },
        definition: {
          conditions: {
            hover: ':hover',
            focus: ':focus',
            hasChild: ':has(.child)',
          },
        },
      },
    );
  },
);

test.each([
  [
    "export const page = create({ root: { display: { typo: 'bad-value' } } });",
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    "export const page = create({ root: { display: { typo: 'block', hover: 'grid' } } });",
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    "export const page = create({ root: { _typo: { display: 'bad-value' } } });",
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    'export const page = patterns.grid({ columns: { typo: 7 } });',
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    "const x = { typo: 'block' }; export const page = create({ root: { display: x } });",
    { confidence: 'unknown', reason: 'site-admissibility-unproven' },
    null,
    'discover',
  ],
])(
  'does not validate a condition when the site refuses it or the key is unproven %#',
  async (text, cause, unavailable, step) => {
    await withPage(text, async (project) => {
      const [diagnostic] = await parity(project);
      expect(diagnostic).toMatchObject({
        code: conditionCode,
        cause: { class: null, ...cause },
        fixes: [
          {
            applicability:
              unavailable == null ? 'placeholder' : 'not-applicable',
            unavailable,
          },
        ],
        candidates: [],
        next: [{ step }],
      });
      expect(diagnostic.fixes[0]).not.toHaveProperty('candidates');
      expect(diagnostic.expected.domain?.kind ?? null).toBe(
        unavailable == null ? 'condition' : null,
      );
    });
  },
);

test('missing vocabulary, unknown theme and invalid definition retain distinct facts', async () => {
  await withPage(
    isolated[0][1],
    async (project) => {
      const [diagnostic] = await parity(project);
      expect(diagnostic).toMatchObject({
        cause: { class: 'project-vocabulary', confidence: 'established' },
        fixes: [
          { applicability: 'not-applicable', unavailable: 'empty-domain' },
        ],
        next: [{ step: 'request-extension' }],
      });
    },
    { definition: { conditions: {} } },
  );
  await withPage(
    'export const theme = themes.missing;',
    async (project) => {
      const [diagnostic] = await parity(project);
      expectPageSite(diagnostic, 'position');
      expect(diagnostic).toMatchObject({
        rule: 'registry.themes',
        fixes: [
          { target: { themeName: 'missing' }, applicability: 'not-applicable' },
        ],
        candidates: [],
        next: [{ step: 'discover' }],
      });
    },
    { definition: { themes: { light: {} } } },
  );
  await withPage(
    '',
    async (project) => {
      const { result } = await project.check();
      expect(result.document).toMatchObject({
        ok: false,
        completeness: { status: 'partial' },
        diagnostics: [
          {
            code: conditionCode,
            rule: 'definition.conditions.shape',
            role: 'design-system',
            identity: { anchor: 'entity', scope: { kind: 'definition' } },
            fixes: [
              {
                kind: 'edit-design-system-definition',
                applicability: 'not-applicable',
                unavailable: 'requires-design-system-role',
              },
            ],
          },
        ],
      });
    },
    { definition: { conditions: { broken: {} } } },
  );
});

test('compact candidate limits preserve the verdict and the exact domain is pageable', async () => {
  const conditions = Object.fromEntries(
    Array.from({ length: 10 }, (_, index) => [`state${index}`, ':hover']),
  );
  await withPage(
    isolated[0][1],
    async (project) => {
      const compact = await project.check('compact');
      const detail = await project.check('detail');
      expect(compact.outcome).toBe('constraint-violation');
      expect(compact.outcome).toBe(detail.outcome);
      const short = compact.result.document;
      const full = detail.result.document;
      expect(short.ok).toBe(full.ok);
      expect(short.ok).toBe(false);
      expect(short.completeness).toEqual(full.completeness);
      expect(short.diagnosticsTotal).toBe(full.diagnosticsTotal);
      const [diagnostic] = short.diagnostics;
      const [complete] = full.diagnostics;
      expect(diagnostic.identity).toEqual(complete.identity);
      expect(diagnostic.candidates).toHaveLength(8);
      expect(diagnostic.candidatesTotal).toBe(10);
      expect(diagnostic.candidatesTruncated).toBe(true);
      expect(complete.candidates).toHaveLength(10);
      expect(complete.candidatesTruncated).toBe(false);
      const { domain } = diagnostic.candidatesQuery;
      const rev = await project.revision();
      const input = { rev, domain, page: { offset: 8, limit: 2 } };
      const reply = await project.dispatch(
        'diagnostics.candidates',
        input,
        'compact',
      );
      expect(reply.result.page.records).toEqual([
        { value: 'state8' },
        { value: 'state9' },
      ]);
      await project.edit(isolated[0][1].replace('typo:', 'state0:'));
      const stale = await project.dispatch(
        'diagnostics.candidates',
        input,
        'compact',
      );
      expect(stale.outcome).toBe('stale-revision');
    },
    { definition: { conditions } },
  );
});

test('a condition anchor survives a moved binding and differs for distinct keys', async () => {
  const text =
    "export const sheet = create({ root: { display: { typo: 'block', other: 'grid' } } });";
  await withPage(text, async (project) => {
    const first = await parity(project);
    expect(first).toHaveLength(2);
    const sites = first.map((entry) => entry.identity.site);
    expect(new Set(sites).size).toBe(2);
    await project.edit('// moved\n' + text);
    const shifted = await parity(project);
    expect(shifted.map((entry) => entry.identity.id)).toEqual(
      first.map((entry) => entry.identity.id),
    );
    expect(shifted[0].identity.sourceDigest).not.toBe(
      first[0].identity.sourceDigest,
    );
    expect(shifted[0].source.line).toBe(first[0].source.line + 1);
  });
});

test.each([
  [
    'property map',
    "const x = { typo: 'block', other: 'grid' }; export const sheet = create({ root: { display: x } });",
  ],
  [
    'underscore blocks',
    "const x = { _typo: { display: 'block' }, _other: { display: 'grid' } }; export const sheet = create({ root: x });",
  ],
  [
    'pattern parameter',
    'const x = { typo: 2, other: 3 }; export const sheet = patterns.grid({ columns: x });',
  ],
])(
  'indirect %s keys remain distinct through diagnostics.compare and the v1 bridge',
  async (_name, text) => {
    await withPage(
      text,
      async (project) => {
        const origin = await project.revision();
        const first = await parity(project);
        const remoteFirst = await project.remote(
          'check',
          { rev: origin },
          'detail',
        );
        expect(remoteFirst.result.document.diagnostics).toEqual(first);
        const byCondition = (records, name) =>
          records.find((record) => record.context.condition === name);
        const sameLocation = byCondition(first, 'typo').source;
        const entries = ['typo', 'other'].map((name) => {
          const record = byCondition(first, name);
          expectPageSite(record, 'position');
          expect(record.source).toEqual(sameLocation);
          expect(record.candidates).toEqual([]);
          const { id, site, anchor, scope, sourceDigest } = record.identity;
          return {
            id,
            site,
            anchor,
            scope,
            sourceDigest,
            code: record.code,
            rule: record.rule,
          };
        });
        const baseline = { origin, entries };
        await project.declare({ hover: ':hover', typo: ':focus' });
        const [other] = await parity(project);
        expect(other.code).toBe(conditionCode);
        expect(other.context.condition).toBe('other');
        expect(other.identity).toMatchObject({
          id: entries[1].id,
          site: entries[1].site,
          sourceDigest: entries[1].sourceDigest,
        });
        const rev = await project.revision();
        const remoteNext = await project.remote('check', { rev }, 'detail');
        expect(remoteNext.result.document.diagnostics).toEqual([other]);
        const input = { rev, baseline };
        const compared = await project.dispatch('diagnostics.compare', input);
        const remote = await project.remote('diagnostics.compare', input);
        expect(compared.outcome).toBe('success');
        expect(remote).toEqual(compared);
        expect(compared.result.page.records).toEqual([
          { index: 0, state: 'unknown', evidence: 'revision-not-accepted' },
          { index: 1, state: 'persisting', evidence: 'same-id' },
        ]);
        expect(entries[0].site).not.toBe(entries[1].site);
      },
      { bridge: true },
    );
  },
);

test.each([
  ['different parameters', "columns: { typo: 2 }, align: { other: 'center' }"],
  ['one parameter', 'columns: { typo: 2, other: 3 }'],
])(
  'validates independent conditions in %s of one pattern',
  async (_name, parameters) => {
    const text = `export const sheet = patterns.grid({ ${parameters} });`;
    await withPage(
      text,
      async (project) => {
        const first = await parity(project);
        expect(first).toHaveLength(2);
        for (const [condition, neighbor] of [
          ['typo', 'other'],
          ['other', 'typo'],
        ]) {
          for (const name of ['hover', 'focus']) {
            await project.edit(text.replace(`${condition}:`, `${name}:`));
            const remaining = await parity(project);
            expect(
              remaining.map(({ code, context }) => [code, context.condition]),
            ).toEqual([[conditionCode, neighbor]]);
          }
        }
        await project.edit(
          text.replace('typo:', 'hover:').replace('other:', 'focus:'),
        );
        expect((await project.check()).result.document.ok).toBe(true);
        await project.edit(
          text.replace('typo:', 'hasChild:').replace('other:', 'focus:'),
        );
        expect((await parity(project)).map(({ code }) => code)).toEqual([
          'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
        ]);
        for (const diagnostic of first) {
          expect(diagnostic).toMatchObject({
            code: conditionCode,
            fixes: [
              { kind: 'use-declared-condition', applicability: 'valid-choice' },
            ],
            candidatesTotal: 2,
          });
          expect(diagnostic.candidates.map(({ value }) => value)).toEqual([
            'hover',
            'focus',
          ]);
        }
      },
      {
        targets: {
          profiles: ['project:minimum'],
          define: { minimum: { query: 'firefox 100' } },
        },
        definition: {
          conditions: {
            hover: ':hover',
            focus: ':focus',
            hasChild: ':has(.child)',
          },
        },
      },
    );
  },
);

const aliasConditions = {
  aAlias: ':hover',
  mOccupied: ':hover',
  zAlias: ':hover',
  focus: ':focus',
};

test('pattern choices preserve the neighboring CSS declaration in either alias order', async () => {
  const text =
    "export const sheet = patterns.grid({ columns: { typo: 2, mOccupied: 3 }, align: { other: 'center' } });";
  await withPage(
    text,
    async (project) => {
      const diagnostics = await parity(project);
      const columns = diagnostics.find(
        ({ context }) => context.parameter === 'columns',
      );
      const { domain } = columns.candidatesQuery;
      const page = await project.dispatch('diagnostics.candidates', {
        rev: await project.revision(),
        domain,
        page: { offset: 0, limit: 8 },
      });
      expect(page.result.page.records).toEqual([{ value: 'focus' }]);
      expect(columns.candidates).toEqual([{ value: 'focus' }]);
      const fixed = text.replace('typo:', 'focus:');
      await project.edit(fixed);
      const [remaining] = await parity(project);
      expect(remaining.context.condition).toBe('other');
      await project.edit(fixed.replace('other:', 'mOccupied:'));
      expect((await project.check()).result.document.ok).toBe(true);
      const { css } = await project.readArtifact();
      const rules = css.map(({ content }) => content).join('\n');
      expect(rules).toMatch(
        /:focus[^{]*\{[^}]*grid-template-columns:\s*repeat\(2,/,
      );
      expect(rules).toMatch(
        /:hover[^{]*\{[^}]*grid-template-columns:\s*repeat\(3,/,
      );
    },
    { definition: { conditions: aliasConditions } },
  );
});

test.each([
  "display: { typo: 'block', mOccupied: 'grid' }",
  "_typo: { display: 'block' }, _mOccupied: { display: 'grid' }",
  "display: { typo: 'block' }, _mOccupied: { display: 'grid' }",
  "_typo: { display: 'block' }, display: { mOccupied: 'grid' }",
])('condition choices protect the same CSS property in %s', async (styles) => {
  await withPage(
    `export const sheet = create({ root: { ${styles} } });`,
    async (project) => {
      const [diagnostic] = await parity(project);
      expect(diagnostic.candidates).toEqual([{ value: 'focus' }]);
    },
    { definition: { conditions: aliasConditions } },
  );
});

test.each([
  "create({ root: { display: { typo: 'grid' }, _mOccupied: { opacity: 1 } } })",
  "patterns.grid({ columns: { typo: 2 }, align: { mOccupied: 'center' } })",
])('keeps aliases for a different property in %s', async (expression) => {
  const text = `export const sheet = ${expression};`;
  await withPage(
    text,
    async (project) => {
      const [diagnostic] = await parity(project);
      expect(diagnostic.candidates.map(({ value }) => value)).toEqual(
        Object.keys(aliasConditions),
      );
      await project.edit(text.replace('typo:', 'aAlias:'));
      expect((await project.check()).result.document.ok).toBe(true);
    },
    { definition: { conditions: aliasConditions } },
  );
});

async function expectConditionChoices(project, names, remainingCodes) {
  const diagnostics = await parity(project);
  const record = diagnostics.find(({ code }) => code === conditionCode);
  expect(
    diagnostics.filter((entry) => entry !== record).map(({ code }) => code),
  ).toEqual(remainingCodes);
  const expected = names.map((value) => ({ value }));
  expect(record.candidates).toEqual(expected);
  const { domain } = record.candidatesQuery;
  const rev = await project.revision();
  for (const view of ['compact', 'detail']) {
    for (const [offset, entry] of expected.entries()) {
      const reply = await project.dispatch(
        'diagnostics.candidates',
        { rev, domain, page: { offset, limit: 1 } },
        view,
      );
      expect(reply.outcome).toBe('success');
      expect(reply.page.total).toBe(expected.length);
      expect(reply.result.page.records).toEqual([entry]);
    }
  }
}

async function artifactRules(project) {
  const { css } = await project.readArtifact();
  return css.flatMap(({ content }) => content.split('}'));
}

const namedConditionSelectors = [
  ':hover',
  '@media (min-width: 40rem)',
  '[data-busy]',
];
const conditionEdits = [
  "display: { typo: 'block' }",
  "_typo: { opacity: 1, display: 'block' }",
];

test.each(
  namedConditionSelectors.flatMap((selector) =>
    conditionEdits.flatMap((edit) => {
      const named = "_aAlias: { display: 'grid' }";
      return [
        [selector, `${named}, ${edit}`],
        [selector, `${edit}, ${named}`],
      ];
    }),
  ),
)('preserves the named CSS condition %s in %s', async (selector, styles) => {
  const text = `export const sheet = create({ root: { ${styles} } });`;
  const other =
    "\nexport const other = create({ root: { display: 'bad-value' } });";
  await withPage(
    text + other,
    async (project) => {
      await expectConditionChoices(project, ['focus'], ['PMS_FORBIDDEN_VALUE']);
      const fixed = text.replace('typo:', 'focus:');
      await project.edit(fixed + other);
      const remaining = await parity(project);
      expect(remaining.map(({ code }) => code)).toEqual([
        'PMS_FORBIDDEN_VALUE',
      ]);
      await project.edit(fixed);
      expect((await project.check()).result.document.ok).toBe(true);
      const rules = await artifactRules(project);
      expect(
        rules.some(
          (rule) => rule.includes(selector) && /display:\s*grid/.test(rule),
        ),
      ).toBe(true);
      expect(
        rules.some(
          (rule) => rule.includes(':focus') && /display:\s*block/.test(rule),
        ),
      ).toBe(true);
    },
    { definition: { conditions: { aAlias: selector, focus: ':focus' } } },
  );
});

test('named conditions in other properties and namespaces leave aliases available', async () => {
  const text = `export const sheet = create({
    root: { _aAlias: { opacity: 1 }, display: { typo: 'block' } },
    sibling: { _aAlias: { display: 'grid' } }
  });`;
  await withPage(
    text,
    async (project) => {
      await expectConditionChoices(project, ['aAlias'], []);
      await project.edit(text.replace('typo:', 'aAlias:'));
      expect((await project.check()).result.document.ok).toBe(true);
      const rules = await artifactRules(project);
      for (const declaration of [
        /opacity:\s*1/,
        /display:\s*block/,
        /display:\s*grid/,
      ]) {
        expect(
          rules.some(
            (rule) => rule.includes(':hover') && declaration.test(rule),
          ),
        ).toBe(true);
      }
    },
    { definition: { conditions: { aAlias: ':hover' } } },
  );
});

test('an array index is not an occupied CSS condition', async () => {
  const text =
    "export const sheet = create({ root: { display: ['grid'], _typo: { display: 'block' } } });";
  await withPage(
    text,
    async (project) => {
      await expectConditionChoices(project, ['0'], ['PMS_FORBIDDEN_VALUE']);
      const fixed = text.replace('_typo:', '_0:');
      await project.edit(fixed);
      const remaining = await parity(project);
      expect(remaining.map(({ code }) => code)).toEqual([
        'PMS_FORBIDDEN_VALUE',
      ]);
      await project.edit(fixed.replace("['grid']", "'grid'"));
      expect((await project.check()).result.document.ok).toBe(true);
      const rules = await artifactRules(project);
      expect(
        rules.some(
          (rule) => rule.includes(':hover') && /display:\s*block/.test(rule),
        ),
      ).toBe(true);
      expect(
        rules.some(
          (rule) => !rule.includes(':hover') && /display:\s*grid/.test(rule),
        ),
      ).toBe(true);
      await project.edit(text.replace("['grid']", "{ 0: 'grid' }"));
      const [collision] = await parity(project);
      expect(collision.code).toBe(conditionCode);
      expect(collision.candidates).toEqual([]);
    },
    { definition: { conditions: { '0': ':hover' } } },
  );
});

test('a base token reference leaves a condition available for the same property', async () => {
  const text = `export const sheet = create({ root: {
    paddingTop: token('spacing.one'),
    _typo: { paddingTop: token('spacing.two') }
  } });`;
  await withPage(
    text,
    async (project) => {
      await expectConditionChoices(project, ['hover'], []);
      await project.edit(text.replace('typo:', 'hover:'));
      expect((await project.check()).result.document.ok).toBe(true);
      const rules = await artifactRules(project);
      const declarations = rules
        .map((rule) => ({
          rule,
          value: rule.match(/padding-top:\s*(var\([^)]+\))/)?.[1],
        }))
        .filter(({ value }) => value != null);
      const base = declarations.find(({ rule }) => !rule.includes(':hover'));
      const hover = declarations.find(({ rule }) => rule.includes(':hover'));
      expect(base?.value).toBeDefined();
      expect(hover?.value).toBeDefined();
      expect(base.value).not.toBe(hover.value);
    },
    {
      definition: {
        tokens: {
          spacing: {
            one: { value: '4px', visibility: 'public' },
            two: { value: '8px', visibility: 'public' },
          },
        },
      },
    },
  );
});

test('pattern proof respects occupied keys and treats a private token as absent', async () => {
  const text =
    "export const sheet = patterns.grid({ columns: { typo: 2, hover: 1 }, gap: { other: token('spacing.syntheticProbe') } });";
  const observe = (tokens) =>
    withPage(
      text,
      async (project) => {
        const diagnostics = await parity(project);
        const columns = diagnostics.find(
          ({ context }) => context.parameter === 'columns',
        );
        const gap = diagnostics.find(
          ({ context }) => context.parameter === 'gap',
        );
        expect(columns.candidates.map(({ value }) => value)).toEqual(['focus']);
        expect(gap).toMatchObject({
          code: conditionCode,
          cause: { class: null, reason: 'no-admissible-entry' },
          fixes: [
            { applicability: 'not-applicable', unavailable: 'empty-domain' },
          ],
          candidates: [],
        });
        await project.edit(
          text.replace('typo:', 'focus:').replace('other:', 'hover:'),
        );
        const [remaining] = await parity(project);
        expect(remaining.code).toBe('PMS_UNKNOWN_TOKEN');
        return { diagnostics, remaining };
      },
      {
        definition: {
          tokens,
          conditions: { hover: ':hover', focus: ':focus' },
        },
      },
    );
  const absent = await observe({});
  const canary = '712.375px';
  const hidden = await observe({
    spacing: { syntheticProbe: { value: canary, visibility: 'private' } },
  });
  const withoutSession = (result) =>
    JSON.stringify(result, (key, value) =>
      key === 'sessionId' ? undefined : value,
    );
  expect(withoutSession(hidden)).toBe(withoutSession(absent));
  expect(JSON.stringify(hidden)).not.toContain(canary);
});

test('condition proof neither admits a private token nor exposes its value', async () => {
  const text =
    "export const sheet = create({ root: { padding: { typo: token('spacing.syntheticProbe') } } });";
  const canary = '712.375px';
  const observe = (tokens) =>
    withPage(
      text,
      async (project) => {
        const [diagnostic] = await parity(project);
        expect(diagnostic).toMatchObject({
          code: conditionCode,
          cause: { class: null, reason: 'no-admissible-entry' },
          fixes: [
            { applicability: 'not-applicable', unavailable: 'empty-domain' },
          ],
          candidates: [],
        });
        expect(JSON.stringify(diagnostic)).not.toContain(canary);
        await project.edit(text.replace('typo:', 'hover:'));
        const [remaining] = await parity(project);
        expect(remaining.code).toBe('PMS_UNKNOWN_TOKEN');
        expect(JSON.stringify(remaining)).not.toContain(canary);
      },
      { definition: { tokens } },
    );
  await observe({});
  await observe({
    spacing: { syntheticProbe: { value: canary, visibility: 'private' } },
  });
});
