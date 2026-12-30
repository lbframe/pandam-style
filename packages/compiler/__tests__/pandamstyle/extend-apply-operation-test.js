/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-08.1: `extend.check`, `extend.apply` and `extend.result` through the
 * registered protocol, on a real session, the real candidate worker and the
 * real disk store. The host is the smallest one: it loads the definition from
 * its file and publishes, as the development servers do. Those have their own
 * runs (`packages/vite/test`, `packages/rsbuild/test`).
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compiler,
  declares,
  hashTree,
  observedTriple,
  request as envelope,
} from './agent-helpers.js';
import { APPROVED, evaluate, place } from './design-packages-support.js';
import { evaluateDefinitionText } from './pms-helpers.js';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';

jest.setTimeout(90_000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const definitionName = 'design.config.mjs';
const page = 'src/page.js';
const PRIVATE_NAME = 'hiddenBrand';
const PRIVATE_VALUE = '#0badf00d';
const ALL = ['consult', 'extend-design-system', 'simulate', 'mutate-sources'];

const definitionText = `import { token } from '@pandamstyle/compiler/config';

const spacing = {
  md: { value: '16px', visibility: 'public' },
};

export default {
  systemId: 'extension@1',
  tokens: {
    spacing,
    colors: {
      ink: { value: '#123456', visibility: 'public' },
      unused: { value: '#654321', visibility: 'public' },
      ${PRIVATE_NAME}: { value: '${PRIVATE_VALUE}', visibility: 'private' },
      brand: { ref: 'colors.${PRIVATE_NAME}', visibility: 'public' },
    },
  },
  recipes: {
    button: { variants: { tone: { plain: { color: token('colors.brand') } } } },
  },
};
`;
const pageText = (gap = 'md', color = 'ink') =>
  `import { create, token } from '../.pandamstyle/design.pandamstyle.js';
export const styles = create({
  box: { gap: token('spacing.${gap}'), color: token('colors.${color}') },
});
`;
const ADDED = "  status: { value: '4px', visibility: 'public' },\n";
const extension = {
  intent: 'Give pending transfers a semantic spacing level.',
  missingConcept: 'Spacing for the amount and its status.',
  affectedUsages: [page],
  alternatives: ['spacing.md crowds the status on narrow screens.'],
  gapType: 'missing-vocabulary',
  proposal: {
    target: { token: 'spacing.status' },
    summary: 'Add a semantic spacing level for this use.',
  },
  expectedVerification: ['Compile the definition and the page.'],
};

const entryOf = (name) => compiler.REGISTRY.byName[name];
const digest = (text) => createHash('sha256').update(text).digest('hex');
const roots = [];
let project;

/** What a development host does, with a place to fail at each boundary. */
function createHost(session, definitionFile) {
  const seen = { writes: 0, publications: 0 };
  const hooks = { afterWrite: null, load: null };
  let queue = Promise.resolve();
  const run = async (write) => {
    const { files } = await write();
    if (files.length === 0) return null;
    seen.writes += 1;
    await hooks.afterWrite?.();
    const definition = evaluate(definitionFile).default;
    hooks.load?.(definition);
    const { revision: baseRevision } = await session.current();
    const { revision } = await session.applyChanges({
      baseRevision,
      mode: 'watcher',
      changed: [],
      added: [],
      removed: [],
      renamed: [],
      definition,
    });
    const { ok } = await session.validate(revision);
    if (!ok)
      return { revision, ok, publication: 'not-published', generationId: null };
    const { generationId } = await session.compile(revision);
    seen.publications += 1;
    return { revision, ok, publication: 'published', generationId };
  };
  return {
    seen,
    hooks,
    applySources: (write) => {
      const result = queue.then(() => run(write));
      queue = result.catch(() => {});
      return result;
    },
  };
}

async function open({
  text = definitionText,
  source = pageText(),
  workspace = null,
} = {}) {
  const parent = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-extend-')),
  );
  roots.push(parent);
  const root = workspace === null ? parent : path.join(parent, 'app');
  workspace?.(parent, root);
  const definitionFile = path.join(root, definitionName);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(definitionFile, text);
  fs.writeFileSync(path.join(root, page), source);
  const session = compiler.createPublicProjectSession({
    projectId: 'extension',
    rootDir: root,
    definition: evaluate(definitionFile).default,
    roots: ['src'],
    outDir: '.pandamstyle',
    designSystemFile: 'design.pandamstyle.js',
  });
  const { revision } = await session.initialize();
  if ((await session.validate(revision)).ok) await session.compile(revision);
  const host = createHost(session, definitionFile);
  const bind = async (options = {}) => {
    const binding = await compiler.createAgentBinding({
      session,
      applySources: host.applySources,
      definitionFile,
      ...options,
    });
    const mint = (grants) => binding.mintCapability({ grants });
    const all = mint(ALL);
    const consumer = mint(['consult']);
    return {
      binding,
      mint,
      call: (operation, input, capability = all, extra = {}) =>
        binding.dispatch(envelope(operation, input), { capability, ...extra }),
      ask: (operation, input) =>
        binding.dispatch(envelope(operation, input), { capability: consumer }),
    };
  };
  const agent = await bind();
  return {
    root,
    definitionFile,
    session,
    host,
    bind,
    ...agent,
    read: (name = definitionName) =>
      fs.readFileSync(path.join(root, name), 'utf8'),
    write: (value, name = definitionName) =>
      fs.writeFileSync(path.join(root, name), value),
    revision: async () => (await session.current()).revision,
    /** The host takes the current files, as after a save. */
    async save(value, name = definitionName) {
      fs.writeFileSync(path.join(root, name), value);
      const { revision: next } = await session.applyChanges({
        baseRevision: (await session.current()).revision,
        mode: 'watcher',
        changed: name === definitionName ? [] : [name],
        added: [],
        removed: [],
        renamed: [],
        ...(name === definitionName
          ? { definition: evaluate(definitionFile).default }
          : {}),
      });
      return session.validate(next);
    },
  };
}

