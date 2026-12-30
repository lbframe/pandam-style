/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-13.2: component tests of a React project with Vitest, which reads the
// `vite.config.js` of the application.
//
//   node qualify-vitest.mjs <report.json>
//
// It runs as a copy in an external consumer that has the archives, Vite,
// Vitest, React, React Testing Library and jsdom installed. A test writes what
// it sees in `task.meta`; a reporter sends that and the state of each run. In
// watch mode only the first run after a save counts: Vitest starts no other.

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const consumer = path.dirname(fileURLToPath(import.meta.url));
const VITEST = path.join(consumer, 'node_modules/vitest/vitest.mjs');
const DESIGN = '../.pandamstyle/design.pandamstyle.js';
const DEADLINE_MS = 60_000;

const REPORTER = `const messages = (errors) => (errors ?? []).map(({ message }) => String(message));
export default class {
  onTestRunEnd(modules, unhandled) {
    process.send({ type: 'run', unhandled: messages(unhandled), files: modules.map((module) => ({
      project: module.project.name, file: module.relativeModuleId, state: module.state(), errors: messages(module.errors()),
      tests: [...module.children.allTests()].map((test) => ({
        name: test.name, state: test.result().state, errors: messages(test.result().errors), seen: test.meta().seen })) })) });
  }
  onWatcherStart() { process.send({ type: 'waiting' }); }
}
`;

const config = (
  more = '',
  plugin = true,
) => `import react from '@vitejs/plugin-react';
import { pandamstyle } from '@pandamstyle/vite';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  plugins: [${plugin ? "pandamstyle({ definition: './design/system.js', roots: ['./src'] }), " : ''}react()],
  test: { environment: 'jsdom', css: true, setupFiles: ['./test/setup.js'], ${more} },
});
`;

const FILES = {
  'package.json': '{"private":true,"type":"module"}\n',
  'vite.config.js': config(),
  'test/setup.js': `import '../.pandamstyle/styles.css';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
afterEach(cleanup);
`,
  'design/scale.js': "export const gap = '16px';\n",
  'design/system.js': `import { token } from '@pandamstyle/compiler/config';
import { gap } from './scale.js';
const open = (value) => ({ value, visibility: 'public' });
export default {
  systemId: 'vitest@1',
  tokens: {
    spacing: { sm: open('8px'), md: open(gap) },
    colors: { ink: open('#0b1120') },
  },
  themes: { light: { tokens: {} }, dark: { tokens: { colors: { ink: { value: '#e2e8f0' } } } } },
  recipes: { button: {
    base: { color: token('colors.ink') },
    variants: { size: { sm: { padding: token('spacing.sm') }, md: { padding: token('spacing.md') } } },
    defaultVariants: { size: 'md' },
  } },
};
`,
  'src/Button.jsx': `import { props, recipes, themes } from '${DESIGN}';
export const Button = ({ size, dark }) => (
  <div data-testid="theme" {...props(dark ? themes.dark : themes.light)}><button {...props(recipes.button({ size }))}>Send</button></div>
);
`,
  'src/Label.tsx': `import { create, props, token } from '${DESIGN}';
const styles = create({ label: { marginTop: token('spacing.md') } });
export function Label({ text }: { text: string }) {
  return <p {...props(styles.label)}>{text}</p>;
}
`,
  'src/button.test.jsx': `import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { manifest, props, recipes, token } from '${DESIGN}';
import { Button } from './Button.jsx';
test('the button has its variant', ({ task }) => {
  render(<Button size="sm" dark />);
  const { className } = screen.getByRole('button', { name: 'Send' });
  expect(className).toBe(props(recipes.button({ size: 'sm' })).className);
  expect(className).not.toBe(props(recipes.button()).className);
  const variable = token('spacing.md').slice(4, -1);
  task.meta.seen = {
    className,
    theme: screen.getByTestId('theme').className,
    digest: manifest.registryDigest,
    gap: getComputedStyle(document.documentElement).getPropertyValue(variable),
    padding: getComputedStyle(screen.getByRole('button')).padding,
    small: token('spacing.sm'),
    rules: [...document.styleSheets].reduce((sum, { cssRules }) => sum + cssRules.length, 0),
  };
});
test('a value outside the variants is refused', () => {
  expect(() => render(<Button size="huge" />)).toThrow('PMS_INVALID_VARIANT_VALUE');
});
`,
  // Its styles are static: what it compiles to does not import the design system.
  'src/label.test.tsx': `import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Label } from './Label.tsx';
test('the label has its style', ({ task }) => {
  render(<Label text="Name" />);
  const { className } = screen.getByText('Name');
  expect(className).not.toBe('');
  const css = [...document.styleSheets].flatMap(({ cssRules }) => [...cssRules]).map(({ cssText }) => cssText);
  task.meta.seen = { className, rule: css.find((rule) => rule.startsWith(\`.\${className}:\`)) };
});
`,
};

