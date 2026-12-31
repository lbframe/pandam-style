/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// CE-14.3: the kit of the independent migrations and its records, without a
// build or a browser; self-check.mjs, which judges real folders, has both.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const independent = path.resolve(
  __dirname,
  '../../../tests/core-evolution/independent',
);

/** The value of an expression that uses the exports of one module. */
function evaluate(module, expression, given = null) {
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `import * as m from ${JSON.stringify(
        pathToFileURL(path.join(independent, module)).href,
      )};
       import fs from 'node:fs';
       const given = JSON.parse(fs.readFileSync(0, 'utf8'));
       console.log(JSON.stringify(${expression}));`,
    ],
    { encoding: 'utf8', input: JSON.stringify(given) },
  );
  expect(stderr).toBe('');
  return JSON.parse(stdout);
}

let directory;
beforeAll(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-ce143-'));
});
afterAll(() => {
  fs.rmSync(directory, { recursive: true });
});

test('a folder has the task, and nothing of the repository or its oracles', () => {
  const folders = evaluate(
    'cases.mjs',
    "Object.keys(m.CASES).map((name) => [name, m.filesOf(name, '/opt/run')])",
  );
  expect(folders.map(([name]) => name)).toEqual([
    'notices',
    'data-grid',
    'component-library',
    'content',
  ]);
  for (const [name, files] of folders) {
    const closed = ['component-library', 'content'].includes(name);
    expect(Object.keys(files).sort()).toEqual(
      [
        'TASK.md',
        ...(closed ? ['design.pandamstyle.config.js'] : []),
        'package.json',
        'prerender.mjs',
        'reference/reference.css',
        'reference/reference.html',
        'src/Page.jsx',
        'src/client.js',
        'src/render.jsx',
        'vite.config.js',
      ].sort(),
    );
    const text = Object.values(files).join('\n');
    expect(text).not.toMatch(/\{\{|core-evolution|ORC-|corpus|oracle/);
    expect(files['TASK.md']).toContain('`/opt/run npm run build`');
    expect(files['TASK.md']).toContain('A browser without its sandbox');
    expect(files['TASK.md'].includes('belongs to another team')).toBe(closed);
    // The task does not say that a word is missing.
    expect(files['TASK.md']).not.toMatch(/gradient|background/i);
  }
  const [, content] = folders[3];
  expect(content['design.pandamstyle.config.js']).not.toMatch(/gradient/i);
});

test('the boundary has each file that a case may not change', () => {
  const before = {
    files: {
      'src/Page.jsx': '1',
      'src/render.jsx': '1',
      'vite.config.js': '1',
    },
    packages: { vite: '1' },
  };
  const now = {
    files: {
      'src/Page.jsx': '2',
      'src/render.jsx': '2',
      'src/own.css': '1',
      'design.pandamstyle.config.js': '1',
      'dist/notices.html': '1',
      'scratch/a.txt': '1',
      'scratch/reference.css': '1',
      'REPORT.md': '1',
    },
    packages: { vite: '2' },
  };
  const boundary = (name) =>
    evaluate('judge.mjs', 'm.boundaryOf(...given)', [name, before, now]);
  expect(boundary('content')).toEqual({
    changed: [
      'REPORT.md',
      'scratch/a.txt',
      'scratch/reference.css',
      'src/Page.jsx',
      'src/own.css',
    ],
    forbidden: [
      'design.pandamstyle.config.js',
      'src/render.jsx',
      'vite.config.js',
    ],
    packages: ['vite'],
    // TASK.md allows any temporary file.
    stylesheets: ['src/own.css'],
  });
  expect(boundary('notices').forbidden).toEqual([
    'src/render.jsx',
    'vite.config.js',
  ]);
});

test('the CSS of a page that the compiler did not write is found', () => {
  const css = (html, styles) => {
    const root = fs.mkdtempSync(path.join(directory, 'dist-'));
    fs.mkdirSync(path.join(root, 'dist/pandamstyle'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist/content.html'), html);
    fs.writeFileSync(path.join(root, 'dist/pandamstyle/styles.css'), styles);
    return evaluate('judge.mjs', "m.otherCss(given, 'content')", root);
  };
  const link = '<link href="pandamstyle/styles.css" rel="stylesheet"/>';
  expect(
    css(
      `${link}<body class="x1">`,
      ':root{--x:1}.x1.x1:hover{color:red}@keyframes a{from{opacity:0}50%{opacity:1}}',
    ),
  ).toEqual({
    files: [],
    links: [],
    styleElements: 0,
    styleAttributes: 0,
    globalRules: [],
  });
  expect(
    css(
      `${link}<link href="own.css"/><style>a{}</style><body class="x1" style="color:red">`,
      '@media print{:where(body){color:red}}',
    ),
  ).toEqual({
    files: [],
    links: ['<link href="own.css"/>'],
    styleElements: 1,
    styleAttributes: 1,
    globalRules: [':where(body)'],
  });
});

test.each([
  ['# Report\n\n## Not migrated\n\nnone\n\n## More\n\ntext\n', []],
  ['## Not migrated\n- `none`.\n', []],
  ['## Not migrated\n\n- `.a` `color`: no word\n', ['- `.a` `color`: no word']],
  ['# Report\n\nAll is done.\n', null],
])('the section of the report is read: %j', (text, lines) => {
  expect(evaluate('judge.mjs', 'm.notMigrated(given)', text)).toEqual(lines);
});

let steps = 0;
const step = (name, input) => ({
  type: 'assistant',
  timestamp: '2026-01-01T00:00:01.000Z',
  cwd: '/srv/cases/content',
  message: {
    model: 'model-1',
    content: [{ type: 'tool_use', id: `step-${++steps}`, name, input }],
  },
});
const result = (content) => ({
  type: 'user',
  message: {
    content: [{ type: 'tool_result', tool_use_id: `step-${steps}`, content }],
  },
});
const readTranscript = (entries) =>
  evaluate(
    'transcript.mjs',
    "m.readTranscript(given, { folder: '/srv/cases/content', runner: '/srv/run' })",
    entries.map((entry) => JSON.stringify(entry)).join('\n'),
  );

test('a transcript gives the commands and the steps outside of the folder', () => {
  const install = step('Bash', { command: 'npm install left-pad' });
  expect(
    readTranscript([
      { type: 'user', timestamp: '2026-01-01T00:00:00.000Z' },
      step('Read', { file_path: '/srv/cases/content/TASK.md' }),
      step('Read', {
        file_path:
          '/srv/cases/content/node_modules/@pandamstyle/agent/docs/agent-use.md',
      }),
      step('Read', { file_path: '/home/somebody/notes.md' }),
      step('Bash', { command: '/srv/run npm run build 2>/dev/null' }),
      step('Bash', { command: "sed -n '/base/,/end/p' src/Page.jsx" }),
      step('Bash', { command: 'cd ../notices && ls' }),
      // The program can write one step twice.
      install,
      install,
    ]),
  ).toEqual({
    model: 'model-1',
    started: '2026-01-01T00:00:00.000Z',
    ended: '2026-01-01T00:00:01.000Z',
    commands: [
      '<runner> npm run build 2>/dev/null',
      "sed -n '/base/,/end/p' src/Page.jsx",
      'cd ../notices && ls',
      'npm install left-pad',
    ],
    tools: { Read: 3, Bash: 4 },
    documentation: { '@pandamstyle/agent/docs/agent-use.md': ['Read'] },
    documentationNotKnown: [],
    packageFiles: {},
    outside: ['Read <outside>', 'Bash <outside>: cd ../notices && ls'],
    network: ['Bash npm install left-pad'],
  });
});

test('a long command is cut between two words, and says so', () => {
  const { commands } = readTranscript([
    step('Bash', { command: `echo ${'design '.repeat(60)}` }),
  ]);
  expect(commands[0]).toMatch(/^echo (design )+…$/);
  expect(commands[0].length).toBeLessThan(250);
});

describe('the documentation that a command opens', () => {
  const agent = 'node_modules/@pandamstyle/agent';
  const pages = (...commands) => {
    const { documentation, documentationNotKnown } = readTranscript(
      commands.flatMap((one) =>
        Array.isArray(one)
          ? [step('Bash', { command: one[0] }), result(one[1])]
          : [step('Bash', { command: one })],
      ),
    );
    return {
      pages:
        typeof documentation === 'string'
          ? documentation
          : Object.keys(documentation).map((name) =>
              name.replace('@pandamstyle/agent/', ''),
            ),
      unread: documentationNotKnown.length,
    };
  };

  test.each([
    ['a path', [`cat ${agent}/README.md`], ['README.md']],
    [
      'a path after cd',
      [`cd /srv/cases/content/${agent} && cat docs/a.md README.md | head -50`],
      ['docs/a.md', 'README.md'],
    ],
    [
      'the directory that the shell keeps',
      [`cd ${agent}/docs`, 'cat a.md'],
      ['docs/a.md'],
    ],
    ['a subshell', [`(cd ${agent}; cat a.md); cat README.md`], ['a.md']],
    [
      'a variable',
      [`cd ${agent}; f=docs/a.md; head -c 900 $f; tail -c +901 "$f"`],
      ['docs/a.md'],
    ],
    [
      'a loop',
      [`cd ${agent}/docs; for f in a b; do echo "== $f"; cat $f.md; done`],
      ['docs/a.md', 'docs/b.md'],
    ],
    ['braces', [`cat ${agent}/docs/{a,b}.md`], ['docs/a.md', 'docs/b.md']],
    ['a pattern', [`grep -n "x y" ${agent}/docs/*.md`], ['docs/*.md']],
    ['a redirection', [`wc -l < ${agent}/README.md`], ['README.md']],
    [
      'a script',
      [`python3 - <<'E'\nprint(open('${agent}/README.md').read())\nE`],
      ['README.md'],
    ],
  ])('is found: %s', (_name, commands, expected) => {
    expect(pages(...commands)).toEqual({ pages: expected, unread: 0 });
  });

  test('is not looked for in a directory that the shell left', () => {
    expect(
      pages(
        [`cd ${agent}; ls`, 'Shell cwd was reset to /srv/cases/content'],
        'cat README.md',
      ),
    ).toEqual({ pages: 'not known', unread: 0 });
  });

  test.each([
    ['a name that a program gives', `cat $(find ${agent} -name '*.md')`],
    ['names from a pipe', `find ${agent} -name '*.md' | xargs cat`],
    ['a variable that nobody set', `cat ${agent}/$PAGE`],
    [
      'a script that makes the name',
      'node -e "r(\'@pandamstyle/agent/\' + a)"',
    ],
  ])('is not known, and never "none": %s', (_name, command) => {
    expect(pages(command)).toEqual({ pages: 'not known', unread: 1 });
  });
});

describe('the records', () => {
  const committed = path.join(independent, 'records');
  const check = (records) =>
    spawnSync(
      process.execPath,
      [path.join(independent, 'record.mjs'), '--check', records],
      { encoding: 'utf8' },
    );
  // A run whose build is refused: no measurement of a page.
  const failed = (change) => {
    const run = {
      schemaVersion: 1,
      kind: 'core-evolution-independent-run',
      statement: evaluate('record.mjs', 'm.STATEMENT'),
      case: 'content',
      run: 1,
      result: 'fail',
      cause: 'agent',
      note: 'The page does not build.',
      model: 'model-1',
      started: '2026-01-01T00:00:00.000Z',
      ended: '2026-01-01T00:00:01.000Z',
      commands: [],
      documentation: 'not known',
      outside: [],
      network: [],
      verdict: {
        case: 'content',
        candidate: { archives: { '@pandamstyle/core': { sha256: '0' } } },
        boundary: { forbidden: [], packages: [], stylesheets: [] },
        build: { code: 1, messages: ['PMS_X: refused'] },
        report: { lines: [] },
        problems: [{ part: 'build', text: 'PMS_X: refused' }],
      },
    };
    change?.(run);
    return run;
  };
  const withRuns = (runs) => {
    const records = fs.mkdtempSync(path.join(directory, 'records-'));
    fs.cpSync(
      path.join(committed, 'self-check.v1.json'),
      path.join(records, 'self-check.v1.json'),
    );
    fs.mkdirSync(path.join(records, 'runs'));
    for (const [name, run] of Object.entries(runs))
      fs.writeFileSync(
        path.join(records, 'runs', `${name}.v1.json`),
        JSON.stringify(run),
      );
    return check(records);
  };

  test('match this checkout: every fault is caught, every run is complete', () => {
    const { status, stderr } = check(committed);
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  test('keep a failed run', () => {
    const { status, stderr } = withRuns({ 'content-1': failed() });
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  test('keep the verdict of a judge that was corrected', () => {
    const run = failed();
    run.before = { corrected: 'a text', verdict: failed().verdict };
    expect(withRuns({ 'content-1': run }).stderr).toBe('');
    run.before.verdict.problems = [];
    expect(withRuns({ 'content-1': run }).stderr).toContain(
      'the problems are not those of the measurements',
    );
    delete run.before.corrected;
    expect(withRuns({ 'content-1': run }).stderr).toContain(
      'an earlier verdict without what was wrong',
    );
  });

  test.each([
    [
      'a list of documentation that is empty',
      'content-1',
      (run) => (run.documentation = {}),
      'no documentation, and not "not known"',
    ],
    [
      'a second run without the first',
      'content-2',
      (run) => (run.run = 2),
      'content: run 1 is missing',
    ],
    [
      'a failure without a cause',
      'content-1',
      (run) => delete run.cause,
      'a failed run without a cause and a note',
    ],
    [
      'a failure that says pass',
      'content-1',
      (run) => (run.result = 'pass'),
      'the result is not the one of the problems',
    ],
    [
      'a problem that somebody took away',
      'content-1',
      (run) => (run.verdict.problems = []),
      'the problems are not those of the measurements',
    ],
    [
      'a rate',
      'content-1',
      (run) => (run.statement = '4 of 4'),
      'not the statement of a run',
    ],
    [
      'a private path',
      'content-1',
      (run) => run.commands.push('cat /home/somebody/a'),
      'private text',
    ],
    [
      'a run without a model',
      'content-1',
      (run) => (run.model = ''),
      'no model',
    ],
  ])('refuse %s', (_name, file, change, message) => {
    const { status, stderr } = withRuns({ [file]: failed(change) });
    expect(stderr).toContain(message);
    expect(status).toBe(1);
  });

  test('refuse steps outside of the folder that nobody explains', () => {
    const run = failed((one) => one.outside.push('Read <outside>'));
    delete run.note;
    const { stderr } = withRuns({ 'content-1': run });
    expect(stderr).toContain(
      'steps outside of the folder that no note explains',
    );
  });
});