/** The edit that turns the current definition into `after`. */
function editOf(before, after) {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < Math.min(before.length, after.length) - start &&
    before.at(-1 - end) === after.at(-1 - end)
  )
    end++;
  return {
    path: definitionName,
    expectedSha256: digest(before),
    edits: [
      {
        start,
        end: before.length - end,
        text: after.slice(start, after.length - end),
      },
    ],
  };
}

const withStatus = (text = definitionText) =>
  text.replace('const spacing = {\n', `const spacing = {\n${ADDED}`);

/** Request under `consult`, proposal under the extension grant. */
async function propose(agent, body = extension, unresolvedReason = null) {
  const rev = await project.revision();
  const requested = await agent.ask('extend.request', { rev, request: body });
  const { requestDigest } = requested.result;
  const proposed = await agent.call('extend.propose', {
    rev,
    request: body,
    requestDigest,
    unresolvedReason,
  });
  const { sha256: proposalDigest } = compiler.recordInfo([
    'pandamstyle-extension-proposal-v1',
    requestDigest,
  ]);
  expect([undefined, proposalDigest]).toContain(
    proposed.result.decision.proposalDigest,
  );
  return {
    rev,
    request: body,
    requestDigest,
    proposalDigest,
  };
}

async function check(after = withStatus(), agent = project, link = null) {
  const input = {
    ...(link ?? (await propose(agent))),
    edit: editOf(project.read(), after),
  };
  return { input, checked: await agent.call('extend.check', input) };
}

function expectRefused(name, response, outcome, reason) {
  expect([response.outcome, response.failure?.reason]).toEqual([
    outcome,
    reason,
  ]);
  expect(declares(entryOf(name), observedTriple(response))).toBe(true);
}

const applied = ({ outcome, failure, result }) => ({
  outcome,
  failure,
  result,
});

afterEach(async () => {
  await project?.session.close();
  project = null;
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});

qualifiedTest(
  'B: request, proposal, check, publication and delta complete with linked identities',
  async () => {
    // The page already uses the missing token, so the revision is invalid.
    project = await open({ source: pageText('status') });
    const before = hashTree(project.root);
    const { input, checked } = await check();
    expect(checked.outcome).toBe('success');
    const { checkId } = checked.result;
    const links = {
      requestDigest: input.requestDigest,
      proposalDigest: input.proposalDigest,
      baseRevision: input.rev,
      definition: {
        path: definitionName,
        before: digest(definitionText),
        after: digest(withStatus()),
      },
      vocabulary: { status: 'changed', added: 1, changed: 0, removed: 0 },
    };
    expect(checked.result).toMatchObject({
      ...links,
      verdict: { ok: true },
      diagnostics: { total: 0, entries: [] },
      page: {
        records: [
          {
            change: 'added',
            entity: { token: 'spacing.status' },
            usages: null,
          },
        ],
      },
      next: [{ step: 'apply-check' }],
    });
    // The same check twice is one record, and neither touched the project.
    expect((await check()).checked.result.checkId).toBe(checkId);
    expect(hashTree(project.root)).toEqual(before);
    expect(await project.revision()).toEqual(input.rev);
    const waiting = await project.ask('extend.result', {
      requestDigest: input.requestDigest,
    });
    expect(waiting.result).toMatchObject({
      status: 'checked',
      revision: null,
      publication: null,
      next: [{ step: 'wait-for-apply' }],
    });
    expect(JSON.stringify(waiting)).not.toContain(checkId);

    const response = await project.call('extend.apply', {
      rev: input.rev,
      checkId,
    });
    expect(response.outcome).toBe('success');
    const revision = { ...input.rev, revisionId: input.rev.revisionId + 1 };
    const { generationId } = (await project.session.current()).generation;
    expect(response.result).toEqual({
      checkId,
      ...links,
      state: 'applied',
      files: [{ path: definitionName, state: 'written' }],
      revision,
      verdict: { ok: true },
      publication: { status: 'published', generationId },
      previous: null,
      next: [{ step: 'check-revision' }],
    });
    expect(project.read()).toBe(withStatus());
    expect(project.host.seen).toEqual({ writes: 1, publications: 1 });

    // The requester holds only its digest and `consult`.
    const answer = await project.ask('extend.result', {
      requestDigest: input.requestDigest,
    });
    expect(answer.outcome).toBe('success');
    expect(answer.identities.revision).toEqual(revision);
    expect(answer.result).toMatchObject({
      requestDigest: input.requestDigest,
      proposalDigest: input.proposalDigest,
      status: 'applied',
      baseRevision: input.rev,
      revision,
      verdict: { ok: true },
      publication: { status: 'published', generationId },
      vocabulary: links.vocabulary,
      next: [{ step: 'refresh-context' }],
    });
    const seen = JSON.stringify(answer);
    for (const withheld of [
      checkId,
      definitionName,
      links.definition.before,
      links.definition.after,
      PRIVATE_NAME,
      PRIVATE_VALUE,
    ])
      expect(seen).not.toContain(withheld);
  },
);

