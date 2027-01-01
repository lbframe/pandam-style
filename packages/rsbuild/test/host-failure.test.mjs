/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// AG-13.2: what the development host refuses is a state that an attached agent
// reads. The served generation stays the one of the last accepted compilation.

import assert from 'node:assert/strict';
import { watch, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import {
  definition,
  host,
  makeFixture,
  outcome,
  source,
  waitFor,
  workspace,
} from './owner-fixture.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 24000 };
const failure = (reason, causeCode) => ({
  code: 'PMS_WATCHER_UNAVAILABLE',
  rule: 'rsbuild.compilation',
  reason,
  causeCode,
});

/** A development host with an attached agent, after its first publication. */
async function start(t, { wrap, ...options } = {}, prepare) {
  const fixture = await makeFixture(t);
  await prepare?.(fixture);
  const run = await host(fixture, 'development', {
    ...options,
    wrapHooks: wrap,
  });
  fixture.cleanups.push(run.restoreSignals);
  const { server } = await run.instance.startDevServer();
  fixture.cleanups.push(() => server.close());
  const settled = () => run.events.filter(({ kind }) => kind === 'settled');
  await waitFor(() => settled().length, 'the first publication');
  const client = workspace(t, fixture);
  outcome(await client.attach(), 'success');
  const status = async () =>
    outcome(await client.dispatch('session.status'), 'success').result;
  const refused = (reason) =>
    waitFor(async () => {
      const result = await status();
      return result.hostFailure?.reason === reason && result;
    }, reason);
  const served = () =>
    waitFor(async () => {
      const result = await status();
      return result.hostFailure === null && result;
    }, 'no failure');
  // The first watch of a directory reports earlier writes of the fixture.
  await delay(300);
  const first = await status();
  assert.equal(first.hostFailure, null);
  assert.equal(first.generationId, settled().at(-1).generation);
  return { fixture, run, settled, status, refused, served, first };
}

// At once: the host, in this process, never reads half of a page.
const writePage = (h, text) => writeFileSync(h.fixture.sourceFile, text);
const save = (h, display) => writePage(h, source(display));

/**
 * Resolves when the watcher of the host has reported the page. The host watches
 * the directory first, so it gets each event before this one.
 */
const announced = (h) =>
  new Promise((resolve) => {
    const { dir, base } = path.parse(h.fixture.sourceFile);
    const watcher = watch(dir, (_event, name) => {
      if (String(name) !== base) return;
      watcher.close();
      resolve();
    });
  });

const rejections = (h, accept = () => true) =>
  h.run.events.filter((event) => event.kind === 'rejected' && accept(event));

/** The refusal of an invalid revision. */
const isInvalid = ({ diagnostics }) => diagnostics?.ok === false;

/** Waits until the reload of the last publication is sent. */
const reloaded = (h) =>
  waitFor(() => {
    const { generation } = h.settled().at(-1);
    return h.run.events.some(
      (event) => event.kind === 'reload' && event.generation === generation,
    );
  }, 'the reload');

/** The next publication, which must clear the failure and serve the edit. */
async function repaired(h, before) {
  const result = await h.served();
  assert.equal(result.validity, 'valid');
  assert.ok(result.generationId > before.generationId, JSON.stringify(result));
  return result;
}

test(
  'a publication that fails is a state until the host publishes',
  linux,
  async (t) => {
    const h = await start(t);
    const output = path.join(h.fixture.root, '.pandamstyle');
    const saved = path.join(h.fixture.dir, 'saved');
    await fs.rename(output, saved);
    writeFileSync(output, '');
    save(h, 'grid');
    const refused = await h.refused('publication');
    assert.deepEqual(
      refused.hostFailure,
      failure('publication', 'PMS_INVALID_OUTPUT'),
    );
    assert.equal(refused.generationId, h.first.generationId);
    assert.equal(refused.validity, 'valid');
    // An invalid page is no publication: the failure stays.
    writePage(h, 'const = ;\n');
    await waitFor(
      async () => (await h.status()).validity === 'invalid',
      'invalid',
    );
    assert.equal((await h.status()).hostFailure?.reason, 'publication');
    await fs.rm(output);
    await fs.rename(saved, output);
    save(h, 'block');
    await repaired(h, h.first);
  },
);

test(
  'a definition that does not load is a state until it is taken',
  linux,
  async (t) => {
    const rounds = { begun: 0, refused: 0 };
    let file;
    let errors;
    const text = `export default ${JSON.stringify(definition)};\n`;
    const h = await start(
      t,
      {
        options: { definition: 'definition.mjs' },
        setup: (api) => {
          api.onBeforeDevCompile(() => {
            rounds.begun += 1;
          });
          api.onAfterDevCompile(({ stats }) => {
            if (!stats.hasErrors()) return;
            rounds.refused = rounds.begun;
            errors = stats.toJson({ all: false, errors: true }).errors;
          });
        },
      },
      async (fixture) => {
        file = path.join(fixture.root, 'definition.mjs');
        writeFileSync(file, text);
      },
    );
    writeFileSync(file, 'export default { SECRET');
    const refused = await h.refused('refresh-failed');
    assert.deepEqual(refused.hostFailure, failure('refresh-failed', null));
    assert.equal(refused.generationId, h.first.generationId);
    assert(!JSON.stringify(refused).includes('SECRET'));
    // A saved page does not take the definition.
    const page = announced(h);
    save(h, 'grid');
    await page;
    const { begun } = rounds;
    await waitFor(() => rounds.refused > begun, 'a refusal after the page');
    assert.equal((await h.status()).hostFailure?.reason, 'refresh-failed');
    // The page of the browser shows them. Each one names the file at fault.
    for (const { message } of errors)
      assert.match(message, /Unexpected .*\/definition\.mjs:1\)/);
    writeFileSync(file, `${text}// corrected\n`);
    await repaired(h, h.first);
  },
);

