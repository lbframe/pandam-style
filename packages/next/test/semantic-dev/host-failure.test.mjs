/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// AG-13.2: what the Turbopack coordinator does not serve is a state that an
// attached agent reads. It ends when the coordinator serves the revision.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import {
  canonical,
  current,
  definition,
  fixture,
  request,
  source,
  status as statusFile,
} from './coordinator-fixture.mjs';

const { createWorkspaceBinding } = createRequire(import.meta.url)(
  '../../../../.pms-test-support/compiler-inspection.cjs',
);
const STALE = ['PMS_STALE_REVISION', 'PMS_STALE_PUBLICATION'];
const isInvalid = ({ result }) => result.validity === 'invalid';
const syntaxError = ({ diagnostics }) =>
  diagnostics?.length === 1 &&
  diagnostics[0].rule === 'coverage.source-syntax' &&
  diagnostics[0].source.file === 'semantic/page.js';
const linux = { skip: process.platform !== 'linux', timeout: 30000 };
const failure = (reason, causeCode) => ({
  code: 'PMS_WATCHER_UNAVAILABLE',
  rule: 'next.compilation',
  reason,
  causeCode,
});

/** A coordinator that has served its first revision to an attached agent. */
async function start(t, overrides = {}, prepare) {
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  });
  const item = fixture();
  cleanups.push(() => item.cleanup());
  prepare?.(item);
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'pmsrt-'));
  const previous = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  cleanups.push(() => {
    if (previous == null) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previous;
    fs.rmSync(runtime, { recursive: true, force: true });
  });
  const owner = await item.owner({ agent: undefined, ...overrides });
  cleanups.push(() => owner.close());
  const workspace = createWorkspaceBinding({
    projectDir: item.root,
    runtimeDir: path.join(runtime, 'pandamstyle'),
  });
  cleanups.push(() => workspace.dispose());
  const capability = workspace.mintCapability({ grants: ['consult'] });
  const dispatch = (operation, input) =>
    workspace.dispatch(
      { protocolVersion: 1, operation, input },
      { capability },
    );
  const call = async (operation, input) => {
    const response = await dispatch(operation, input);
    assert.equal(response.outcome, 'success', JSON.stringify(response));
    return response;
  };
  // `check` of an invalid page. A late watcher event can make the revision of
  // the status stale before `check` reads it.
  const checked = async () => {
    for (const end = Date.now() + 8000; ; await delay(5)) {
      const { identities } = await call('session.status', {});
      const response = await dispatch('check', { rev: identities.revision });
      if (response.outcome === 'stale-revision' && Date.now() < end) continue;
      assert.equal(
        response.outcome,
        'constraint-violation',
        JSON.stringify(response),
      );
      return response.result;
    }
  };
  await call('session.attach', { protocolVersions: [1] });
  const read = async () => (await call('session.status', {})).result;
  const until = async (reason) => {
    for (const end = Date.now() + 8000; Date.now() < end; await delay(20)) {
      const result = await read();
      if ((result.hostFailure?.reason ?? null) === reason) return result;
    }
    return assert.fail(`no ${reason}: ${JSON.stringify(await read())}`);
  };
  const first = await until(null);
  const save = (text) => fs.writeFileSync(item.file('semantic/page.js'), text);
  // A loader request, which takes the page from the disk. The host asks again
  // when a late watcher event superseded the revision of the request.
  const settle = async () => {
    for (const end = Date.now() + 8000; ; await delay(5))
      try {
        return await owner.transform(request(owner, item));
      } catch (error) {
        const code = error.code ?? error.diagnostics?.[0]?.code;
        if (!STALE.includes(code) || Date.now() > end) throw error;
      }
  };
  // The watcher can report a save after the request that read it. Waits for the
  // state that the test needs, and requires the same failure until then.
  const during = async (reason, reached) => {
    for (const end = Date.now() + 8000; Date.now() < end; await delay(5)) {
      const response = await call('session.status', {});
      assert.equal(response.result.hostFailure?.reason ?? null, reason);
      if (reached(response)) return response;
    }
    return assert.fail(`not reached: ${JSON.stringify(await read())}`);
  };
  return {
    item,
    owner,
    call,
    read,
    until,
    first,
    save,
    settle,
    during,
    checked,
  };
}

test(
  'a definition that does not load is a state until it is served',
  linux,
  async (t) => {
    const valid = `export default ${JSON.stringify(definition)};\n`;
    const h = await start(t, { definition: 'definition.mjs' }, (item) =>
      fs.writeFileSync(item.file('definition.mjs'), valid),
    );
    const before = canonical(h.item);
    fs.writeFileSync(h.item.file('definition.mjs'), 'export default { SECRET');
    const refused = await h.until('refresh-failed');
    assert.deepEqual(
      refused.hostFailure,
      failure('refresh-failed', 'PMS_INVALID_DEFINITION'),
    );
    assert(!JSON.stringify(refused).includes('SECRET'));
    assert.equal(refused.generationId, h.first.generationId);
    // A saved page does not take the definition.
    const { identities } = await h.call('session.status', {});
    h.save(source('accent'));
    await h.during(
      'refresh-failed',
      (response) =>
        response.identities.revision.revisionId >
        identities.revision.revisionId,
    );
    await assert.rejects(h.settle(), { code: 'PMS_INVALID_DEFINITION' });
    assert.equal((await h.read()).hostFailure?.reason, 'refresh-failed');
    assert.deepEqual(canonical(h.item), before);
    fs.writeFileSync(
      h.item.file('definition.mjs'),
      valid.replace('#123456', '#111111'),
    );
    const served = await h.until(null);
    assert.ok(served.generationId > h.first.generationId);
  },
);