qualifiedTest(
  'A: no missing grant, copied grant or copied identity checks or applies an extension',
  async () => {
    project = await open();
    const { input, checked } = await check();
    const { checkId } = checked.result;
    const write = { rev: input.rev, checkId };
    const before = hashTree(project.root);
    for (const [grants, needed] of [
      [['consult'], 'extend-design-system'],
      [['consult', 'simulate', 'mutate-sources'], 'extend-design-system'],
      [['consult', 'extend-design-system'], null],
    ]) {
      const capability = project.mint(grants);
      for (const [name, body, second] of [
        ['extend.check', input, 'simulate'],
        ['extend.apply', write, 'mutate-sources'],
      ]) {
        const denied = await project.call(name, body, capability);
        expectRefused(name, denied, 'denied-access', 'missing-grant');
        expect(denied.failure.capability).toBe(`grant:${needed ?? second}`);
        expect(denied.result).toBeNull();
      }
    }
    for (const copied of [{ grants: ALL }, { ...project.mint(ALL) }, null])
      for (const [name, body] of [
        ['extend.check', input],
        ['extend.apply', write],
      ])
        expect((await project.call(name, body, copied)).outcome).toBe(
          'denied-access',
        );
    for (const claim of [{ grants: ALL }, { grant: ALL[1] }, { role: 'owner' }])
      expect(
        (await project.ask('extend.result', { ...write, ...claim })).outcome,
      ).toBe('invalid-input');

    // Each write operation knows its own records only.
    for (const [agent, name, body] of [
      [project, 'repair.apply', { rev: input.rev, proposalId: checkId }],
      [await project.bind(), 'extend.apply', write],
    ])
      expectRefused(
        name,
        await agent.call(name, body),
        'invalid-input',
        'unknown-candidate',
      );
    const forged = digest('forged');
    for (const [fields, reason] of [
      [{ requestDigest: forged }, 'extension-request-mismatch'],
      [{ proposalDigest: forged }, 'extension-proposal-mismatch'],
      [{ edit: { ...input.edit, path: page } }, 'not-definition-file'],
    ])
      expectRefused(
        'extend.check',
        await project.call('extend.check', { ...input, ...fields }),
        'invalid-input',
        reason,
      );
    // Another binding never saw the proposal.
    expectRefused(
      'extend.check',
      await (await project.bind()).call('extend.check', input),
      'invalid-input',
      'unknown-proposal',
    );
    // A page agent cannot reach the definition through a candidate either.
    const candidate = await project.call('candidate.create', {
      rev: input.rev,
      changes: [{ kind: 'edit', ...input.edit }],
    });
    expect(candidate.outcome).toBe('stale-revision');
    expect(hashTree(project.root)).toEqual(before);
    expect(project.host.seen.writes).toBe(0);
    expect((await project.call('publish', {})).failure.reason).toBe(
      'host-session',
    );
  },
);

qualifiedTest(
  'C: an unresolved request keeps its status, alternatives and reason, and has no check',
  async () => {
    project = await open();
    const sure = 'Which of the two status rows is meant?';
    for (const [body, reason, reviewReason] of [
      [
        { ...extension, gapType: 'ambiguous', proposal: null },
        'ambiguous',
        null,
      ],
      [{ ...extension, gapType: 'incompatible' }, 'incompatible', null],
      [extension, 'review-unresolved', sure],
    ]) {
      const link = await propose(project, body, reviewReason);
      const { checked } = await check(withStatus(), project, link);
      // The digest of a proposal can be computed, and opens nothing by itself.
      expectRefused(
        'extend.check',
        checked,
        'constraint-violation',
        'request-unresolved',
      );
      const answer = await project.ask('extend.result', {
        requestDigest: link.requestDigest,
      });
      expect(answer.result).toMatchObject({
        status: 'unresolved',
        reason,
        reviewReason,
        alternatives: extension.alternatives.map((text) => ({ text })),
        proposalDigest: null,
        next: [{ step: 'clarify-request' }],
      });
    }
    expectRefused(
      'extend.result',
      await project.ask('extend.result', { requestDigest: digest('x') }),
      'invalid-input',
      'unknown-request',
    );
  },
);