test(
  'a compilation that Rspack refuses is a state, with the code of its cause',
  linux,
  async (t) => {
    const h = await start(t);
    const outside = path.join(h.fixture.root, 'other/outside.js');
    await fs.mkdir(path.dirname(outside));
    writeFileSync(outside, 'export const outside = 1;\n');
    // Valid for the compiler: a package request is outside its coverage.
    writePage(h, `import 'absent-package';\n${source('grid')}`);
    const refused = await h.refused('host-compilation');
    assert.deepEqual(refused.hostFailure, failure('host-compilation', null));
    assert.equal(refused.validity, 'valid');
    assert.equal(refused.generationId, h.first.generationId);
    save(h, 'block');
    await repaired(h, h.first);
  },
);

test(
  '#496 each refused edit gives its own cause, and a correction clears it',
  linux,
  async (t) => {
    let file;
    let errors = null;
    const text = (extra = {}) =>
      `export default ${JSON.stringify({ ...definition, ...extra })};\n`;
    const h = await start(
      t,
      {
        options: { definition: 'definition.mjs' },
        // What Rspack prints and sends to the page.
        setup: (api) =>
          api.onAfterDevCompile(({ stats }) => {
            errors = stats.toJson({ all: false, errors: true }).errors;
          }),
      },
      async (fixture) => {
        file = path.join(fixture.root, 'definition.mjs');
        writeFileSync(file, text());
      },
    );
    const css = path.join(h.fixture.root, '.pandamstyle/styles.css');
    const accepted = await fs.readFile(css, 'utf8');
    const refused = async (cause) => {
      await waitFor(
        () => errors?.some(({ message }) => cause.test(message)),
        String(cause),
      );
      for (const { message } of errors) {
        assert.match(message, cause);
        assert.doesNotMatch(message, /PMS_INVALID_REVISION/);
      }
      assert.equal(await fs.readFile(css, 'utf8'), accepted);
    };
    // An invalid page is no host failure, so wait for the publication first.
    const corrected = async (before) => {
      await waitFor(
        async () => (await h.status()).generationId > before.generationId,
        'the publication',
      );
      const result = await repaired(h, before);
      assert.deepEqual(errors, []);
      return result;
    };
    const unknown = (name) =>
      new RegExp(
        `PMS_UNKNOWN_TOKEN: Unknown token: colors\\.${name}\\. \\(src/index\\.js:2:\\d+\\)`,
      );
    const colored = (name) =>
      source()
        .replace('create, props', 'create, props, token')
        .replace("display: 'flex'", `color: token('colors.${name}')`);
    writePage(h, colored('absent'));
    await refused(unknown('absent'));
    writePage(h, colored('other'));
    await refused(unknown('other'));
    save(h, 'grid');
    const next = await corrected(h.first);
    writeFileSync(
      file,
      text({
        tokens: { colors: { bad: { $ref: 'colors.nowhere' } } },
      }).replace('"$ref"', 'ref'),
    );
    await waitFor(() => errors?.length > 0, 'the refused definition');
    for (const { message } of errors) {
      assert.match(message, /PMS_UNKNOWN_TOKEN: A token references an undecl/);
      assert.doesNotMatch(message, /PMS_INVALID_REVISION/);
    }
    writeFileSync(file, `${text()}// corrected\n`);
    save(h, 'block');
    await corrected(next);
  },
);