test(
  'a publication that fails is a state until the next one',
  linux,
  async (t) => {
    const h = await start(t);
    const saved = h.item.file('saved');
    fs.renameSync(h.item.file('generated'), saved);
    fs.writeFileSync(h.item.file('generated'), '');
    h.save(source('accent'));
    const refused = await h.until('publication');
    assert.deepEqual(
      refused.hostFailure,
      failure('publication', 'PMS_INVALID_OUTPUT'),
    );
    assert.equal(refused.generationId, h.first.generationId);
    // `check` gives an invalid page. It is not served, so the failure stays.
    h.save('const = ;\n');
    await h.during('publication', isInvalid);
    await assert.rejects(h.settle(), syntaxError);
    await h.during('publication', isInvalid);
    fs.rmSync(h.item.file('generated'));
    fs.renameSync(saved, h.item.file('generated'));
    h.save(source('accent'));
    const served = await h.until(null);
    assert.ok(served.generationId > h.first.generationId);
  },
);

test(
  'a transport that the host refuses is a state until it is restored',
  linux,
  async (t) => {
    const h = await start(t);
    const { stylesCSS } = current(h.owner);
    const bytes = fs.readFileSync(stylesCSS);
    const { mode } = fs.statSync(stylesCSS);
    fs.chmodSync(stylesCSS, 0o600);
    fs.writeFileSync(stylesCSS, 'corruption');
    await assert.rejects(h.settle(), { code: 'PMS_TRANSPORT_CORRUPT' });
    const refused = await h.until('publication');
    assert.deepEqual(
      refused.hostFailure,
      failure('publication', 'PMS_TRANSPORT_CORRUPT'),
    );
    assert.equal(refused.generationId, h.first.generationId);
    fs.writeFileSync(stylesCSS, bytes);
    fs.chmodSync(stylesCSS, mode);
    await h.until(null);
    assert.equal(statusFile(h.owner).state, 'ready');
  },
);

test(
  'a lost watcher is a state until the host starts again',
  linux,
  async (t) => {
    let root;
    let handler;
    const watch = fs.watch;
    t.mock.method(fs, 'watch', (directory, ...rest) => {
      const handle = watch(directory, ...rest);
      if (directory === root) handler ??= handle;
      return handle;
    });
    const h = await start(t, { definition: 'definition.mjs' }, (item) => {
      root = item.root;
      fs.writeFileSync(
        item.file('definition.mjs'),
        `export default ${JSON.stringify(definition)};\n`,
      );
    });
    handler.emit('error', new Error('SECRET watcher text'));
    const lost = await h.until('resync-failed');
    assert.deepEqual(lost.hostFailure, failure('resync-failed', null));
    // The coordinator still serves pages, but no event of the definition.
    h.save(source('accent'));
    await h.settle();
    assert.equal((await h.read()).hostFailure?.reason, 'resync-failed');
  },
);

test(
  'a supersession and an invalid page leave no host failure',
  linux,
  async (t) => {
    const h = await start(t);
    const seen = [];
    for (const token of ['accent', 'ink', 'accent']) {
      h.save(source(token));
      void h.settle().catch(() => {});
      seen.push((await h.read()).hostFailure);
    }
    await h.settle();
    seen.push((await h.read()).hostFailure);
    assert.deepEqual(seen.filter(Boolean), []);
    h.save('const = ;\n');
    await assert.rejects(h.settle(), syntaxError);
    await h.during(null, isInvalid);
  },
);

test(
  'a refused watcher transaction ends when its files are served',
  linux,
  async (t) => {
    const h = await start(t);
    const outside = path.join(os.tmpdir(), `pms-outside-${process.pid}.js`);
    fs.writeFileSync(outside, 'export const outside = 1;\n');
    t.after(() => fs.rmSync(outside, { force: true }));
    // The service refuses the path of the link, and the page with it.
    h.save(source('accent'));
    fs.symlinkSync(outside, h.item.file('semantic/link.js'));
    for (const end = Date.now() + 8000; ; await delay(5)) {
      if (h.owner.events.some(({ type }) => type === 'watcher-error')) break;
      assert.ok(Date.now() < end, 'no refused transaction');
    }
    const served = await h.until(null);
    assert.ok(served.generationId > h.first.generationId);
    assert.match(
      fs.readFileSync(current(h.owner).stylesCSS, 'utf8'),
      /#654321/,
    );
  },
);

for (const [name, statement] of [
  ['an unresolved import', "import './absent.js';"],
  ['a computed dynamic import', "const name = 'a'; import('./' + name);"],
])
  test(`${name} has its file and line in the coordinator`, linux, async (t) => {
    const h = await start(t);
    h.save(`${source()}${statement}\n`);
    await assert.rejects(h.settle(), ({ diagnostics }) => {
      const [{ source: at }, ...others] = diagnostics;
      return (
        others.length === 0 && at.file === 'semantic/page.js' && at.line === 4
      );
    });
    const result = await h.checked();
    const [{ source: at }] = result.document.diagnostics;
    assert.deepEqual([at.file, at.line], ['semantic/page.js', 4]);
    assert.equal((await h.read()).generationId, h.first.generationId);
  });