qualifiedTest(
  'D: a concurrent definition change is a conflict, asks for a new check and makes the results stale',
  async () => {
    project = await open();
    const context = async (extra = {}) =>
      project.ask('context', {
        rev: await project.revision(),
        task: { objective: { intent: 'extend', text: 'spacing' } },
        budget: { bytes: 65536 },
        ...extra,
      });
    const held = await context();
    const { input, checked } = await check();
    const write = { rev: input.rev, checkId: checked.result.checkId };
    const second = await check(
      withStatus(),
      project,
      await propose(project, {
        ...extension,
        intent: 'Another agent needs the same level.',
      }),
    );
    const waiting = {
      rev: second.input.rev,
      checkId: second.checked.result.checkId,
    };
    expect(waiting.checkId).not.toBe(write.checkId);
    const other = definitionText.replace("'16px'", "'18px'");

    // On disk only: the owner has not taken it yet.
    project.write(other);
    const stale = await project.call('extend.apply', write);
    expectRefused('extend.apply', stale, 'stale-revision', 'base-diverged');
    expect(stale.result).toMatchObject({
      state: 'not-applied',
      next: [{ step: 'request-again' }],
    });
    expect(project.read()).toBe(other);
    // The check does not take a file that the owner has not loaded.
    const early = { ...input, edit: editOf(other, withStatus(other)) };
    expectRefused(
      'extend.check',
      await project.call('extend.check', early),
      'constraint-violation',
      'definition-differs',
    );

    // During the write, after every check of the owner.
    project.write(definitionText);
    const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
    const manager = hooks.candidateRetained((value) => value);
    const { readCompilerIdentity } = manager;
    manager.readCompilerIdentity = async () => {
      project.write(other);
      return readCompilerIdentity();
    };
    expectRefused(
      'extend.apply',
      await project.call('extend.apply', write),
      'stale-revision',
      'base-diverged',
    );
    manager.readCompilerIdentity = readCompilerIdentity;
    expect(project.read()).toBe(other);
    expect(project.host.seen.writes).toBe(0);

    // Between the last look at the file and its replacement.
    project.write(definitionText);
    const { linkSync } = fs;
    const link = jest.spyOn(fs, 'linkSync').mockImplementation((...args) => {
      link.mockRestore();
      project.write(other);
      return linkSync(...args);
    });
    const conflict = await project.call('extend.apply', write);
    expectRefused('extend.apply', conflict, 'constraint-violation', 'conflict');
    expect(conflict.result).toMatchObject({
      state: 'not-applied',
      files: [{ path: definitionName, state: 'changed' }],
      revision: null,
      next: [{ step: 'request-again' }],
    });
    expect(
      (
        await project.ask('extend.result', {
          requestDigest: input.requestDigest,
        })
      ).result,
    ).toMatchObject({ status: 'not-applied', reason: 'conflict' });
    expect(project.read()).toBe(other);
    expect(project.host.seen.writes).toBe(0);

    // Taken by the owner: the record, the request and the context are old.
    await project.save(other);
    const rev = await project.revision();
    for (const [body, outcome, reason] of [
      [waiting, 'stale-revision', 'revision-mismatch'],
      [{ ...waiting, rev }, 'invalid-input', 'unknown-candidate'],
      // The one that met the change has its receipt.
      [write, 'constraint-violation', 'conflict'],
    ])
      expectRefused(
        'extend.apply',
        await project.call('extend.apply', body),
        outcome,
        reason,
      );
    expectRefused(
      'extend.check',
      await project.call('extend.check', input),
      'stale-revision',
      'revision-mismatch',
    );
    expect(
      (
        await project.ask('extend.result', {
          requestDigest: input.requestDigest,
        })
      ).result,
    ).toMatchObject({ next: [{ step: 'request-again' }] });
    const late = await project.ask('extend.result', {
      requestDigest: second.input.requestDigest,
    });
    expect(late.result).toMatchObject({
      status: 'stale',
      vocabulary: null,
      next: [{ step: 'request-again' }],
    });
    expect((await context({ rev: input.rev })).failure.reason).toBe(
      'revision-mismatch',
    );

    // A new check on the new definition goes through, and keeps the other edit.
    const again = await check(withStatus(other));
    expect(again.checked.outcome).toBe('success');
    const response = await project.call('extend.apply', {
      rev,
      checkId: again.checked.result.checkId,
    });
    expect(response.outcome).toBe('success');
    expect(project.read()).toBe(withStatus(other));
    const delta = await context({ since: held.result.summary.cursor });
    expect(delta.outcome).toBe('success');
    expect(JSON.stringify(delta.result)).toContain('spacing.status');
  },
);

