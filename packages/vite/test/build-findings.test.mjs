/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #499: a build prints its warnings and counts its notes, and its report is the
 * same from any directory. #506: once for all the environments of the build.
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { sourceFormatRefusal } from '@pandamstyle/compiler/host';

const modules = fileURLToPath(
  new URL('../../../node_modules', import.meta.url),
);
const run = promisify(execFile);
const page = (
  name,
  wrap,
) => `import { create } from '../.pandamstyle/design.pandamstyle.js';
import { shared } from './lib/shared.js';
export const ${name} = [
  shared,
  create({ root: { textWrap: '${wrap}' } }),
];
`;

function project(
  t,
  {
    wrap = 'balance',
    enhancements = [],
    config = '',
    roots = ['src/a.js', 'src/b.js'],
  } = {},
) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-findings-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  fs.symlinkSync(modules, path.join(root, 'node_modules'), 'dir');
  write('package.json', '{"type":"module"}');
  write(
    'ds.js',
    `export default ${JSON.stringify({
      systemId: 'findings@1',
      propertyDomains: { textWrap: { values: ['pretty', 'balance'] } },
      enhancements: enhancements.map((feature) => ({
        feature,
        fallback: { kind: 'degrade' },
      })),
    })};`,
  );
  write('src/a.js', page('a', wrap));
  write('src/b.js', page('b', wrap));
  write('src/lib/shared.js', "export { version as shared } from 'react';\n");
  write('index.html', '<script type="module" src="/src/a.js"></script>');
  write(
    'vite.config.js',
    `import { pandamstyle } from '@pandamstyle/vite';
export default { root: import.meta.dirname, plugins: [
  pandamstyle({ definition: './ds.js', roots: ${JSON.stringify(roots)}, agent: false }),
], ${config} };`,
  );
  /** The lines that PandamStyle printed for a build started in `cwd`. */
  const build = (cwd = root) =>
    node(
      [
        path.join(modules, 'vite/bin/vite.js'),
        'build',
        '--config',
        path.join(root, 'vite.config.js'),
      ],
      cwd,
    );
  const node = async (args, cwd = root) => {
    const { stdout, stderr } = await run(process.execPath, args, {
      cwd,
      env: { ...process.env, NO_COLOR: '1' },
    });
    return `${stdout}\n${stderr}`
      .split('\n')
      .filter((line) => /PMS_|PandamStyle/.test(line));
  };
  const report = () =>
    JSON.parse(
      fs.readFileSync(
        path.join(root, '.pandamstyle/build-report.json'),
        'utf8',
      ),
    );
  return { root, build, node, report };
}

test('a build with no warning prints nothing', async (t) => {
  assert.deepEqual(await project(t).build(), []);
});

test('a build prints each warning once with its code, file and line, and counts its notes', async (t) => {
  const { root, build, report } = project(t, {
    wrap: 'pretty',
    enhancements: ['property:text-wrap'],
  });
  const lines = await build();
  assert.equal(lines.length, 3, lines.join('\n'));
  for (const name of ['a', 'b']) {
    const place = `(${path.join(root, `src/${name}.js`)}:5:3)`;
    const own = lines.filter((line) => line.endsWith(place));
    assert.equal(own.length, 1, lines.join('\n'));
    assert.match(
      own[0],
      /^PMS_TARGET_CAPABILITY_INCOMPATIBLE: value:text-wrap/,
    );
  }
  assert.ok(
    lines.includes(
      'PandamStyle: 1 note. Run `pandamstyle-agent check --owner standalone` to read it.',
    ),
    lines.join('\n'),
  );
  assert.equal(report().targets.enforcement, 'advisory');
});

const FINDINGS = { wrap: 'pretty', enhancements: ['property:text-wrap'] };

for (const sharedPlugins of [false, true])
  test(`a build of two environments prints each finding once, sharedPlugins: ${sharedPlugins}`, async (t) => {
    const { root, build } = project(t, {
      ...FINDINGS,
      config: `builder: { sharedPlugins: ${sharedPlugins} }, environments: {
  client: { build: { outDir: 'dist/client' } },
  ssr: { build: { outDir: 'dist/server', rolldownOptions: { input: 'src/b.js' } } },
}`,
    });
    const lines = await build();
    for (const output of ['client', 'server'])
      assert.ok(fs.existsSync(path.join(root, 'dist', output)), output);
    assert.equal(lines.length, 3, lines.join('\n'));
    assert.equal(new Set(lines).size, 3, lines.join('\n'));
  });

