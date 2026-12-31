/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// One Vite development server takes a sequence of saved edits. After each one,
// everything that it generated, serves and renders is compared, byte for byte,
// with a clean build of the same sources in another directory and process.
//
//   node session.mjs <installed application> <work directory> <report>

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMain } from '../../../tools/pms/is-main.mjs';
import {
  applyEdits,
  build,
  generated,
  must,
  pool,
  sha256,
  variant,
} from './build.mjs';

const DEFINITION = 'design.pandamstyle.config.js';
const SHELL = 'src/AppShell.jsx';
const TIMEOUT = 15000;
// It holds the counters of the last incremental run, and absolute paths.
const REPORT = 'build-report.json';

const NOTE = `import { create, props, token } from './ds.js';

const styles = create({ note: { padding: token('spacing.xl') } });

export const Note = () => <p {...props(styles.note)}>Note</p>;
`;
const edit = (file, from, to) => ({ file, from, to });

/** `edits` are applied on top of the ones before; `refused` must not compile. */
export const STEPS = [
  {
    name: 'token value',
    edits: [
      edit(
        DEFINITION,
        "accent: { value: '#3e563f' }",
        "accent: { value: '#2f5a78' }",
      ),
    ],
  },
  {
    name: 'theme value',
    edits: [
      edit(
        DEFINITION,
        "colors: { panel: { value: '#1f2421' } }",
        "colors: { panel: { value: '#304431' } }",
      ),
    ],
  },
  {
    name: 'branch of a conditional token',
    edits: [
      edit(
        DEFINITION,
        "default: '#eef1ea', narrow: '#dce5d6'",
        "default: '#eef1ea', narrow: '#e3e8dc'",
      ),
    ],
  },
  {
    name: 'track list',
    edits: [
      edit(
        DEFINITION,
        "value: [token('sizes.rail'), { min: 0, max: '1fr' }]",
        "value: [token('sizes.rail'), { min: '10rem', max: '1fr' }]",
      ),
    ],
  },
  {
    name: 'shadow',
    edits: [
      edit(DEFINITION, "y: token('spacing.xs')", "y: token('spacing.sm')"),
    ],
  },
  {
    name: 'gradient',
    edits: [edit(DEFINITION, "direction: '90deg'", "direction: '45deg'")],
  },
  {
    name: 'approval added, and used',
    edits: [
      edit(
        DEFINITION,
        "values: ['pointer', 'not-allowed',",
        "values: ['help', 'pointer', 'not-allowed',",
      ),
      edit(SHELL, 'presence: {\n', "presence: {\n    cursor: 'help',\n"),
    ],
  },
  {
    name: 'approval removed, with its use',
    edits: [
      edit(SHELL, "    cursor: 'help',\n", ''),
      edit(
        DEFINITION,
        "values: ['help', 'pointer', 'not-allowed',",
        "values: ['pointer', 'not-allowed',",
      ),
    ],
  },
  {
    name: 'approval removed while a page uses it',
    refused: true,
    edits: [edit(DEFINITION, "    resize: { values: ['vertical'] },\n", '')],
  },
  {
    name: 'the approval restored',
    edits: [
      edit(
        DEFINITION,
        "    scrollbarGutter: { values: ['stable'] },\n",
        "    resize: { values: ['vertical'] },\n    scrollbarGutter: { values: ['stable'] },\n",
      ),
    ],
  },
  {
    name: 'style of a page',
    edits: [
      edit(
        SHELL,
        "minHeight: token('sizes.feed-item')",
        "minHeight: token('sizes.touch-target')",
      ),
    ],
  },
  {
    name: 'recipe',
    edits: [
      edit(
        DEFINITION,
        "paddingInline: token('spacing.lg')",
        "paddingInline: token('spacing.xl')",
      ),
    ],
  },
  {
    name: 'pattern parameter',
    edits: [
      edit(
        'src/Extras.jsx',
        "patterns.stack({ gap: token('spacing.xs') })",
        "patterns.stack({ gap: token('spacing.sm') })",
      ),
    ],
  },
  {
    name: 'resource renamed, with its use',
    edits: [
      edit(DEFINITION, '    pulse: {\n', '    heartbeat: {\n'),
      edit(SHELL, "['$resource', 'pulse']", "['$resource', 'heartbeat']"),
    ],
  },
  {
    name: 'condition',
    edits: [edit(DEFINITION, '(max-width: 900px)', '(max-width: 880px)')],
  },
  {
    name: 'unknown token in a page',
    refused: true,
    edits: [
      edit(
        SHELL,
        "maxWidth: token('sizes.toast')",
        "maxWidth: token('sizes.notice')",
      ),
    ],
  },
  {
    name: 'the refused edit corrected',
    edits: [
      edit(
        SHELL,
        "maxWidth: token('sizes.notice')",
        "maxWidth: token('sizes.form')",
      ),
    ],
  },
  {
    name: 'file added, and used',
    files: { 'src/Note.jsx': NOTE },
    edits: [
      edit(
        'src/Extras.jsx',
        'import { Head }',
        "import { Note } from './Note.jsx';\nimport { Head }",
      ),
      edit(
        'src/Extras.jsx',
        '        </section>\n',
        '        </section>\n        <Note />\n',
      ),
    ],
  },
  {
    name: 'file removed, with its use',
    edits: [
      edit('src/Extras.jsx', "import { Note } from './Note.jsx';\n", ''),
      edit('src/Extras.jsx', '        <Note />\n', ''),
    ],
    files: { 'src/Note.jsx': null },
  },
];