test(
  'a reload that is not sent is a state until a later reload is sent',
  linux,
  async (t) => {
    const transport = { broken: false };
    const sent = [];
    const h = await start(t, {
      wrap: (api) => ({
        // The client of Rsbuild loads no page for a hash that the page has, as
        // after an edit of the server alone. Then the plugin sends the reload.
        onAfterDevCompile: ({ order, handler }) =>
          api.onAfterDevCompile({
            order,
            handler: (result) =>
              handler({
                ...result,
                stats: new Proxy(result.stats, {
                  get: (stats, name) => {
                    if (name === 'hash') return 'the page as it was';
                    const value = Reflect.get(stats, name, stats);
                    return typeof value === 'function'
                      ? value.bind(stats)
                      : value;
                  },
                }),
              }),
          }),
        onBeforeStartDevServer: (handler) =>
          api.onBeforeStartDevServer((context) => {
            for (const { hot } of Object.values(context.server.environments)) {
              const { send } = hot;
              hot.send = (...args) => {
                if (transport.broken) throw new Error('SECRET transport text');
                sent.push(args[0]);
                return send.apply(hot, args);
              };
            }
            return handler(context);
          }),
      }),
    });
    transport.broken = true;
    save(h, 'grid');
    const refused = await h.refused('reload-transport');
    assert.deepEqual(refused.hostFailure, failure('reload-transport', null));
    assert(!JSON.stringify(refused).includes('SECRET'));
    // The host published. Another publication does not answer for the reload.
    assert.ok(refused.generationId > h.first.generationId);
    save(h, 'block');
    const again = await waitFor(async () => {
      const result = await h.status();
      return result.generationId > refused.generationId && result;
    }, 'another publication');
    assert.equal(again.hostFailure?.reason, 'reload-transport');
    // The reload of this publication is refused too.
    await waitFor(
      () =>
        rejections(
          h,
          ({ reason, revision }) =>
            reason === 'reload-transport' &&
            revision.revisionId >= again.publishedRevision.revisionId,
        ).length,
      'the second refused reload',
    );
    assert.equal((await h.status()).hostFailure?.reason, 'reload-transport');
    transport.broken = false;
    sent.length = 0;
    save(h, 'none');
    await repaired(h, again);
    assert.ok(sent.includes('full-reload'));
  },
);

test(
  'environments of two revisions are a state until they agree',
  linux,
  async (t) => {
    let stale = null;
    let mix = false;
    const h = await start(t, {
      config: {
        environments: {
          web: { output: { target: 'web' } },
          node: { output: { target: 'node' } },
        },
      },
      wrap: (api) => ({
        onAfterDevCompile: ({ order, handler }) =>
          api.onAfterDevCompile({
            order,
            handler: (result) => {
              const { stats } = result.stats;
              assert.equal(stats.length, 2);
              if (!mix) {
                stale = stats[1];
                return handler(result);
              }
              // The second environment did not compile again.
              return handler({
                ...result,
                stats: { stats: [stats[0], stale] },
              });
            },
          }),
      }),
    });
    mix = true;
    save(h, 'grid');
    const refused = await h.refused('mixed-host-revisions');
    assert.deepEqual(
      refused.hostFailure,
      failure('mixed-host-revisions', null),
    );
    assert.equal(refused.generationId, h.first.generationId);
    mix = false;
    save(h, 'block');
    await repaired(h, h.first);
  },
);

test(
  'a supersession is a state only when no compilation settles it',
  linux,
  async (t) => {
    // The handlers of the adapter, called here while Rspack is held.
    const adapter = { begin: null, settle: null, compiler: null, last: null };
    const h = await start(t, {
      wrap: (api) => ({
        onBeforeDevCompile: (hook) => {
          adapter.begin = hook.handler;
          api.onBeforeDevCompile(hook);
        },
        onAfterDevCompile: ({ order, handler }) => {
          adapter.settle = handler;
          api.onAfterDevCompile({
            order,
            handler: (result) => {
              adapter.last = result;
              return handler(result);
            },
          });
        },
      }),
      setup: (api) =>
        api.onAfterCreateCompiler(({ compiler }) => {
          adapter.compiler = compiler;
        }),
    });
    const { watching } = adapter.compiler;

    /** The last compilation settles after the host began a newer revision. */
    const supersede = async (display) => {
      watching.suspend();
      const count = h.run.events.length;
      const page = announced(h);
      save(h, display);
      await page;
      await adapter.begin();
      await adapter.settle(adapter.last);
      assert.deepEqual(
        h.run.events
          .slice(count)
          .map(({ kind, reason }) => reason ?? kind)
          .filter((name) => name !== 'reload'),
        ['revision', 'superseded-host-compilation'],
      );
    };

    await supersede('grid');
    const pending = await h.status();
    assert.equal(pending.hostFailure, null);
    assert.equal(pending.generationId, h.first.generationId);
    watching.resume();
    const next = await waitFor(async () => {
      const result = await h.status();
      assert.equal(result.hostFailure, null);
      return result.generationId > h.first.generationId && result;
    }, 'the next publication');

    // Its reload is sent, so that the next page does not supersede it.
    await reloaded(h);

    // The newer compilation dies before it settles.

    await supersede('block');
    assert.equal((await h.status()).hostFailure, null);
    adapter.compiler.hooks.failed.call(new Error('SECRET'));
    const refused = await h.status();
    assert.deepEqual(
      refused.hostFailure,
      failure('superseded-host-compilation', null),
    );
    assert.equal(refused.generationId, next.generationId);
    watching.resume();
    await repaired(h, next);
  },
);