test('two builds in one process both print their findings', async (t) => {
  const { node } = project(t, FINDINGS);
  const lines = await node([
    '--input-type=module',
    '--eval',
    `import { build, createBuilder } from 'vite';
const config = {};
await build(config);
await build(config);
for (let count = 0; count < 2; count += 1)
  await (await createBuilder({ builder: {} })).buildApp();`,
  ]);
  assert.equal(lines.length, 4 * 3, lines.join('\n'));
  assert.equal(new Set(lines).size, 3, lines.join('\n'));
});

test('the paths of the build report start at the project root from any directory', async (t) => {
  const { root, build, report } = project(t);
  const reports = [];
  for (const cwd of [root, os.tmpdir(), path.join(root, 'src/lib')]) {
    await build(cwd);
    const { relayEdges, externalRequests } = report();
    reports.push({ relayEdges, externalRequests });
  }
  const [first] = reports;
  assert.deepEqual(first.relayEdges.map(({ to }) => to).sort(), [
    '.pandamstyle/design.pandamstyle.js',
    'src/lib/shared.js',
  ]);
  for (const { from } of first.relayEdges)
    assert.match(from, /^src\/[ab]\.js$/);
  assert.deepEqual(
    first.externalRequests.map(({ from }) => from),
    ['src/lib/shared.js'],
  );
  for (const other of reports.slice(1)) assert.deepEqual(other, first);
});

test('a Vue file is refused by its name when it imports the generated module', async (t) => {
  const { root, build } = project(t, { roots: ['src'] });
  const view = (script) =>
    fs.writeFileSync(
      path.join(root, 'src/lib/View.vue'),
      `<script setup>\n${script}\n</script>\n<template></template>\n`,
    );
  fs.appendFileSync(
    path.join(root, 'src/lib/shared.js'),
    "export { default as View } from './View.vue';\n",
  );
  view("import { props } from '../../.pandamstyle/design.pandamstyle';");
  await assert.rejects(build(), ({ code, stderr }) => {
    assert.equal(code, 1);
    assert.match(
      stderr,
      /PMS_UNSUPPORTED_FEATURE: src\/lib\/View\.vue is a Vue file/,
    );
    assert.match(stderr, /\.js, \.jsx, \.mjs, \.cjs, \.ts, \.tsx/);
    return true;
  });
  // Without a plugin for Vue, the rest is the error of Vite.
  view('const own = 1;');
  await assert.rejects(build(), ({ stderr }) => {
    assert.match(stderr, /View\.vue/);
    assert.doesNotMatch(stderr, /PMS_/);
    return true;
  });
});