const children = new Set();
function kill(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // The group is gone.
  }
}
process.on('exit', () => children.forEach(kill));

/** A directory of its own below the consumer, which has the packages. */
function project(name, changes = {}) {
  const root = path.join(consumer, 'vitest-cases', name);
  fs.rmSync(root, { recursive: true, force: true });
  const file = (relative) => path.join(root, relative);
  const write = (relative, text) => {
    fs.mkdirSync(path.dirname(file(relative)), { recursive: true });
    fs.writeFileSync(file(relative), text);
  };
  for (const [relative, text] of Object.entries({ ...FILES, ...changes }))
    if (text != null) write(relative, text);

  function start(args) {
    const child = fork(
      VITEST,
      [...args, `--reporter=${path.join(consumer, 'vitest-reporter.mjs')}`],
      {
        cwd: root,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      },
    );
    children.add(child);
    const output = [];
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data) => output.push(String(data)));
    const events = [];
    const waiter = { wake() {} };
    child.on('message', (event) => {
      events.push(event);
      waiter.wake();
    });
    const closed = new Promise((resolve) =>
      child.once('close', (status) => {
        children.delete(child);
        resolve(status);
        waiter.wake();
      }),
    );
    // The deadline only ends a check that has failed.
    async function until(ready, what) {
      const end = Date.now() + DEADLINE_MS;
      while (!ready()) {
        const left = end - Date.now();
        assert.ok(
          left > 0 && children.has(child),
          `${name}: ${what}\n${output.join('').slice(-4000)}`,
        );
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, left);
          waiter.wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    }
    return { child, closed, events, until, output: () => output.join('') };
  }

  return {
    root,
    write,
    read: (relative) => fs.readFileSync(file(relative), 'utf8'),
    replace(relative, from, to) {
      const text = this.read(relative);
      assert.ok(text.includes(from), `${relative} has no ${from}`);
      write(relative, text.replace(from, to));
    },
    /** One `vitest run`: its exit status and its only run. */
    async once(...args) {
      const run = start(['run', ...args]);
      await run.until(() => !children.has(run.child), 'vitest run did not end');
      const runs = run.events.filter(({ type }) => type === 'run');
      assert.equal(runs.length, 1, run.output());
      return { status: await run.closed, ...view(runs[0]) };
    },
    /** `vitest --watch`: `after(save)` gives the first run that follows it. */
    async watch(...args) {
      const run = start(['--watch', ...args]);
      let taken = 0;
      const next = async (what) => {
        await run.until(
          () => run.events.slice(taken).some(({ type }) => type === 'waiting'),
          `Vitest ran no test after ${what}`,
        );
        const events = run.events.slice(taken);
        taken = run.events.length;
        const runs = events.filter(({ type }) => type === 'run');
        assert.equal(runs.length, 1, `${what}: ${runs.length} runs`);
        return view(runs[0]);
      };
      return {
        first: () => next('the start'),
        after(what, save) {
          save();
          return next(what);
        },
        async stop() {
          kill(run.child);
          await run.closed;
        },
      };
    },
  };
}

function view({ files, unhandled }) {
  assert.deepEqual(unhandled, []);
  const errors = files.flatMap((file) => [
    ...file.errors,
    ...file.tests.flatMap((test) => test.errors),
  ]);
  const seen = (file, name) =>
    files
      .find(
        (entry) =>
          entry.file === file && (name == null || entry.project === name),
      )
      ?.tests.find((test) => test.seen)?.seen;
  return {
    files: files.map(({ file }) => file).sort(),
    projects: files.map((entry) => entry.project).sort(),
    states: files,
    errors,
    seen,
    button: seen('src/button.test.jsx'),
    label: seen('src/label.test.tsx'),
  };
}