test(
  'an edit during a compilation is no failure of the host',
  linux,
  async (t) => {
    // The page changes after the round began and before Rspack reads the page.
    // Rspack is held until its hooks have ended, and the settlement until the
    // watcher of the host has reported the edit.
    const control = {
      compiler: null,
      edit: null,
      from: 0,
      page: null,
      rounds: null,
      settling: 0,
    };
    const h = await start(t, {
      setup: (api) =>
        api.onAfterCreateCompiler(({ compiler }) => {
          control.compiler = compiler;
          compiler.hooks.thisCompilation.tap('edit', () => {
            const { edit } = control;
            if (edit === null || control.rounds() === control.from) return;
            control.edit = null;
            compiler.watching.suspend();
            control.page = announced(h);
            writePage(h, edit);
          });
          compiler.hooks.afterDone.tap('edit', () => {
            setImmediate(() => {
              if (compiler.watching?.suspended) compiler.watching.resume();
            });
          });
        }),
      wrap: (api) => ({
        onAfterDevCompile: ({ order, handler }) =>
          api.onAfterDevCompile({
            order,
            handler: async (result) => {
              control.settling += 1;
              try {
                const { page } = control;
                if (page !== null) {
                  control.page = null;
                  control.compiler.watching.suspend();
                  await page;
                }
                return await handler(result);
              } finally {
                control.settling -= 1;
              }
            },
          }),
      }),
    });
    control.rounds = () =>
      h.run.events.filter(({ kind }) => kind === 'revision').length;
    const editDuring = async (display, edit) => {
      control.from = control.rounds();
      control.edit = edit;
      const before = rejections(h).length;
      // No settlement is in progress, and the next one knows of this page.
      while (control.settling > 0) await delay(5);
      control.page = announced(h);
      save(h, display);
      await waitFor(() => rejections(h).length > before, 'the refused bytes');
    };
    const seen = [];
    const reader = { on: true };
    const read = (async () => {
      while (reader.on) seen.push((await h.status()).hostFailure);
    })();
    await editDuring('grid', source('block'));
    const css = path.join(h.fixture.root, '.pandamstyle/styles.css');
    await waitFor(
      async () => (await fs.readFile(css, 'utf8')).includes('display:block'),
      'the publication of the edit',
    );
    await reloaded(h);
    await editDuring('flex', 'const = ;\n');
    await waitFor(
      async () => (await h.status()).validity === 'invalid',
      'the invalid page',
    );
    await waitFor(() => rejections(h, isInvalid).length, 'its refusal');
    seen.push((await h.status()).hostFailure);
    reader.on = false;
    await read;
    assert.ok(seen.length > 1);
    assert.deepEqual(seen.filter(Boolean), []);
  },
);

for (const [name, statement] of [
  ['an unresolved import', "import './absent.js';"],
  ['a computed dynamic import', "const name = 'a'; import('./' + name);"],
])
  test(`${name} has its file and line in Rsbuild`, linux, async (t) => {
    const h = await start(t);
    writePage(h, `${source('grid')}${statement}\n`);
    const rejection = await waitFor(
      () => rejections(h, isInvalid)[0],
      'the refusal',
    );
    assert.partialDeepStrictEqual(rejection.diagnostics.diagnostics, [
      { source: { file: 'src/index.js', line: 4 } },
    ]);
    const { validity, hostFailure, generationId } = await h.status();
    assert.deepEqual(
      { validity, hostFailure, generationId },
      {
        validity: 'invalid',
        hostFailure: null,
        generationId: h.first.generationId,
      },
    );
  });