qualifiedTest(
  'a removal or a change that breaks a page is stated by the check, which then has no id',
  async () => {
    project = await open();
    const tree = hashTree(project.root);
    const without = (name) =>
      withStatus().replace(new RegExp(`\\n +${name}: \\{.*`), '');
    const { input, checked } = await check(without('ink'));
    expectRefused(
      'extend.check',
      checked,
      'constraint-violation',
      'candidate-invalid',
    );
    expect(checked.result).toMatchObject({
      checkId: null,
      verdict: { ok: false },
      diagnostics: {
        total: 1,
        entries: [{ code: 'PMS_UNKNOWN_TOKEN', file: page, line: 3 }],
      },
      vocabulary: { added: 1, changed: 0, removed: 1 },
      next: [{ step: 'edit-definition' }],
    });
    // What can break comes first, with the sites that use it.
    expect(checked.result.page.records[0]).toEqual({
      change: 'removed',
      entity: { token: 'colors.ink' },
      usages: { sites: 1, complete: true },
    });
    expect(
      (
        await project.ask('extend.result', {
          requestDigest: input.requestDigest,
        })
      ).result,
    ).toMatchObject({ status: 'check-refused', reason: 'candidate-invalid' });

    // Nothing uses this one, and a value of a public token is a change.
    const allowed = await check(
      without('unused').replace("'16px'", "'18px'"),
      project,
      input,
    );
    expect(allowed.checked.outcome).toBe('success');
    expect(allowed.checked.result.page.records).toEqual([
      {
        change: 'removed',
        entity: { token: 'colors.unused' },
        usages: { sites: 0, complete: true },
      },
      {
        change: 'changed',
        entity: { token: 'spacing.md' },
        usages: { sites: 1, complete: true },
      },
      { change: 'added', entity: { token: 'spacing.status' }, usages: null },
    ]);
    expect(JSON.stringify(allowed.checked)).not.toContain('18px');

    // A definition that the compiler refuses has no vocabulary to compare.
    const invalid = await check(
      withStatus().replace(`colors.${PRIVATE_NAME}`, 'colors.nowhere'),
      project,
      input,
    );
    expect(invalid.checked.failure.reason).toBe('candidate-invalid');
    expect(invalid.checked.result).toMatchObject({
      checkId: null,
      verdict: { ok: false },
      vocabulary: null,
    });
    expect(invalid.checked.result.diagnostics.total).toBeGreaterThan(0);

    // CE-08.1: no definition can approve or write a name without its rule.
    for (const [field, code] of [
      [
        "propertyDomains: { animationName: { values: ['spin'] } },",
        'PMS_INVALID_PROPERTY_DOMAIN',
      ],
      [
        "turning: { base: { animationName: 'spin' } },",
        'PMS_UNSUPPORTED_PROPERTY',
      ],
    ]) {
      const recipe = field.startsWith('turning');
      const named = await check(
        recipe
          ? withStatus().replace('  recipes: {', `  recipes: {\n    ${field}`)
          : withStatus().replace('  recipes: {', `  ${field}\n  recipes: {`),
        project,
        input,
      );
      expect(named.checked.failure.reason).toBe('candidate-invalid');
      expect(named.checked.result.diagnostics.entries).toEqual([
        expect.objectContaining({ code }),
      ]);
    }

    // CE-09.2: the check reads the same files as the build, with its refusals.
    const image = async (value) => {
      const { checked: answer } = await check(
        withStatus().replace(
          '  recipes: {',
          `  resources: { hero: { kind: 'asset', value: ${JSON.stringify(value)} } },\n  recipes: {`,
        ),
        project,
        input,
      );
      return answer.outcome === 'success'
        ? 'success'
        : answer.result.diagnostics.entries.map(({ code }) => code);
    };
    for (const value of [
      { file: './hero.png' },
      { file: '../../../../etc/passwd' },
      { url: 'https://cdn.example.com/hero.png' },
    ])
      expect(await image(value)).toEqual(['PMS_INVALID_RESOURCE']);
    expect(hashTree(project.root)).toEqual(tree);
    const hero = path.join(project.root, 'hero.png');
    fs.writeFileSync(hero, Buffer.from('\x89PNG\r\n\x1a\n\xff', 'latin1'));
    expect(await image({ file: './hero.png' })).toBe('success');
    fs.writeFileSync(hero, 'not an image');
    expect(await image({ file: './hero.png' })).toEqual([
      'PMS_INVALID_RESOURCE',
    ]);
  },
);

qualifiedTest(
  'extension checks retain the compiler reason for unsafe text and invalid numeric uses',
  async () => {
    project = await open({ source: pageText('status') });
    const before = hashTree(project.root);
    const link = await propose(project);
    for (const [value, rule, reason, file] of [
      [
        'calc(var(--name))',
        'value-safety.function-not-approved',
        'function-not-approved',
        null,
      ],
      ['4px !important', 'value-safety.important', 'important', null],
      [['4px', '4px !important'], 'value-safety.important', 'important', null],
      [
        ['4px', '4px'],
        'definition.tokens.fallback',
        'fallback-duplicate',
        null,
      ],
      [['4px', '-4px'], 'category-strict', 'token-value-out-of-domain', page],
      ['-4px', 'category-strict', 'token-value-out-of-domain', page],
      ['4deg', 'category-strict', 'token-value-out-of-domain', page],
    ]) {
      const { checked } = await check(
        withStatus().replace("'4px'", JSON.stringify(value)),
        project,
        link,
      );
      expectRefused(
        'extend.check',
        checked,
        'constraint-violation',
        'candidate-invalid',
      );
      expect(checked.result).toMatchObject({
        checkId: null,
        diagnostics: {
          total: 1,
          entries: [{ code: 'PMS_FORBIDDEN_VALUE', rule, reason, file }],
        },
      });
    }
    expect(hashTree(project.root)).toEqual(before);
  },
);

