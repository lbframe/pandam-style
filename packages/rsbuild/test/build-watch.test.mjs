/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #524: a watch build after a refused edit. Each accepted build has the output
 * of a build that starts on the same files, and a refused one leaves it.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRsbuild } from '@rsbuild/core';
import { pandamstyle } from '../src/index.js';

const page = (color) =>
  `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ root: { color: token('colors.${color}') } });
console.log(props(s.root).className);
`;
const design = (ink) =>
  `export default { systemId: 'watch@1', tokens: { colors: {
  ink: { value: '${ink}' }, red: { value: '#fe0000' }, blue: { value: '#0000fd' },
} } };
`;
const REFUSED = page('none');

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function project(text = page('ink')) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-rsbuild-watch-')),
  );
  roots.push(root);
  const file = (...names) => path.join(root, 'project', ...names);
  fs.mkdirSync(file('src'), { recursive: true });
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  const write = (name, text) => fs.writeFileSync(file(name), text);
  write('package.json', '{"type":"module"}');
  write('design.js', design('#123456'));
  write('src/a.js', text);
  write('src/main.js', "import './a.js';\n");
  return { root, file, write };
}

function open(cwd, { two, mode }, onBuild = () => {}) {
  const source = { entry: { index: './src/main.js' } };
  return createRsbuild({
    cwd,
    rsbuildConfig: {
      mode,
      logLevel: 'silent',
      // Both name the build, which is another one after each edit.
      dev: { hmr: false },
      output: { sourceMap: false },
      environments: {
        web: { source },
        ...(two
          ? {
              node: {
                source,
                output: { target: 'node', distPath: { root: 'dist/server' } },
              },
            }
          : {}),
      },
      plugins: [
        pandamstyle({ definition: 'design.js', roots: ['src'], agent: false }),
        {
          name: 'builds',
          setup: (api) =>
            api.onAfterBuild({
              order: 'post',
              handler: ({ stats }) =>
                onBuild(
                  stats
                    .toJson({ all: false, errors: true })
                    .errors.map(({ message }) => message)
                    .join('\n'),
                ),
            }),
        },
      ],
    },
  });
}

/** Each file below `dist`, and the published stylesheet. */
function outputOf(directory) {
  const names = ['.pandamstyle/styles.css'];
  const dist = path.join(directory, 'dist');
  if (fs.existsSync(dist))
    for (const name of fs.readdirSync(dist, { recursive: true }))
      names.push(path.join('dist', name));
  const output = {};
  for (const name of names)
    try {
      output[name] = fs
        .readFileSync(path.join(directory, name), 'latin1')
        .replaceAll(directory, '');
    } catch (error) {
      // A directory, or a file that a publication replaces at this moment.
      if (!['EISDIR', 'ENOENT'].includes(error.code)) throw error;
    }
  return output;
}

async function watch(t, options, { root, file }) {
  const errors = [];
  // Rspack takes a file of the last two seconds for an edit, and Rsbuild empties
  // the output again for an edit during the first build.
  const { birthtimeMs } = fs.statSync(file('src/main.js'));
  await delay(Math.max(0, birthtimeMs + 2100 - Date.now()));
  const instance = await open(file(), options, (text) => errors.push(text));
  const logged = [];
  instance.logger.error = (error) => logged.push(String(error));
  const { close } = await instance.build({ watch: true });
  t.after(close);
  const until = async (holds, what) => {
    for (const end = Date.now() + 20_000; !holds(); await delay(50))
      assert.ok(Date.now() < end, `${what}: ${errors.at(-1)}`);
    errors.length = 0;
  };
  return {
    /** The builds since the last answer. */
    builds: () => errors.length,
    /** What Rsbuild printed since the last answer. */
    logged: () => logged.splice(0).join('\n'),
    async refused(cause) {
      await until(() => errors.at(-1)?.includes(cause), `refused: ${cause}`);
    },
    async printed(cause) {
      await until(
        () => logged.some((text) => text.includes(cause)),
        `printed: ${cause}`,
      );
      logged.length = 0;
    },
    /** The files that a build has which starts now. */
    async accepted() {
      const copy = path.join(root, 'clean');
      fs.cpSync(file(), copy, {
        recursive: true,
        filter: (name) => !/[\\/](dist|\.pandamstyle[^\\/]*)$/.test(name),
      });
      const clean = await (await open(copy, options)).build();
      await clean.close();
      const expected = outputOf(copy);
      fs.rmSync(copy, { recursive: true });
      assert.ok(Object.keys(expected).length > 3);
      // The names have the digest of the text. The output of an earlier build
      // stays beside the new one.
      await until(() => {
        const seen = errors.at(-1) === '' ? outputOf(file()) : {};
        return Object.keys(expected).every(
          (name) => seen[name] === expected[name],
        );
      }, 'accepted');
    },
  };
}

// In this mode Rspack writes modules that have an error.
for (const two of [false, true])
  for (const mode of ['production', 'development']) {
    const kind = `${two ? 'two environments' : 'one environment'}, ${mode}`;

    const [files, quiet, failing] = [project(), project(), project()];
    const refused = project(REFUSED);

    test(`each edit after a refusal is built, ${kind}`, async (t) => {
      const { file, write } = files;
      const host = await watch(t, { two, mode }, files);
      await host.accepted();
      for (const [name, refused, cause, correction] of [
        ['src/a.js', REFUSED, 'PMS_UNKNOWN_TOKEN', page('red')],
        ['src/a.js', 'const (\n', 'PMS_COVERAGE_GAP', page('blue')],
        // No module of the application imports this one.
        ['src/beside.js', REFUSED, 'PMS_UNKNOWN_TOKEN', page('red')],
        ['design.js', 'export default {', 'design.js', design('#654321')],
        ['design.js', 'throw new Error("own")', 'own', design('#765432')],
      ]) {
        const before = outputOf(file());
        write(name, refused);
        await host.refused(cause);
        await delay(200);
        assert.deepEqual(outputOf(file()), before);
        write(name, correction);
        await host.accepted();
        write('src/a.js', page(cause === 'own' ? 'red' : 'ink'));
        await host.accepted();
      }
    });

    test(`a publication starts no other build, ${kind}`, async (t) => {
      const host = await watch(t, { two, mode }, quiet);
      await host.accepted();
      const before = outputOf(quiet.file());
      await delay(800);
      assert.equal(host.builds(), 0);
      assert.deepEqual(outputOf(quiet.file()), before);
    });

    test(`a publication that fails is printed, ${kind}`, async (t) => {
      const { file, write } = failing;
      const host = await watch(t, { two, mode }, failing);
      await host.accepted();
      assert.equal(host.logged(), '');
      // A publication replaces the output directory.
      fs.chmodSync(file(), 0o555);
      t.after(() => fs.chmodSync(file(), 0o755));
      write('src/a.js', page('red'));
      await host.printed('PMS_INVALID_OUTPUT');
      fs.chmodSync(file(), 0o755);
      write('src/a.js', page('blue'));
      await host.accepted();
      // Rspack can tell one of two compilers alone of the edit. Rsbuild then prints
      // the error of the other one, which starts again by itself (#563).
      assert.doesNotMatch(host.logged(), /PMS_INVALID_OUTPUT/);
    });

    test(`a first build that is refused, ${kind}`, async (t) => {
      const host = await watch(t, { two, mode }, refused);
      await host.refused('PMS_UNKNOWN_TOKEN');
      assert.equal(
        fs.existsSync(refused.file('.pandamstyle/styles.css')),
        false,
      );
      refused.write('src/a.js', page('red'));
      await host.accepted();
    });
  }