function apply(root, step) {
  applyEdits(root, step.edits);
  for (const [file, text] of Object.entries(step.files ?? {}))
    if (text == null) fs.rmSync(path.join(root, file));
    else fs.writeFileSync(path.join(root, file), text);
}

const PAGE_NAMES = ['app-shell', 'forms', 'extras'];

/** The clean build of the state after each step: `output name -> sha256`. */
async function cleanBuilds(app, work) {
  const roots = STEPS.map((_, i) => {
    const root = variant(app, path.join(work, 'clean', String(i)));
    for (const step of STEPS.slice(0, i + 1)) apply(root, step);
    return root;
  });
  const first = variant(app, path.join(work, 'clean', 'start'));
  return pool([first, ...roots], 4, async (root) => {
    const { code, messages } = await build(root);
    if (code !== 0) return { messages };
    const files = generated(root);
    delete files[REPORT];
    const dist = (name) =>
      sha256(fs.readFileSync(path.join(root, 'dist', name)));
    return {
      messages,
      outputs: {
        ...files,
        'served stylesheet': dist('pandamstyle/styles.css'),
        ...Object.fromEntries(
          PAGE_NAMES.map((name) => [`page ${name}`, dist(`${name}.html`)]),
        ),
      },
    };
  });
}

/** What the development server generated, serves and renders now. */
async function sessionOutputs(server, root) {
  const module = await server.ssrLoadModule('/src/render.jsx');
  const html = await server.transformIndexHtml(
    '/',
    '<html><head></head></html>',
  );
  const href = /href="([^"]*)"[^>]*data-pandamstyle/.exec(html)[1];
  const origin = server.resolvedUrls.local[0];
  const response = await fetch(new URL(href, origin));
  const files = generated(root);
  delete files[REPORT];
  return {
    ...files,
    'served stylesheet': sha256(await response.text()),
    ...Object.fromEntries(
      PAGE_NAMES.map((name) => [`page ${name}`, sha256(module.pages[name]())]),
    ),
  };
}

const differences = (a, b) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((name) => a[name] !== b[name])
    .sort();
const code = (message) => /PMS_[A-Z_]+/.exec(message)?.[0] ?? null;

async function main([app, work, report]) {
  const root = fs.realpathSync(variant(app, path.join(work, 'session')));
  process.chdir(root);
  const clean = await cleanBuilds(app, work);
  const { createServer } = await import(
    pathToFileURL(path.join(app, 'node_modules/vite/dist/node/index.js')).href
  );
  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.js'),
    logLevel: 'silent',
    // Below the ephemeral ports, which the static servers of the check take.
    server: { host: '127.0.0.1', port: 5173, strictPort: false },
  });
  const rows = [];
  try {
    await server.listen();
    let last = await sessionOutputs(server, root);
    rows.push({
      edit: 'none: the start of the session',
      changed: Object.keys(last).length,
      different: differences(last, clean[0].outputs),
    });
    const sleep = () => new Promise((resolve) => setTimeout(resolve, 50));
    for (const [i, step] of STEPS.entries()) {
      const expected = clean[i + 1];
      if ((expected.outputs == null) !== (step.refused === true))
        throw new Error(`${step.name}: ${JSON.stringify(expected.messages)}`);
      apply(root, step);
      const start = Date.now();
      if (step.refused) {
        // The session refuses too, and its last accepted output stays. The two
        // codes are recorded: the server does not give the one of the cause.
        let error = null;
        while (error == null && Date.now() - start < TIMEOUT)
          try {
            await sessionOutputs(server, root);
            await sleep();
          } catch (refusal) {
            error = refusal;
          }
        const now = generated(root);
        delete now[REPORT];
        const kept = Object.fromEntries(
          Object.entries(last).filter(
            ([name]) => !/^(page|served) /.test(name),
          ),
        );
        rows.push({
          edit: step.name,
          refused: true,
          code: {
            session: code(String(error?.message)),
            clean: code(expected.messages[0]),
          },
          message: expected.messages[0],
          different: [
            ...differences(now, kept),
            ...(error == null ? ['not refused'] : []),
          ],
        });
        continue;
      }
      let now = null;
      let different = ['not taken'];
      while (different.length > 0 && Date.now() - start < TIMEOUT) {
        await sleep();
        try {
          now = await sessionOutputs(server, root);
          different = differences(now, expected.outputs);
        } catch (error) {
          // Two files of one edit are saved one after the other.
          different = [String(error.message).split('\n')[0]];
        }
      }
      rows.push({
        edit: step.name,
        changed: now == null ? 0 : differences(now, last).length,
        compared: Object.keys(expected.outputs).length,
        different,
      });
      last = now ?? last;
    }
  } finally {
    await server.close();
  }
  const result = {
    host: 'vite development server',
    excluded: {
      [REPORT]: 'counters of the last incremental run, and absolute paths',
    },
    summary: {
      edits: STEPS.length,
      accepted: STEPS.filter((s) => !s.refused).length,
      refused: STEPS.filter((s) => s.refused).length,
      different: rows.filter((r) => r.different.length > 0).length,
      withoutEffect: rows.filter((r) => r.changed === 0).length,
    },
    rows,
  };
  fs.writeFileSync(report, JSON.stringify(result));
}

/** Runs the session in its own process, from the directory of its project. */
export async function compareSession(app, work) {
  const report = path.join(work, 'session.json');
  await must(process.execPath, [
    fileURLToPath(import.meta.url),
    app,
    work,
    report,
  ]);
  return JSON.parse(fs.readFileSync(report, 'utf8'));
}

if (isMain(import.meta.url))
  main(process.argv.slice(2)).then(
    () => process.exit(0),
    (error) => {
      console.error(error.stack);
      process.exit(1);
    },
  );