qualifiedTest(
  'a private entry never shows, and an edit must declare what was asked',
  async () => {
    project = await open();
    const link = await propose(project);
    const only = await check(
      definitionText.replace(PRIVATE_VALUE, '#0badcafe'),
      project,
      link,
    );
    expectRefused(
      'extend.check',
      only.checked,
      'constraint-violation',
      'target-not-declared',
    );
    expect(only.checked.result).toMatchObject({
      checkId: null,
      verdict: { ok: true },
      vocabulary: { status: 'same', added: 0, changed: 0, removed: 0 },
    });
    // The requested name as a private entry is still missing for a consumer.
    const hidden = await check(
      withStatus().replace(
        ADDED,
        ADDED.replace("visibility: 'public'", "visibility: 'private'"),
      ),
      project,
      link,
    );
    expect(hidden.checked.failure.reason).toBe('target-not-declared');
    expect(hidden.checked.result.vocabulary.status).toBe('same');
    // Beside the requested token, a private change is not mentioned.
    const both = await check(
      withStatus().replace(PRIVATE_VALUE, '#0badcafe'),
      project,
      link,
    );
    expect(both.checked.outcome).toBe('success');
    expect(both.checked.result.vocabulary).toEqual({
      status: 'changed',
      added: 1,
      changed: 0,
      removed: 0,
    });
    for (const { checked } of [only, hidden, both]) {
      const text = JSON.stringify(checked);
      for (const secret of [PRIVATE_NAME, PRIVATE_VALUE, '#0badcafe'])
        expect(text).not.toContain(secret);
    }
  },
);

qualifiedTest(
  'a definition that would have to run is refused, and none of it runs',
  async () => {
    project = await open();
    const link = await propose(project);
    const flag = path.join(project.root, 'ran');
    const call = `process.getBuiltinModule('fs').writeFileSync(${JSON.stringify(flag)}, '')`;
    for (const after of [
      `${withStatus()}${call};\n`,
      withStatus().replace("'4px'", `(${call}, '4px')`),
      withStatus().replace("'4px'", "process.env.HOME ? '4px' : '5px'"),
      withStatus().replace('import {', "import 'node:fs';\nimport {"),
      withStatus().replace('export default {', 'export default () => ({'),
    ]) {
      const { checked } = await check(after, project, link);
      expectRefused(
        'extend.check',
        checked,
        'constraint-violation',
        'definition-not-static',
      );
      expect(checked.result).toBeNull();
    }
    expect(fs.existsSync(flag)).toBe(false);
    expect(project.read()).toBe(definitionText);

    // Without a file from the host there is nothing to edit.
    const plain = await project.bind({ definitionFile: undefined });
    const { checked } = await check(withStatus(), plain);
    expectRefused(
      'extend.check',
      checked,
      'unsupported-capability',
      'definition-unavailable',
    );
  },
);

qualifiedTest(
  'a repeated request returns the same receipt and writes nothing',
  async () => {
    project = await open();
    const { input, checked } = await check();
    const write = { rev: input.rev, checkId: checked.result.checkId };
    const first = await project.call('extend.apply', write);
    expect(first.outcome).toBe('success');
    const again = await Promise.all([
      project.call('extend.apply', write),
      project.call('extend.apply', write),
    ]);
    project.write(`${withStatus()}// mine\n`);
    again.push(await project.call('extend.apply', write));
    for (const repeated of again)
      expect(applied(repeated)).toEqual(applied(first));
    expect(project.read()).toBe(`${withStatus()}// mine\n`);
    expect(project.host.seen).toEqual({ writes: 1, publications: 1 });
    // The word exists now, so the same request asks for nothing.
    const rev = await project.revision();
    const repeated = await project.ask('extend.request', {
      rev,
      request: extension,
    });
    expect(repeated.result.decision.reason).toBe('target-already-declared');
  },
);

qualifiedTest(
  'a crash during the write leaves a known state, and nothing more is written',
  async () => {
    project = await open();
    const { input, checked } = await check();
    const write = { rev: input.rev, checkId: checked.result.checkId };
    expect((await project.call('extend.apply', write)).outcome).toBe('success');
    // The disk when the process dies between the two names of the file.
    const store = path.join(project.root, '..pandamstyle.pms-source');
    const journal = path.join(store, 'journal.json');
    const { outcome: _outcome, ...record } = JSON.parse(
      fs.readFileSync(journal, 'utf8'),
    );
    fs.writeFileSync(
      journal,
      JSON.stringify({ ...record, phase: 'writing', completed: 0 }),
    );
    fs.renameSync(project.definitionFile, path.join(store, 'next'));
    fs.writeFileSync(path.join(store, 'held'), definitionText);
    await project.session.close();
    // The host needs the file before it has a session, so before a binding.
    const paths = {
      rootDir: project.root,
      outDir: path.join(project.root, '.pandamstyle'),
    };
    await compiler.restoreInterruptedSource(paths);
    expect(project.read()).toBe(definitionText);
    expect(fs.readdirSync(store)).toEqual(['journal.json']);
    // Nothing to do, and a store that cannot be read: the host goes on.
    await compiler.restoreInterruptedSource(paths);
    await compiler.restoreInterruptedSource({ ...paths, outDir: 'absent' });

    const next = compiler.createPublicProjectSession({
      projectId: 'extension',
      rootDir: project.root,
      definition: evaluateDefinitionText(
        project.definitionFile,
        definitionText,
      ),
      roots: ['src'],
      outDir: '.pandamstyle',
      designSystemFile: 'design.pandamstyle.js',
    });
    const { revision } = await next.initialize();
    await next.validate(revision);
    project.session = next;
    const agent = await project.bind({ session: next });
    expect(agent.binding.sourceRecovery).toEqual({
      state: 'not-applied',
      files: [{ path: definitionName, state: 'not-written' }],
    });
    expect(project.read()).toBe(definitionText);
    const reported = await agent.call('extend.apply', {
      ...write,
      rev: revision,
    });
    expectRefused('extend.apply', reported, 'constraint-violation', 'conflict');
    // The identities ended with the owner that made them.
    expect(reported.result).toMatchObject({
      state: 'not-applied',
      requestDigest: null,
      definition: null,
      next: [{ step: 'request-again' }],
    });
    expect(project.host.seen.writes).toBe(1);
  },
);

