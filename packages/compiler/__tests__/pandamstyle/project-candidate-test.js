/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyCandidateEdits,
  prepareCandidateChanges,
} from '../../src/project/candidate/base.js';
import {
  digestCandidateData,
  decodeCandidateData,
  encodeCandidateData,
} from '../../src/project/candidate/identity.js';
import {
  createCandidateReadSet,
  verifyCandidateEvidence,
} from '../../src/project/candidate/read-set.js';
import { createCompilerLoadLedger } from '../../src/project/candidate/compiler-identity.js';
import { isTokenRef, token } from '../../src/design-system/tokens/ref.js';
import { observe, sha256 } from './agent-audit-support.js';
import { compiler, emptyMutation, openAgentProject } from './agent-helpers.js';

const page = 'src/page.js';
const hooks = (project) => project.session[compiler.AGENT_SESSION_HOOKS];

test('capture is queued, rejects unvalidated and stale revisions, and preserves a live ticket', async () => {
  const project = await openAgentProject();
  const revision = await project.revision();
  const onRevision = jest.fn();
  const onError = jest.fn();
  const watcher = await project.session.watch({ onRevision, onError });
  try {
    const unvalidated = await observe(project, revision, { validated: false });
    await expect(hooks(project).candidateBase(revision)).rejects.toThrow(
      'requires validation',
    );
    expect(await observe(project, revision, { validated: false })).toEqual(
      unvalidated,
    );

    expect((await project.session.validate(revision)).ok).toBe(true);
    const ticket = await project.session.preparePublication(revision);
    const before = await observe(project, revision);
    const artifacts = await project.session.readGeneratedArtifacts(revision);
    const base = await hooks(project).candidateBase(revision);
    expect(base.revision).toEqual(revision);
    expect(base.discovery).toEqual(before.identities.discovery);
    expect(before.identities.designSystem).toEqual({
      systemId: base.designSystem.systemId,
      registryDigest: null,
    });
    expect(base.designSystem).toEqual(JSON.parse(before.v1).designSystem);
    expect(base.designSystem.registryDigest).toMatch(/^[a-f0-9]+$/);
    expect(base.definitionVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(
      compiler.definitionFingerprints(decodeCandidateData(base.definition))
        .version,
    ).toBe(base.definitionVersion);
    expect(base.targetsDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(base.sources[page]).toBe(
      sha256(fs.readFileSync(project.fixture.src(page))),
    );
    expect(base.sources).toEqual(
      Object.fromEntries(
        fs.readdirSync(project.fixture.src('src')).map((name) => {
          const file = `src/${name}`;
          return [file, sha256(fs.readFileSync(project.fixture.src(file)))];
        }),
      ),
    );
    expect(Object.isFrozen(base.sources)).toBe(true);
    expect(Object.isFrozen(base.discovery)).toBe(true);
    expect(await hooks(project).candidateBase(revision)).toEqual(base);
    expect(await observe(project, revision)).toEqual(before);
    expect(await project.session.readGeneratedArtifacts(revision)).toEqual(
      artifacts,
    );
    expect(onRevision).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    const receipt = await project.session.commitPrepared(ticket);
    expect(receipt.revision).toEqual(revision);
    expect(receipt.designSystem.registryDigest).toMatch(/^[a-f0-9]+$/);
    expect(base.designSystem).toEqual(receipt.designSystem);

    const mutation = project.session.applyChanges({
      ...emptyMutation(revision),
      definition: {
        ...project.definition(),
        meta: { description: 'Updated metadata.' },
      },
    });
    const stale = hooks(project).candidateBase(revision);
    await expect(stale).rejects.toThrow('exact current');
    const next = (await mutation).revision;
    expect((await project.session.validate(next)).ok).toBe(true);
    const nextBase = await hooks(project).candidateBase(next);
    expect(nextBase.designSystem).toEqual(base.designSystem);
    expect(nextBase.definitionVersion).not.toBe(base.definitionVersion);
    expect(nextBase.discovery.digest).not.toBe(base.discovery.digest);
  } finally {
    watcher.close();
    await project.close();
  }
});

test('capture follows the current registry after an accepted private definition change', async () => {
  const project = await openAgentProject();
  try {
    const revision = await project.revision();
    const previousReceipt = await project.session.compile(revision);
    const definition = project.definition();
    definition.tokens.spacing.candidateProbe = {
      value: '7px',
      visibility: 'private',
    };
    const { revision: next } = await project.session.applyChanges({
      ...emptyMutation(revision),
      definition,
    });
    expect((await project.session.validate(next)).ok).toBe(true);

    const base = await hooks(project).candidateBase(next);
    const receipt = await project.session.compile(next);
    expect(base.revision).toEqual(receipt.revision);
    expect(receipt.designSystem.registryDigest).not.toBe(
      previousReceipt.designSystem.registryDigest,
    );
    expect(base.designSystem).toEqual(receipt.designSystem);
  } finally {
    await project.close();
  }
});

test('capture keeps owner hashes and host overlay text on an invalid source revision', async () => {
  const project = await openAgentProject();
  try {
    const revision = await project.revision();
    const source = 'export const broken = (';
    const result = await project.session.applyChanges({
      ...emptyMutation(revision),
      mode: 'verified-explicit',
      changed: [page],
      sourceOverlays: [{ file: page, source }],
    });
    expect((await project.session.validate(result.revision)).ok).toBe(false);
    const diskPath = project.fixture.src('src/only-recipe.js');
    const ownerHash = sha256(fs.readFileSync(diskPath));
    fs.writeFileSync(diskPath, 'export const changedOnDisk = true;');
    const before = await observe(project, result.revision);
    const base = await hooks(project).candidateBase(result.revision);
    expect(base.sources['src/only-recipe.js']).toBe(ownerHash);
    expect(base.sources[page]).toBe(sha256(source));
    expect(base.hostSourceOverlays).toEqual({ [page]: source });
    expect(await observe(project, result.revision)).toEqual(before);
    const reads = createCandidateReadSet(base, fs);
    expect(reads.readSource(page)).toBe(source);
    expect(() => reads.readSource('src/only-recipe.js')).toThrow(
      'base-diverged',
    );
  } finally {
    await project.close();
  }
});

test('the definition codec preserves tokens, holes, special numbers and references after cloning', () => {
  const mark = token('spacing.md');
  const nested = Object.create(null);
  Object.defineProperty(nested, '__proto__', { value: mark, enumerable: true });
  const definition = {
    mark,
    plain: 'token-ref:spacing.md',
    nested,
    sparse: new Array(2),
    minusZero: -0,
    nan: NaN,
  };
  definition.sparse[1] = undefined;
  definition.self = definition;
  const wire = encodeCandidateData(definition, { definition: true });
  const result = decodeCandidateData(JSON.parse(JSON.stringify(wire)));
  expect(isTokenRef(result.mark)).toBe(true);
  expect(isTokenRef(result.plain)).toBe(false);
  expect(
    Object.getOwnPropertyDescriptor(result.nested, '__proto__').value,
  ).toBe(result.mark);
  expect(Object.getPrototypeOf(result.nested)).toBeNull();
  expect(Object.hasOwn(result.sparse, 0)).toBe(false);
  expect(Object.hasOwn(result.sparse, 1)).toBe(true);
  expect(Object.is(result.minusZero, -0)).toBe(true);
  expect(result.nan).toBeNaN();
  expect(result.self).toBe(result);
  expect(digestCandidateData('\ud800')).not.toBe(digestCandidateData('\ud801'));
  expect(digestCandidateData({ a: undefined })).not.toBe(
    digestCandidateData({}),
  );
  const getter = jest.fn();
  const config = Object.defineProperty({}, 'bad', {
    get: getter,
    enumerable: true,
  });
  expect(() => encodeCandidateData(config)).toThrow('config-not-serializable');
  expect(getter).not.toHaveBeenCalled();
});

describe('project reads and change preconditions', () => {
  const file = 'src/nested/page.js';
  const source = 'a\ud83d\ude00b';
  let scratch;
  let root;
  let base;
  beforeEach(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-candidate-'));
    root = fs.realpathSync.native(path.join(scratch));
    fs.mkdirSync(path.join(root, 'src/nested'), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
    base = {
      config: encodeCandidateData({
        rootDir: root,
        outDir: path.join(root, 'generated'),
      }),
      sources: { [file]: sha256(source) },
      hostSourceOverlays: {},
    };
  });
  afterEach(() => fs.rmSync(scratch, { recursive: true, force: true }));

  test.each(['missing', 'wrong kind', 'link to a file'])(
    'a listing rejects a base ancestor with %s and accepts the intact directory',
    (replacement) => {
      expect(createCandidateReadSet(base, fs).list('src')).toEqual({
        nested: 'directory',
      });
      const directory = path.join(root, 'src/nested');
      fs.rmSync(directory, { recursive: true });
      if (replacement === 'wrong kind') fs.writeFileSync(directory, source);
      if (replacement === 'link to a file') {
        fs.writeFileSync(path.join(root, 'decoy.js'), source);
        fs.symlinkSync('../decoy.js', directory);
      }
      const reads = createCandidateReadSet(base, fs);
      expect(() => reads.list('src')).toThrow('base-diverged');
      expect(() => reads.observe('src/nested')).toThrow('base-diverged');
      expect(() => reads.readSource(file)).toThrow('base-diverged');
    },
  );

  test('a listing rejects a base file replaced by a directory', () => {
    fs.unlinkSync(path.join(root, file));
    fs.mkdirSync(path.join(root, file));
    expect(() => createCandidateReadSet(base, fs).list('src/nested')).toThrow(
      'base-diverged',
    );
  });

  test('verification binds content, negative probes, listing kind and same-content real-path retargets', () => {
    const first = path.join(root, file);
    const second = path.join(root, 'src/nested/other.js');
    const link = path.join(root, 'src/alias.js');
    fs.writeFileSync(second, source);
    fs.symlinkSync('nested/page.js', link);
    fs.mkdirSync(path.join(root, 'src/entry'));
    const reads = createCandidateReadSet(base, fs);
    expect(reads.list('src')).toEqual({
      'alias.js': 'link',
      entry: 'directory',
      nested: 'directory',
    });
    expect(reads.observe('src/alias.js')).toEqual({ kind: 'file', real: file });
    expect(reads.observe('src/absent.js')).toEqual({ kind: 'absent' });
    expect(reads.readSource(file)).toBe(source);
    const { evidence, evidenceDigest } = reads.evidence();
    expect(verifyCandidateEvidence(root, evidence, fs)).toEqual({
      verified: true,
    });
    expect(reads.evidence().evidenceDigest).toBe(evidenceDigest);
    fs.unlinkSync(link);
    fs.symlinkSync('nested/other.js', link);
    expect(verifyCandidateEvidence(root, evidence, fs).paths).toEqual([
      'src/alias.js',
    ]);
    fs.rmdirSync(path.join(root, 'src/entry'));
    fs.writeFileSync(path.join(root, 'src/entry'), '');
    expect(verifyCandidateEvidence(root, evidence, fs).paths).toEqual([
      'src',
      'src/alias.js',
    ]);
    fs.writeFileSync(path.join(root, 'src/absent.js'), '');
    fs.writeFileSync(first, 'new content');
    expect(reads.readSource(file)).toBe(source);
    expect(verifyCandidateEvidence(root, evidence, fs)).toEqual({
      verified: false,
      reason: 'base-diverged',
      paths: ['src', 'src/absent.js', 'src/alias.js', file],
    });
  });

  test('uncovered and outside-root bytes do not reach the caller', () => {
    const childRoot = path.join(root, 'src');
    fs.writeFileSync(path.join(root, 'secret'), 'outside');
    fs.symlinkSync('../secret', path.join(childRoot, 'outside.js'));
    fs.writeFileSync(path.join(childRoot, 'uncovered.js'), 'uncovered');
    const readFileSync = jest.fn(fs.readFileSync);
    const reads = createCandidateReadSet(
      {
        ...base,
        config: encodeCandidateData({
          rootDir: childRoot,
          outDir: path.join(childRoot, 'generated'),
        }),
        sources: {},
      },
      { ...fs, readFileSync },
    );
    expect(reads.observe('uncovered.js').kind).toBe('file');
    expect(() => reads.readSource('uncovered.js')).toThrow('undeclared');
    expect(() => reads.readSource('outside.js')).toThrow('outside-root');
    expect(() => reads.readSource('../secret')).toThrow('outside-root');
    expect(readFileSync).not.toHaveBeenCalled();
  });

  test('the change layer binds UTF-16 ranges, expected hashes and on-disk absence', () => {
    const edit = { start: 1, end: 3, text: 'X' };
    const added =
      path.sep === '/' ? 'src/new/child:part.js' : 'src/new/child.js';
    const changes = prepareCandidateChanges(base, [
      {
        kind: 'edit',
        path: file,
        expectedSha256: sha256(source),
        edits: [edit],
      },
      { kind: 'create', path: added, text: 'new' },
    ]);
    edit.text = 'mutated';
    expect(changes.changes[0].edits[0].text).toBe('X');
    expect(prepareCandidateChanges(base, changes.changes).changeHash).toBe(
      changes.changeHash,
    );
    const reads = createCandidateReadSet(base, fs);
    expect(reads.preconditions(changes.changes)).toEqual({
      [file]: 'aXb',
      [added]: 'new',
    });
    expect(reads.evidence().evidence.facts[added]).toEqual({ kind: 'absent' });
    fs.mkdirSync(path.join(root, 'src/new'));
    fs.writeFileSync(path.join(root, added), 'already here');
    expect(() =>
      createCandidateReadSet(base, fs).preconditions(changes.changes),
    ).toThrow(
      expect.objectContaining({ reason: 'base-diverged', paths: [added] }),
    );
    fs.rmSync(path.join(root, 'src/new'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/new'), '');
    expect(() =>
      createCandidateReadSet(base, fs).preconditions(changes.changes),
    ).toThrow('base-diverged');
    expect(() =>
      applyCandidateEdits(source, {
        path: file,
        edits: [{ start: 0, end: 5, text: '' }],
      }),
    ).toThrow('invalid-edits');
    // Ranges may split a surrogate pair, but the resulting text may not.
    const smile = '\u{1f600}';
    const half = (text) => ({
      path: file,
      edits: [{ start: 0, end: 1, text }],
    });
    expect(applyCandidateEdits(smile, half(smile[0]))).toBe(smile);
    expect(() => applyCandidateEdits(smile, half(''))).toThrow('invalid-edits');
    expect(() =>
      prepareCandidateChanges(base, [
        { kind: 'create', path: added, text: smile[0] },
      ]),
    ).toThrow(
      expect.objectContaining({ reason: 'invalid-changes', paths: [added] }),
    );
    expect(() =>
      prepareCandidateChanges(base, [
        { kind: 'delete', path: file, expectedSha256: sha256('wrong') },
      ]),
    ).toThrow('base-diverged');
    expect(() =>
      prepareCandidateChanges(base, [
        { kind: 'create', path: 'generated/forbidden.js', text: '' },
      ]),
    ).toThrow('invalid-change-path');
  });

  test('deletion requires the original file and leaves its disk evidence intact', () => {
    const { changes } = prepareCandidateChanges(base, [
      { kind: 'delete', path: file, expectedSha256: sha256(source) },
    ]);
    const reads = createCandidateReadSet(base, fs);
    expect(reads.preconditions(changes)).toEqual({ [file]: null });
    expect(reads.list('src/nested')).toEqual({ 'page.js': 'file' });
    fs.unlinkSync(path.join(root, file));
    expect(() =>
      createCandidateReadSet(base, fs).preconditions(changes),
    ).toThrow('base-diverged');
    expect(
      verifyCandidateEvidence(root, reads.evidence().evidence, fs).paths,
    ).toContain(file);
  });
});

test('compiler identity binds loader results in both directions, formats, bytes and Node', () => {
  const ledger = createCompilerLoadLedger();
  const parent = 'file:///compiler.mjs';
  const target = 'file:///dep.mjs';
  const binary = 'file:///binary.wasm';
  const absent = { failed: 'MODULE_NOT_FOUND' };
  ledger.resolution(parent, 'require', './dep', target);
  ledger.resolution(parent, 'require', './optional', absent);
  ledger.load(target, 'module', 'export const a = 1;');
  ledger.load(binary, 'wasm', new Uint8Array([0x00, 0xff]).buffer);
  const { record, compilerDigest } = ledger.identity();
  expect(record.files[target].sha256).toBe(sha256('export const a = 1;'));
  expect(record.files[binary].sha256).toBe(sha256(Buffer.from([0x00, 0xff])));
  const check = createCompilerLoadLedger({ declared: record });
  const mismatch = (detail) =>
    expect.objectContaining({ reason: 'compiler-identity-mismatch', detail });
  expect(() =>
    check.resolution(parent, 'require', './optional', absent),
  ).not.toThrow();
  expect(check.identity().compilerDigest).toBe(compilerDigest);
  expect(() => check.resolution(parent, 'require', './dep', absent)).toThrow(
    mismatch('request-retargeted'),
  );
  expect(() =>
    check.resolution(parent, 'require', './optional', target),
  ).toThrow(mismatch('request-retargeted'));
  expect(() =>
    check.resolution(parent, 'require', './optional', {
      failed: 'ERR_INVALID_PACKAGE_CONFIG',
    }),
  ).toThrow(mismatch('request-retargeted'));
  expect(() => check.resolution(parent, 'import', './dep', target)).toThrow(
    mismatch('undeclared-load'),
  );
  expect(() => check.load(target, 'commonjs', 'export const a = 1;')).toThrow(
    mismatch('file-changed'),
  );
  expect(() => check.load(target, 'module', 'export const a = 2;')).toThrow(
    mismatch('file-changed'),
  );
  expect(() => check.failedLoad(target)).toThrow(mismatch('file-changed'));
  expect(() =>
    createCompilerLoadLedger({ declared: record, node: 'other' }),
  ).toThrow(mismatch('file-changed'));
});