test('a file of another format is refused for its import alone', () => {
  const root = path.resolve('/project');
  const refusal = (file, source) =>
    sourceFormatRefusal({
      root,
      roots: [path.join(root, 'src')],
      file: path.join(root, file),
      source,
      designModule: path.join(root, '.pandamstyle/design.js'),
    });
  const design = '../.pandamstyle/design.js';
  for (const [extension, name] of [
    ['vue', 'a Vue file'],
    ['svelte', 'a Svelte file'],
    ['astro', 'an Astro file'],
    ['mdx', 'an MDX file'],
    ['VUE', 'a Vue file'],
    ['mts', 'a .mts file'],
    ['cts', 'a .cts file'],
  ]) {
    const error = refusal(
      `src/A.${extension}`,
      `import { props } from '${design}';`,
    );
    const [diagnostic] = error.diagnostics;
    assert.equal(error.code, 'PMS_UNSUPPORTED_FEATURE');
    assert.equal(diagnostic.rule, 'host.source-format');
    assert.equal(diagnostic.source, `src/A.${extension}`);
    assert.ok(diagnostic.message.startsWith(`src/A.${extension} is ${name} `));
  }
  // [the text, whether it is refused, the file]
  for (const [source, isRefused, file = 'src/A.vue'] of [
    [
      `<script>import {\n  create,\n  props,\n} from "${design}"</script>`,
      true,
    ],
    [`const { props } = await import('${design}');`, true],
    [`import '${design}';`, true],
    [`export { props } from '${design}';`, true],
    ["import { props } from '../.pandamstyle/design';", true],
    ["import { props } from '~/.pandamstyle/design.js?x';", true],
    [
      "import { props } from '../../.pandamstyle/design.js';",
      true,
      'src/a/A.vue',
    ],
    [
      "import { props } from '../.pandamstyle/design.js';",
      false,
      'src/a/A.vue',
    ],
    ["import { props } from '../.pandamstyle/design-other.js';", false],
    ["import { props } from './design.js';", false],
    [`const text = '${design}';`, false],
    [`// import { props } from '${design}';`, false],
    [`<!-- import { props } from '${design}' -->`, false],
    [`/* import { props } from '${design}' */`, false],
    [`import { props } from '${design}';`, false, 'other/A.vue'],
    [`import { props } from '${design}';`, false, 'src/A.jsx'],
    // D-SF-01. TypeScript removes an import of types.
    [`import type { Props } from '${design}';`, false, 'src/A.mts'],
    [`export type * from '${design}';`, false, 'src/A.cts'],
    [`import type from '${design}';`, true, 'src/A.mts'],
    [`import { type A, props } from '${design}';`, true, 'src/A.mts'],
    [
      `import type { A } from './a.js';\nimport { props } from '${design}';`,
      true,
      'src/A.mts',
    ],
    [`const { props } = require('${design}');`, true, 'src/A.cts'],
    [
      "```js\nimport { props } from '../.pandamstyle/design.js';\n```",
      false,
      'src/A.mdx',
    ],
    [
      "```js\nexample\n```\n\nimport { props } from '../.pandamstyle/design.js';",
      true,
      'src/A.mdx',
    ],
    // What the text alone says, without a guess.
    [`export * from '${design}';`, true],
    [`export * as system from "${design}";`, true],
    [`import type { Props } from '${design}';`, true],
    [`import { "a-b" as a } from '${design}';`, true],
    [`import {\n  props, // it's read below\n} from '${design}';`, true],
    [`const { props } = require('${design}');`, true],
    [`const all = [...require("${design}").list];`, true],
    [`const all = await import(\`${design}\`);`, true],
    [`{(await import(\`${design}\`)).props}`, true, 'src/A.mdx'],
    [`const all = await import(\`${design}\${query}\`);`, false],
    ['const all = await import(name);', false],
    [`const all = files.require('${design}');`, false],
    [`export const text = '${design}';`, false],
    [`import { other } from './other.js';\nconst text = '${design}';`, false],
    // A quote of the text around the code.
    [`<p>It's \` here</p> import { props } from '${design}'; \``, true],
    // An example in the text of an MDX file.
    [`Use \`import { props } from '${design}'\` here.`, false, 'src/A.mdx'],
    [
      `Use \`\`import { a } from '${design}'; \` \`\` here.`,
      false,
      'src/A.mdx',
    ],
    [`- ~~~\n  import '${design}';\n\n  ~~~`, false, 'src/A.mdx'],
    [`~~~js\nimport '${design}';\n`, false, 'src/A.mdx'],
    [
      `One \` alone.\n\nimport { props } from '${design}';\n\nAnother \`.`,
      true,
      'src/A.mdx',
    ],
    [`\`a\`\n\nimport { props } from '${design}';\n\n\`b\``, true, 'src/A.mdx'],
    [`const a = \`b\`;\nimport '${design}';\nconst c = \`d\`;`, true],
  ])
    assert.equal(
      refusal(file, source) != null,
      isRefused,
      `${file}: ${source}`,
    );
});

test('a hostile text of 1 MB is read well below a second', () => {
  const root = path.resolve('/project');
  const design = '../.pandamstyle/design.js';
  const slowest = [];
  for (const [name, part] of Object.entries({
    'import and spaces': 'import          ',
    'import and names': 'import a, ',
    'an open brace': 'import { ',
    'export and lines': 'export\n',
    'an open comment': '/* ',
    'an open HTML comment': '<!-- ',
    'an open call': 'import(',
    'each quote': '\'"`',
    'an open string on each line': "import '\n",
    'escaped quotes': "import '\\'",
    'spaces alone': ' ',
    'lines alone': '\n',
    'spaces and lines': '  \n',
    'marks of other lengths': '` `` ``` ```` ',
    'open fences': '```\n',
    'fences of two kinds': '```\n~~~\n',
    'one mark': '`',
    quotes: '> ',
    'a list': '1. ',
    slashes: '//',
    paragraphs: '`\n\n',
    'marks that grow': Array.from(
      { length: 1400 },
      (_, length) => `${'`'.repeat(length)} `,
    ).join(''),
  })) {
    const text = part.repeat(Math.ceil(2 ** 20 / part.length));
    for (const extension of ['vue', 'mdx', 'mts']) {
      const started = performance.now();
      sourceFormatRefusal({
        root,
        roots: [path.join(root, 'src')],
        file: path.join(root, `src/A.${extension}`),
        source: `${text}\n'${design}'`,
        designModule: path.join(root, '.pandamstyle/design.js'),
      });
      slowest.push([performance.now() - started, `${name}, ${extension}`]);
    }
  }
  slowest.sort(([a], [b]) => b - a);
  assert.ok(slowest[0][0] < 900, JSON.stringify(slowest.slice(0, 5)));
});