qualifiedTest(
  'a host that loads something else than the check, or fails, says so',
  async () => {
    project = await open();
    const first = await check();
    project.host.hooks.load = (definition) => {
      definition.tokens.colors.ink.value = '#000000';
    };
    const write = {
      rev: first.input.rev,
      checkId: first.checked.result.checkId,
    };
    const differs = await project.call('extend.apply', write);
    expectRefused(
      'extend.apply',
      differs,
      'constraint-violation',
      'definition-differs',
    );
    expect(differs.result.state).toBe('applied');
    expect(applied(await project.call('extend.apply', write))).toEqual(
      applied(differs),
    );
    await project.session.close();

    project = await open();
    const second = await check();
    project.host.hooks.afterWrite = () => {
      throw new Error(PRIVATE_VALUE);
    };
    const failed = await project.call('extend.apply', {
      rev: second.input.rev,
      checkId: second.checked.result.checkId,
    });
    expectRefused(
      'extend.apply',
      failed,
      'constraint-violation',
      'publication-not-observed',
    );
    expect(failed.result).toMatchObject({ state: 'applied', revision: null });
    expect(JSON.stringify(failed)).not.toContain(PRIVATE_VALUE);
  },
);

qualifiedTest(
  'a definition that imports packages is extended, with the packages that it has',
  async () => {
    const approved = JSON.stringify(APPROVED).slice(1);
    const text = `import { token } from '@pandamstyle/compiler/config';
import brand from '@acme/brand';

const packages = { brand };
const spacing = {
  md: { value: '16px' },
};

export default {
  systemId: 'extension@1',
  packages,
  tokens: { spacing, colors: { ink: { ref: 'colors.brand.accent' } } },
  recipes: { button: { base: { color: token('colors.brand.soft') } } },
  ${approved};
`;
    // A package of the workspace is outside the root that a check reads.
    const workspace = (parent, root) => {
      for (const name of ['brand', 'ui']) {
        const target = place(parent, name, { workspace: true });
        fs.mkdirSync(path.join(root, 'node_modules/@acme'), {
          recursive: true,
        });
        fs.symlinkSync(target, path.join(root, 'node_modules/@acme', name));
      }
    };
    project = await open({ text, source: pageText('status'), workspace });
    const status = "  status: { value: '4px' },\n";
    const after = text.replace(
      'const spacing = {\n',
      `const spacing = {\n${status}`,
    );

    // Another package has code that no check runs.
    const { checked: other } = await check(
      after
        .replace('import brand', "import ui from '@acme/ui';\nimport brand")
        .replace('{ brand }', '{ brand, ui }'),
    );
    expect(other.failure?.reason).toBe('definition-not-static');

    // So has a module that the text imports and does not use.
    const flag = path.join(project.root, 'ran');
    const code = `process.getBuiltinModule('fs').writeFileSync(${JSON.stringify(flag)}, '')`;
    const { checked: unused } = await check(
      `import unused from ${JSON.stringify(`data:text/javascript,${encodeURIComponent(code)}`)};\n${after}`,
    );
    expect(unused.failure?.reason).toBe('definition-not-static');
    expect(fs.existsSync(flag)).toBe(false);

    const { input, checked } = await check(after);
    expect([checked.failure, checked.outcome]).toEqual([null, 'success']);
    expect(checked.result).toMatchObject({
      verdict: { ok: true },
      vocabulary: { status: 'changed', added: 1, changed: 0, removed: 0 },
    });
    expect(JSON.stringify(checked)).not.toMatch(/sentinelRaw|libs|00aaff/);
    const response = await project.call('extend.apply', {
      rev: input.rev,
      checkId: checked.result.checkId,
    });
    expect(response.result).toMatchObject({
      state: 'applied',
      publication: { status: 'published' },
    });
    expect(project.read()).toBe(after);
  },
);