const BOTH = ['src/button.test.jsx', 'src/label.test.tsx'];
function passes(run, files = BOTH) {
  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.files, files);
  if ('status' in run) assert.equal(run.status, 0);
  return run;
}
/** Each file fails with the diagnostic of the compiler, and with no other. */
function refused(run, files = BOTH, reason = /^PMS_FORBIDDEN_VALUE: /) {
  assert.deepEqual(run.files, files);
  assert.ok(run.errors.length >= files.length, 'a refused revision passed');
  for (const error of run.errors) assert.match(error, reason);
  if ('status' in run) assert.equal(run.status, 1);
  return run;
}

const STATIC = "token('spacing.md')";
/** What PandamStyle has written: the output, and what is beside it. */
const outputs = ({ root }) =>
  fs.readdirSync(root).filter((name) => name.includes('.pandamstyle'));

const cases = {
  /** Without an output: edits, a refused revision, its correction. */
  async 'one-shot'() {
    const app = project('one-shot');
    const first = passes(await app.once());
    assert.equal(first.button.gap, '16px');
    assert.match(first.button.small, /^var\(--/);
    assert.notEqual(first.button.theme, '');
    app.write('design/scale.js', "export const gap = '20px';\n");
    app.replace('src/Label.tsx', STATIC, "token('spacing.sm')");
    const second = passes(await app.once());
    assert.equal(second.button.gap, '20px');
    assert.notEqual(second.button.digest, first.button.digest);
    assert.notEqual(second.label.className, first.label.className);
    app.replace('src/Label.tsx', "token('spacing.sm')", "'12px'");
    refused(await app.once());
    app.replace('src/Label.tsx', "'12px'", STATIC);
    assert.equal(
      passes(await app.once()).label.className,
      first.label.className,
    );
    assert.deepEqual(outputs(app), []);
  },

  /** What a test sees of the stylesheet. */
  async css() {
    const app = project('css', {
      // A file that asks for another environment, beside the setup file.
      'src/node.test.js': `// @vitest-environment node
import { expect, test } from 'vitest';
import { props, recipes } from '${DESIGN}';
test('has no document', () => {
  expect(typeof document).toBe('undefined');
  expect(props(recipes.button()).className).not.toBe('');
});
`,
      'design/system.js': FILES['design/system.js']
        .replace(
          'spacing: {',
          "fontFamilies: { body: open([['$resource', 'mono'], 'monospace']) },\n    spacing: {",
        )
        .replace(
          'recipes: {',
          `resources: {
    mono: { kind: 'fontFace', value: { family: 'M', faces: [{ src: [{ file: './mono.woff2' }] }] } },
    mark: { kind: 'asset', value: { file: './mark.gif' } },
  },
  recipes: {`,
        ),
      'design/mono.woff2': 'wOF2 the bytes of a font',
      'design/mark.gif': 'GIF89a the bytes of an image',
      'src/files.test.js': `import { expect, test } from 'vitest';
import { create, props, token } from '${DESIGN}';
const styles = create({ mark: { backgroundImage: ['$resource', 'mark'], fontFamily: token('fontFamilies.body') } });
test('has the files of the definition', ({ task }) => {
  expect(props(styles.mark).className).not.toBe('');
  const css = [...document.querySelectorAll('style')].map((style) => style.textContent).join('');
  task.meta.seen = { urls: [...css.matchAll(/url\\("([^"]*)"\\)/g)].map(([, url]) => url).sort() };
});
`,
    });
    const files = [
      'src/button.test.jsx',
      'src/files.test.js',
      'src/label.test.tsx',
      'src/node.test.js',
    ];
    const on = passes(await app.once(), files);
    const data = (type, file) =>
      `data:${type};base64,${fs.readFileSync(path.join(app.root, file), 'base64')}`;
    assert.deepEqual(on.seen('src/files.test.js').urls, [
      data('font/woff2', 'design/mono.woff2'),
      data('image/gif', 'design/mark.gif'),
    ]);
    assert.ok(on.button.rules > 0);
    // jsdom keeps the variable: it is no browser.
    assert.match(on.button.padding, /^var\(--/);
    assert.match(on.label.rule, /margin-top: ?var\(--/);
    app.replace('vite.config.js', 'css: true, ', '');
    const off = passes(await app.once(), files);
    assert.deepEqual(
      [off.button.rules, off.button.gap, off.button.padding, off.label.rule],
      [0, '', '', undefined],
    );
    assert.equal(off.button.className, on.button.className);
  },

  async watch() {
    const app = project('watch');
    const vitest = await app.watch();
    try {
      const first = passes(await vitest.first());
      const component = passes(
        await vitest.after('an edit of a component', () =>
          app.replace('src/Label.tsx', STATIC, "token('spacing.sm')"),
        ),
        ['src/label.test.tsx'],
      );
      assert.notEqual(component.label.className, first.label.className);
      assert.match(component.label.rule, /margin-top/);
      const definition = passes(
        await vitest.after('an edit of the definition', () =>
          app.replace('design/system.js', "open('8px')", "open('9px')"),
        ),
      );
      assert.notEqual(definition.button.digest, first.button.digest);
      assert.equal(definition.button.gap, '16px');
      const imported = passes(
        await vitest.after('an edit of a module of the definition', () =>
          app.write('design/scale.js', "export const gap = '20px';\n"),
        ),
      );
      assert.notEqual(imported.button.digest, definition.button.digest);
      assert.equal(imported.button.gap, '20px');
      refused(
        await vitest.after('a refused component', () =>
          app.replace('src/Label.tsx', "token('spacing.sm')", "'12px'"),
        ),
        ['src/label.test.tsx'],
      );
      const corrected = passes(
        await vitest.after('its correction', () =>
          app.replace('src/Label.tsx', "'12px'", STATIC),
        ),
        ['src/label.test.tsx'],
      );
      assert.equal(corrected.label.className, first.label.className);
      refused(
        await vitest.after('a refused definition', () =>
          app.write('design/scale.js', "export const gap = '20 px';\n"),
        ),
      );
      const last = passes(
        await vitest.after('its correction', () =>
          app.write('design/scale.js', "export const gap = '16px';\n"),
        ),
      );
      assert.equal(last.button.gap, '16px');
    } finally {
      await vitest.stop();
    }
  },

  /**
   * A stylesheet that a test read before is not kept: a component that comes,
   * gets another name or goes, and saves that empty the file first.
   */
  async 'new-files'() {
    const app = project('new-files');
    const vitest = await app.watch();
    const test = FILES['src/label.test.tsx'].replaceAll('Label', 'Other');
    const other = (style) =>
      FILES['src/Label.tsx']
        .replaceAll('Label', 'Other')
        .replace('marginTop', style);
    const rule = (run, file) => run.seen(file).rule;
    try {
      passes(await vitest.first());
      const added = passes(
        await vitest.after('a new component and its test', () => {
          app.write('src/Other.tsx', other('marginBottom'));
          app.write('src/other.test.tsx', test);
        }),
        ['src/other.test.tsx'],
      );
      assert.match(rule(added, 'src/other.test.tsx'), /margin-bottom/);
      const renamed = passes(
        await vitest.after('another name of both', () => {
          for (const [from, to] of [
            ['Other.tsx', 'One.tsx'],
            ['other.test.tsx', 'one.test.tsx'],
          ])
            fs.renameSync(
              path.join(app.root, 'src', from),
              path.join(app.root, 'src', to),
            );
          app.write('src/one.test.tsx', test.replace('./Other', './One'));
        }),
        ['src/one.test.tsx'],
      );
      assert.equal(
        rule(renamed, 'src/one.test.tsx'),
        rule(added, 'src/other.test.tsx'),
      );
      for (const [name, text, expected] of [
        ['src/One.tsx', other('paddingTop'), /padding-top/],
        ['src/One.tsx', other('marginBottom'), /margin-bottom/],
      ]) {
        const run = passes(
          await vitest.after('a save that empties the file first', () => {
            const handle = fs.openSync(path.join(app.root, name), 'w');
            setTimeout(() => {
              fs.writeSync(handle, text);
              fs.closeSync(handle);
            }, 4);
          }),
          ['src/one.test.tsx'],
        );
        assert.match(rule(run, 'src/one.test.tsx'), expected);
      }
    } finally {
      await vitest.stop();
    }
  },

  /**
   * Files that Vitest loads before its server has started, and an output whose
   * last directory has the name of one with tests.
   */
  async 'own-files'() {
    const nested = (text) =>
      text.replaceAll('../.pandamstyle/', '../../generated/ui/');
    const app = project('own-files', {
      ...Object.fromEntries(
        Object.keys(FILES)
          .filter((file) => file.startsWith('src/'))
          .map((file) => [file, null]),
      ),
      'src/ui/Label.tsx': nested(FILES['src/Label.tsx']),
      'src/ui/label.test.tsx': nested(FILES['src/label.test.tsx']),
      'test/setup.js': FILES['test/setup.js'].replace(
        '.pandamstyle',
        'generated/ui',
      ),
      'src/reporter.js': `import fs from 'node:fs';
export default class { onTestRunEnd() { fs.writeFileSync('reported', ''); } }
`,
      'vcs.js': 'export default { findChangedFiles: async () => [] };\n',
      'vite.config.js': config(
        "experimental: { vcsProvider: './vcs.js' }",
      ).replace(
        "roots: ['./src']",
        "roots: ['./src'], outDir: './generated/ui'",
      ),
    });
    const run = passes(await app.once('--reporter=./src/reporter.js'), [
      'src/ui/label.test.tsx',
    ]);
    assert.match(run.seen('src/ui/label.test.tsx').rule, /margin-top/);
    assert.ok(fs.existsSync(path.join(app.root, 'reported')));
    assert.ok(!fs.existsSync(path.join(app.root, 'generated')));
  },

  /** A start that is refused: Vitest does not know yet what a test imports. */
  async 'refused-start'() {
    const app = project('refused-start', {
      'src/Label.tsx': FILES['src/Label.tsx'].replace(STATIC, "'12px'"),
    });
    const vitest = await app.watch();
    try {
      refused(await vitest.first());
      app.write('src/Label.tsx', FILES['src/Label.tsx']);
      passes(
        await vitest.after('a save of the test', () =>
          app.write('src/label.test.tsx', `${FILES['src/label.test.tsx']}\n`),
        ),
        ['src/label.test.tsx'],
      );
    } finally {
      await vitest.stop();
    }
  },

  /** Four files that count in one module, with two workers. */
  async isolation() {
    const names = ['a', 'b', 'c', 'd'].map((name) => `src/${name}.test.jsx`);
    const app = project('isolation', {
      'src/button.test.jsx': null,
      'src/label.test.tsx': null,
      'src/count.js': 'export const files = [];\n',
      ...Object.fromEntries(
        names.map((name) => [
          name,
          `import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Button } from './Button.jsx';
import { files } from './count.js';
test('counts', ({ task }) => {
  files.push('${name}');
  render(<Button size="sm" />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  task.meta.seen = { files: files.length, worker: process.env.VITEST_POOL_ID, className: screen.getByRole('button').className };
});
`,
        ]),
      ),
    });
    const facts = async (...args) => {
      const run = passes(await app.once('--maxWorkers=2', ...args), names);
      const seen = names.map((name) => run.seen(name));
      assert.equal(
        new Set(seen.map(({ worker }) => worker)).size,
        2,
        'one worker ran everything',
      );
      assert.equal(new Set(seen.map(({ className }) => className)).size, 1);
      return {
        most: Math.max(...seen.map(({ files }) => files)),
        className: seen[0].className,
      };
    };
    const on = await facts();
    assert.equal(on.most, 1, 'two isolated files share a module');
    // Without isolation the files of a worker share their modules: Vitest's rule.
    const off = await facts('--no-isolate');
    assert.ok(off.most > 1);
    assert.equal(off.className, on.className);
  },

  /** Two projects, each with its own root, and two on one root. */
  async workspace() {
    const nested = (name) =>
      Object.fromEntries(
        Object.entries(FILES).map(([file, text]) => [`${name}/${file}`, text]),
      );
    const app = project('workspace', {
      ...Object.fromEntries(Object.keys(FILES).map((file) => [file, null])),
      'package.json': FILES['package.json'],
      'vitest.config.js':
        "export default { test: { projects: ['one', 'two'] } };\n",
      ...nested('one'),
      ...nested('two'),
      'one/vite.config.js': config("name: 'one'"),
      'two/vite.config.js': config("name: 'two'"),
    });
    const vitest = await app.watch();
    try {
      const first = await vitest.first();
      assert.deepEqual(first.errors, []);
      assert.deepEqual(first.projects, ['one', 'one', 'two', 'two']);
      // A project has its own module and session. Vitest can also run a test of
      // the other one, since both name the generated module alike.
      const gaps = { one: '16px', two: '16px' };
      for (const [name, gap] of [
        ['one', '20px'],
        ['two', '24px'],
      ]) {
        gaps[name] = gap;
        const run = await vitest.after(`an edit of project ${name}`, () =>
          app.write(
            `${name}/design/scale.js`,
            `export const gap = '${gap}';\n`,
          ),
        );
        assert.deepEqual(run.errors, []);
        assert.equal(run.projects.filter((entry) => entry === name).length, 2);
        for (const other of new Set(run.projects)) {
          const seen = run.seen('src/button.test.jsx', other);
          if (seen != null) assert.equal(seen.gap, gaps[other]);
        }
        assert.equal(run.seen('src/button.test.jsx', name).gap, gap);
      }
    } finally {
      await vitest.stop();
    }
    const shared = project('workspace-shared', {
      'vite.config.js': config(
        "projects: [{ extends: true, test: { name: 'one' } }, { extends: true, test: { name: 'two' } }]",
      ),
    });
    const run = await shared.once();
    assert.deepEqual([run.status, run.errors], [0, []]);
    assert.deepEqual(run.projects, ['one', 'one', 'two', 'two']);
    assert.deepEqual(
      run.seen('src/button.test.jsx', 'one'),
      run.seen('src/button.test.jsx', 'two'),
    );
    assert.deepEqual(outputs(shared), []);
  },

  /**
   * A development server on the same sources (#560). It owns the output, and
   * both follow each save to the same classes, stylesheet and digest.
   */
  async beside() {
    const app = project('beside');
    const alone = passes(await app.once());
    const server = await createServer({
      root: app.root,
      configFile: path.join(app.root, 'vite.config.js'),
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0 },
    });
    let vitest;
    try {
      await server.listen();
      const served = async () => ({
        code: (
          await server.environments.client.transformRequest('/src/Label.tsx')
        ).code,
        css: app.read('.pandamstyle/styles.css'),
        digest: JSON.parse(app.read('.pandamstyle/artifacts.json'))
          .registryDigest,
      });
      const until = async (ready, what) => {
        for (const end = Date.now() + DEADLINE_MS; ; ) {
          const state = await served().catch(({ message }) => ({ message }));
          if (ready(state)) return state;
          assert.ok(
            Date.now() < end,
            `the server never had ${what}: ${JSON.stringify(state).slice(0, 2000)}`,
          );
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      };
      const agrees = ({ button, label }, what) =>
        until(
          ({ code, css, digest }) =>
            code?.includes(label.className) &&
            css.includes(`.${label.className}:`) &&
            (button == null || button.digest === digest),
          what,
        );
      const start = await served();
      // The compiled copies of the test files are no tests.
      assert.ok(
        fs.existsSync(
          path.join(app.root, '.pandamstyle/js/src/button.test.jsx'),
        ),
      );
      vitest = await app.watch();
      const first = passes(await vitest.first());
      assert.deepEqual(first.button, alone.button);
      assert.deepEqual(first.label, alone.label);
      await agrees(first, 'the first classes');
      assert.deepEqual(await served(), start);
      const component = passes(
        await vitest.after('an edit of a component', () =>
          app.replace('src/Label.tsx', STATIC, "token('spacing.sm')"),
        ),
        ['src/label.test.tsx'],
      );
      assert.notEqual(component.label.className, first.label.className);
      await agrees(component, 'the edit of the component');
      const definition = passes(
        await vitest.after('an edit of the definition', () =>
          app.replace('design/system.js', 'md: open(gap)', "md: open('21px')"),
        ),
      );
      assert.equal(definition.button.gap, '21px');
      await agrees(definition, 'the edit of the definition');
      const restored = passes(
        await vitest.after('the definition as it was', () =>
          app.replace('design/system.js', "md: open('21px')", 'md: open(gap)'),
        ),
      );
      await agrees(restored, 'the definition as it was');
      const imported = passes(
        await vitest.after('an edit of a module of the definition alone', () =>
          app.write('design/scale.js', "export const gap = '22px';\n"),
        ),
      );
      assert.equal(imported.button.gap, '22px');
      await agrees(imported, 'the edit of the module of the definition');
      refused(
        await vitest.after('a refused component', () =>
          app.replace('src/Label.tsx', "token('spacing.sm')", "'12px'"),
        ),
        ['src/label.test.tsx'],
      );
      await until(
        ({ message }) => message?.includes('PMS_FORBIDDEN_VALUE'),
        'the refusal',
      );
      const corrected = passes(
        await vitest.after('its correction', () =>
          app.replace('src/Label.tsx', "'12px'", STATIC),
        ),
        ['src/label.test.tsx'],
      );
      assert.equal(corrected.label.className, first.label.className);
      await agrees(corrected, 'the correction');
    } finally {
      await vitest?.stop();
      await server.close();
    }
  },

  /**
   * A definition that does not load (#560). Each test then fails with the cause
   * and the file, and the correction, in any file, brings it back.
   */
  async 'broken-definition'() {
    const app = project('broken-definition');
    const scale = 'design/scale.js';
    const system = 'design/system.js';
    const gap = (value) => `export const gap = '${value}px';\n`;
    const broken = async (vitest, file, text, cause, files) => {
      const run = refused(
        await vitest.after(`${file} with ${JSON.stringify(text)}`, () =>
          app.write(file, text),
        ),
        files,
        cause,
      );
      return run;
    };
    const right = async (vitest, file, text, value) => {
      const run = passes(
        await vitest.after(`${file} with a right text`, () =>
          app.write(file, text),
        ),
      );
      assert.equal(run.button.gap, `${value}px`);
    };
    const vitest = await app.watch();
    try {
      passes(await vitest.first());
      // The module that the import names comes later.
      await broken(
        vitest,
        scale,
        "export { gap } from './late.js';\n",
        /^PMS_INVALID_DEFINITION: [^]*late\.js[^]*design\/scale\.js/,
      );
      const test = 'src/label.test.tsx';
      await broken(
        vitest,
        test,
        `${FILES[test]}// Saved again.\n`,
        /^PMS_INVALID_DEFINITION: [^]*late\.js/,
        [test],
      );
      await right(vitest, 'design/late.js', gap(17), 17);
      await right(vitest, scale, gap(18), 18);
      const definition = FILES[system];
      await broken(
        vitest,
        system,
        definition.replace('./scale.js', './scales.js'),
        /^PMS_INVALID_DEFINITION: [^]*scales\.js[^]*design\/system\.js/,
      );
      await right(vitest, system, definition, 18);
      for (const [file, text] of [
        [scale, gap(19)],
        [system, definition],
      ]) {
        await broken(
          vitest,
          file,
          `${text}}\n`,
          new RegExp(`^PMS_INVALID_DEFINITION: [^]*${file}:\\d`),
        );
        await right(vitest, file, text, 19);
        await broken(
          vitest,
          file,
          `throw new Error('no value');\n${text}`,
          new RegExp(`^PMS_INVALID_DEFINITION: [^]*no value \\(${file}:\\d`),
        );
        await right(vitest, file, text, 19);
      }
      // Node loads a package of the definition, and Vitest one of a test.
      await right(
        vitest,
        system,
        `import React from 'react';\nif (!React.version) throw new Error('no React');\n${definition}`,
        19,
      );
      // The module of an import that only a run can name.
      let value = 20;
      for (const name of ['`./${name}.js`', 'file']) {
        await right(
          vitest,
          system,
          definition.replace(
            "import { gap } from './scale.js';",
            `const name = 'scale';
const file = './' + name + '.js';
const { gap } = await import(${name});
// ${value}`,
          ),
          value - 1,
        );
        await right(vitest, scale, gap(value), value);
        await broken(
          vitest,
          scale,
          `throw new Error('no value');\n${gap(value)}`,
          /no value \(design\/scale\.js:1/,
        );
        value += 1;
        await right(vitest, scale, gap(value), value);
        value += 1;
      }
    } finally {
      await vitest.stop();
    }
    // A test run that starts says the same.
    app.write(scale, "export { gap } from './none.js';\n");
    await assert.rejects(app.once(), /none\.js/);
  },

  /** The generated module and a test share one runtime, prepared or not. */
  async 'one-runtime'() {
    const test = 'src/runtime.test.jsx';
    const run = async (name, more) => {
      const app = project(`one-runtime-${name}`, {
        ...Object.fromEntries(BOTH.map((file) => [file, null])),
        [test]: `import { PmsSelectionError } from '@pandamstyle/core';
import { expect, test } from 'vitest';
import { recipes } from '${DESIGN}';
test('has one runtime', ({ task }) => {
  const pick = (size) => recipes.button({ size });
  expect(() => pick('huge')).toThrow(PmsSelectionError);
  task.meta.seen = { runtime: true };
});
`,
        'vite.config.js': config(more),
      });
      passes(await app.once(), [test]);
    };
    const prepared = (options) =>
      `deps: { optimizer: { client: { enabled: true, ${options} }, ssr: { enabled: true, ${options} } } }`;
    await Promise.all([
      run('default', ''),
      run('optimizer', prepared('')),
      run('included', prepared("include: ['@pandamstyle/core']")),
      run('inlined', "server: { deps: { inline: ['@pandamstyle/core'] } }"),
    ]);
  },

  /** The control: nothing above passes without the plugin. */
  async 'without-plugin'() {
    const app = project('without-plugin', {
      'vite.config.js': config('', false),
    });
    const run = await app.once();
    assert.equal(run.status, 1);
    assert.ok(run.states.every(({ state }) => state === 'failed'));
  },
};

async function main() {
  const [reportPath, ...only] = process.argv.slice(2);
  assert.ok(reportPath, 'usage: qualify-vitest.mjs <report.json> [case...]');
  const report = {
    documentKind: 'pandamstyle-ce-13.2-vitest-qualification',
    node: process.version,
    versions: Object.fromEntries(
      [
        'vitest',
        'vite',
        '@vitejs/plugin-react',
        'react',
        '@testing-library/react',
        '@testing-library/dom',
        'jsdom',
        '@pandamstyle/vite',
      ].map((name) => [
        name,
        JSON.parse(
          fs.readFileSync(
            path.join(consumer, 'node_modules', name, 'package.json'),
            'utf8',
          ),
        ).version,
      ]),
    ),
    cases: [],
  };
  assert.equal(report.versions.vitest, '4.1.11');
  assert.equal(report.versions.vite, '8.3.1');
  fs.writeFileSync(path.join(consumer, 'vitest-reporter.mjs'), REPORTER);
  const started = performance.now();
  const queue = Object.entries(cases).filter(
    ([name]) => only.length === 0 || only.includes(name),
  );
  await Promise.all(
    [1, 2, 3].map(async () => {
      for (let entry = queue.shift(); entry != null; entry = queue.shift()) {
        const [name, check] = entry;
        const from = performance.now();
        const error = await check().then(
          () => null,
          (reason) => reason,
        );
        report.cases.push({
          name,
          pass: error == null,
          ms: Math.round(performance.now() - from),
          ...(error == null ? {} : { error: String(error.stack ?? error) }),
        });
        console.log(`${error == null ? 'ok' : 'FAILED'} vitest ${name}`);
        if (error != null) console.error(error);
      }
    }),
  );
  report.ms = Math.round(performance.now() - started);
  report.pass =
    report.cases.length > 0 && report.cases.every(({ pass }) => pass);
  fs.writeFileSync(
    path.resolve(reportPath),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `Vitest ${report.versions.vitest}: ${report.cases.length} cases, ${report.ms} ms`,
  );
  process.exitCode = report.pass ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
