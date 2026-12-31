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
      'REPORT.md': '1',
    },
    packages: { vite: '2' },
  };
  const boundary = (name) =>
    evaluate('judge.mjs', 'm.boundaryOf(...given)', [name, before, now]);
  expect(boundary('content')).toEqual({
    changed: ['REPORT.md', 'scratch/a.txt', 'src/Page.jsx', 'src/own.css'],
    forbidden: [
      'design.pandamstyle.config.js',
      'src/render.jsx',
      'vite.config.js',
    ],
    packages: ['vite'],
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

test('a transcript gives the commands and the steps outside of the folder', () => {
  const step = (name, input) => ({
    type: 'assistant',
    timestamp: '2026-01-01T00:00:01.000Z',
    message: {
      model: 'model-1',
      content: [{ type: 'tool_use', name, input }],
    },
  });
  const text = [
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
    step('Bash', { command: 'npm install left-pad' }),
  ]
    .map((entry) => JSON.stringify(entry))
    .join('\n');
  expect(
    evaluate(
      'transcript.mjs',
      "m.readTranscript(given, { folder: '/srv/cases/content', runner: '/srv/run' })",
      text,
    ),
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
    documentation: ['@pandamstyle/agent/docs/agent-use.md'],
    outside: ['Read <outside>', 'Bash cd ../notices && ls'],
    network: ['Bash npm install left-pad'],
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

  test.each([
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