describe('the definition as data', () => {
  const read = (text, file = 'design.mjs') =>
    compiler.definitionFingerprints(compiler.readDefinitionModule(text, file))
      .version;
  const head = "import { token as t } from '@pandamstyle/compiler/config';\n";

  test('reads what an execution gives', () => {
    const shared = path.join(
      __dirname,
      'fixtures/_shared/design.pms.config.mjs',
    );
    const pilot = path.resolve(
      __dirname,
      '../../../../examples/pilots/vite-react/design.pandamstyle.config.js',
    );
    for (const file of [shared, pilot])
      expect(read(fs.readFileSync(file, 'utf8'))).toBe(
        compiler.definitionFingerprints(evaluateDefinitionText(file)).version,
      );
    const body = `${head}const a = { 2: 'b', 1: 'a', x: -0, ...{ y: [1, ...[null, true]] } };
export const n = \`\${a ? 1 : 2}\`;`;
    expect(() => read(`${body}\nexport default a;`)).toThrow(
      'definition-not-static',
    );
    const tricky = `${head}const px = 4;
const a = { 2: 'b', 1: 'a', x: -0, ...{ x: [1, ...[null, true]], ['__proto__']: 1 } };
export default { a, b: a, c: t('q.r'), [\`k\${px}\`]: \`\${px}px\`, 'x': 1, x: 2 };`;
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-read-'));
    roots.push(directory);
    const file = path.join(directory, 'design.mjs');
    fs.writeFileSync(file, tricky);
    expect(read(tricky)).toBe(
      compiler.definitionFingerprints(evaluateDefinitionText(file)).version,
    );
  });

  test.each([
    ['a function', 'export default () => ({});'],
    ['a call', 'export default Object.freeze({});'],
    ['another import', "import a from './a.js';\nexport default a;"],
    [
      'an import that is not a package',
      "import a from './a.js';\nexport default { tokens: { a }, packages: {} };",
    ],
    [
      'a package that the host did not load',
      "import a from 'a';\nexport default { packages: { a } };",
    ],
    [
      'a named import',
      "import { a } from 'a';\nexport default { packages: { a } };",
    ],
    [
      'a namespace',
      "import * as c from '@pandamstyle/compiler/config';\nexport default {};",
    ],
    ['a later name', 'export default a;\nconst a = {};'],
    ['a variable', 'let a = {};\nexport default a;'],
    ['a statement', 'const a = {};\na.b = 1;\nexport default a;'],
    ['a getter', 'export default { get a() { return 1; } };'],
    ['a method', 'export default { a() {} };'],
    ['a prototype', 'export default { __proto__: {} };'],
    ['a global', 'export default { a: globalThis };'],
    ['a member', 'const a = { b: 1 };\nexport default { c: a.b };'],
    ['a hole', 'export default { a: [1, , 2] };'],
    ['a spread mark', `${head}export default { ...t('a.b') };`],
    ['a regular expression', 'export default { a: /a/ };'],
    ['a big integer', 'export default { a: 1n };'],
    ['no default', 'export const a = {};'],
    ['an array', 'export default [];'],
    ['a syntax error', 'export default {'],
    ['a type in JavaScript', 'export default {} as const;'],
  ])('refuses %s', (_label, text) => {
    expect(() => read(text)).toThrow('definition-not-static');
  });

  test('refuses an import whose package has no place in the definition', () => {
    const brand = { format: 1 };
    const packageOf = (name) => (name === 'brand' ? brand : undefined);
    const after = (more, value = '{ packages: { brand } }') =>
      compiler.readDefinitionModule(
        `import brand from 'brand';\n${more}export default ${value};`,
        'design.mjs',
        packageOf,
      );
    expect(after('')).toEqual({ packages: { brand } });
    // The host would run each of these modules when it loads the text.
    const evil = "import evil from 'data:text/javascript,1';\n";
    for (const [more, value] of [
      [evil],
      [`${evil}const unused = { packages: { evil } };\n`],
      [`${evil}const brands = { x: evil, ...{ x: brand } };\n`],
      [evil, '{ packages: { evil }, packages: { brand } }'],
      [evil, '{ packages: { brand: evil, brand } }'],
      [evil, '{ ...{ packages: { evil } }, packages: { brand } }'],
      [evil, '{ packages: { brand, evil } }'],
      ["import again from 'brand';\n"],
      ['', '{}'],
    ])
      expect(() => after(more, value)).toThrow('definition-not-static');
  });

  test('a TypeScript module can have types', () => {
    const typed =
      'type A = {};\nconst a: A = { b: 1 } as const;\nexport default a satisfies A;';
    expect(read(typed, 'design.ts')).toBe(read('export default { b: 1 };'));
  });
});

test('the owner keeps the last 32 answers for requesters, and no more', async () => {
  project = await open();
  const digests = [];
  for (let index = 0; index < 33; index += 1) {
    const intent = `Request number ${index}.`;
    const { requestDigest } = await propose(project, { ...extension, intent });
    digests.push(requestDigest);
  }
  const reasons = [];
  for (const requestDigest of digests)
    reasons.push(
      (await project.ask('extend.result', { requestDigest })).failure?.reason ??
        null,
    );
  expect(reasons).toEqual(['unknown-request', ...Array(32).fill(null)]);
});
