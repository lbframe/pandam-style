/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const {
  compiler,
  emptyMutation,
  follow,
  readReferenced,
  request,
} = require('./agent-helpers');
const { assertPage, walk } = require('./agent-context-support');
const { openDiscoveryFixture } = require('./discovery-fixture');

const file = (name) => ({ kind: 'file', file: name });
const address = (value) => ({ kind: 'address', address: value });
const token = (name) => address({ token: name });
const use = (id) =>
  `import { create, token } from '../generated/design.pandamstyle';\nexport const styles = create({ page: { padding: token('${id}') } });`;
const budget = { bytes: 100000 };
const LEVELS = ['summary', 'contract', 'examples'];

const system = () => ({
  systemId: 'context-delta',
  tokens: {
    spacing: {
      sm: {
        value: '4px',
        meta: {
          description: 'Espacement étroit 狭い',
          examples: [{ property: 'padding' }],
        },
      },
      md: { value: '8px' },
      probe: { value: '16px', meta: { description: 'Probe text' } },
    },
  },
  recipes: {
    button: {
      visibility: 'public',
      base: { display: 'inline-flex' },
      variants: { tone: { calm: { display: 'grid' } } },
    },
  },
});
const sources = () => ({
  'a.js': use('spacing.sm'),
  'b.js': use('spacing.probe'),
  'c.js': use('spacing.md'),
});

/** A project whose definition and sources move together, one step at a time. */
async function openProject(definition = system(), files = sources()) {
  const project = await openDiscoveryFixture(definition, files);
  const context = async (input, extra = { view: 'detail' }) =>
    project.dispatch(
      'context',
      { rev: await project.revision(), budget, ...input },
      extra,
    );
  await project.session.validate(await project.revision());
  return {
    ...project,
    definition,
    context,
    /** The whole list of a task at the current revision, and its cursor. */
    async whole(input, extra) {
      const { records, pages } = await walk(
        project,
        await context(input, extra),
      );
      return { records, cursor: pages.at(-1).summary.cursor };
    },
    async step(edit) {
      const next = {};
      edit(definition, (name, text) => {
        next[name] = text;
      });
      for (const [name, text] of Object.entries(next))
        project.write(name, text);
      await project.session.applyChanges({
        ...emptyMutation(await project.revision()),
        definition: structuredClone(definition),
      });
      await project.session.validate(await project.revision());
    },
  };
}

/** What a caller does with a delta, from the documented rule alone. */
function applyDelta(held, changes, total) {
  const result = Array.from({ length: total });
  const replaced = new Set(changes.map(({ base }) => base));
  const kept = held.filter((_, ordinal) => !replaced.has(ordinal));
  for (const { index, item } of changes)
    if (item !== undefined) result[index] = item;
  for (let index = 0; index < total; index++)
    if (result[index] === undefined) result[index] = kept.shift();
  expect(kept).toEqual([]);
  return result;
}

const EDITS = [
  [
    'a source edit',
    'behaviour',
    (_, write) => write('a.js', use('spacing.probe')),
  ],
  [
    'a metadata edit',
    'metadata',
    ({ tokens }) => {
      tokens.spacing.sm.meta = { description: 'Edited text' };
    },
  ],
  [
    'a value edit',
    'none',
    ({ tokens }) => {
      tokens.spacing.md.value = '9px';
    },
  ],
  [
    'an added entity that moves the indexes',
    'references',
    ({ tokens }) => {
      tokens.spacing.aa = { value: '1px' };
    },
  ],
  [
    'a contract edit',
    'behaviour',
    ({ recipes }) => {
      recipes.button.variants.tone.loud = { display: 'block' };
    },
  ],
  [
    'an error in a page',
    'behaviour',
    (_, write) => write('a.js', use('spacing.absent')),
  ],
  [
    'its correction',
    'behaviour',
    (_, write) => write('a.js', use('spacing.sm')),
  ],
  [
    'an entity that becomes private',
    'behaviour',
    ({ tokens }) => {
      tokens.spacing.probe.visibility = 'private';
    },
  ],
  [
    'an entity that is removed',
    'behaviour',
    ({ tokens }, write) => {
      delete tokens.spacing.probe;
      write('b.js', use('spacing.md'));
    },
  ],
];

const TASK = {
  files: [file('src/a.js'), file('src/b.js')],
  entities: [
    token('spacing.sm'),
    token('spacing.probe'),
    address({ recipe: 'button', variant: 'tone', value: 'calm' }),
  ],
};

test('a delta rebuilds the exact list of a fresh request across every kind of edit', async () => {
  const project = await openProject();
  try {
    const held = new Map();
    const origin = new Map();
    for (const level of LEVELS) {
      held.set(level, await project.whole({ task: TASK, level }));
      origin.set(level, held.get(level));
    }
    for (const [name, effect, edit] of EDITS) {
      await project.step(edit);
      for (const level of LEVELS) {
        const input = { task: TASK, level };
        const fresh = await project.whole(input);
        for (const from of [held.get(level), origin.get(level)])
          for (const [limits, view] of [
            [{ bytes: 100000 }, 'detail'],
            [{ bytes: 1024, items: 2 }, 'compact'],
          ]) {
            const { records, pages } = await walk(
              project,
              await project.context(
                { ...input, since: from.cursor, budget: limits },
                { view },
              ),
            );
            const { delta, cursor } = pages.at(-1).summary;
            expect(delta).toMatchObject({
              state: 'delta',
              base: from.cursor,
              held: from.records.length,
              total: fresh.records.length,
            });
            expect(cursor).toBe(fresh.cursor);
            expect(
              JSON.stringify(applyDelta(from.records, records, delta.total)),
            ).toBe(JSON.stringify(fresh.records));
            const tally = { added: 0, updated: 0, invalidated: 0, removed: 0 };
            for (const { change } of records) tally[change]++;
            expect(delta).toMatchObject(tally);
            expect(delta.kept).toBe(
              delta.total - tally.added - tally.updated - tally.invalidated,
            );
            if (from === held.get(level) && level === 'examples')
              expect([name, delta.effect]).toEqual([name, effect]);
          }
        held.set(level, fresh);
      }
    }
  } finally {
    await project.close();
  }
}, 60_000);

test('each change states what happened to the item and what kind of edit caused it', async () => {
  const project = await openProject();
  try {
    const input = {
      task: { entities: [token('spacing.sm'), token('spacing.probe')] },
      level: 'examples',
    };
    const describe = (records) =>
      records.map(({ change, effect, item }) => [
        change,
        effect,
        ...(item === undefined ? [] : [item.section]),
      ]);
    const since = async (cursor) =>
      assertPage(await project.context({ ...input, since: cursor }));
    let { cursor } = await project.whole(input);
    const unchanged = await since(cursor);
    expect(unchanged.page.records).toEqual([]);
    expect(unchanged.summary.delta).toMatchObject({
      effect: 'none',
      removed: 0,
    });

    await project.step(({ tokens }) => {
      tokens.spacing.sm.meta.description = 'Other text';
    });
    let delta = await since(cursor);
    expect(describe(delta.page.records)).toEqual([
      ['updated', 'metadata', 'contract'],
      ['updated', 'metadata', 'guidance'],
      ['updated', 'metadata', 'example'],
    ]);
    expect(delta.summary.delta.effect).toBe('metadata');

    ({ cursor } = delta.summary);
    await project.step(({ tokens }) => {
      tokens.spacing.aa = { value: '1px' };
    });
    delta = await since(cursor);
    expect(delta.summary.delta.effect).toBe('references');
    expect(
      delta.page.records.every(({ change }) => change === 'invalidated'),
    ).toBe(true);
    expect(delta.page.records.length).toBeGreaterThan(2);

    ({ cursor } = delta.summary);
    await project.step(({ tokens }) => {
      tokens.spacing.sm = { ref: 'spacing.md' };
    });
    delta = await since(cursor);
    expect(delta.page.records[0]).toMatchObject({
      change: 'updated',
      effect: 'behaviour',
      item: { section: 'contract', body: { enforced: { ref: 'spacing.md' } } },
    });
    // A removal gives the ordinal of what the caller holds, and nothing else.
    expect(delta.page.records.slice(1)).toEqual(
      ['guidance', 'example'].map(() => ({
        kind: 'pandamstyle-context-change',
        schemaVersion: 1,
        change: 'removed',
        effect: 'metadata',
        base: expect.any(Number),
      })),
    );
    expect(delta.summary.delta.effect).toBe('behaviour');
  } finally {
    await project.close();
  }
});

test('an objective tells a metadata edit from a vocabulary edit, and a new order from both', async () => {
  const definition = system();
  definition.tokens.spacing.alpha = { value: '1px' };
  definition.tokens.spacing.beta = { value: '2px' };
  const project = await openProject(definition);
  try {
    const input = { task: { objective: { text: 'narrow' } } };
    const { cursor } = await project.whole(input);
    await project.step(({ tokens }) => {
      tokens.spacing.md.meta = { terms: ['narrow'] };
    });
    const metadata = assertPage(
      await project.context({ ...input, since: cursor }),
    );
    expect(metadata.page.records).toEqual([
      expect.objectContaining({ change: 'added', effect: 'metadata' }),
    ]);
    await project.step(({ tokens }) => {
      tokens.spacing.narrow = { value: '2px' };
    });
    const vocabulary = assertPage(
      await project.context({ ...input, since: metadata.summary.cursor }),
    );
    expect(vocabulary.summary.delta.effect).toBe('behaviour');

    // The same two contracts, unchanged, in the other order.
    const text = (value) => ({ task: { objective: { text: value } } });
    const first = await project.whole(text('alpha bet'));
    const second = await project.whole(text('alph beta'));
    const contracts = ({ records }) =>
      records
        .filter(({ section }) => section === 'contract')
        .map(({ body }) => body.entity.token);
    expect(contracts(second)).toEqual(contracts(first).toReversed());
    const reordered = assertPage(
      await project.context({ ...text('alph beta'), since: first.cursor }),
    );
    expect(
      applyDelta(first.records, reordered.page.records, second.records.length),
    ).toEqual(second.records);
  } finally {
    await project.close();
  }
});

test('an entity that became private leaves the trace of an absent one, and no name', async () => {
  const answers = [];
  for (const hide of [
    (tokens) => {
      tokens.spacing.probe.visibility = 'private';
    },
    (tokens) => {
      delete tokens.spacing.probe;
    },
  ]) {
    const project = await openProject();
    try {
      const seen = [];
      const dispatch = async (...args) => {
        const response = await project.dispatch(...args);
        seen.push(response);
        return response;
      };
      const inputs = LEVELS.flatMap((level) => [
        { task: TASK, level },
        { task: { objective: { text: 'probe' } }, level },
      ]);
      const cursors = [];
      for (const input of inputs) {
        const { records, cursor } = await project.whole(input);
        expect(
          JSON.stringify(records).includes('probe') ||
            input.level === 'summary',
        ).toBe(true);
        cursors.push(cursor);
      }
      const stale = await project.revision();
      await project.step(({ tokens }) => hide(tokens));
      // The second round is answered from the retained list.
      for (const [position, input] of inputs.entries())
        for (const since of [undefined, cursors[position], cursors[position]])
          for (const limits of [budget, { bytes: 1024 }])
            await walk(
              { dispatch },
              await dispatch('context', {
                ...input,
                ...(since === undefined ? {} : { since }),
                rev: await project.revision(),
                budget: limits,
              }),
            );
      const failed = await dispatch('context', {
        ...inputs[0],
        rev: stale,
        budget,
        since: cursors[0],
      });
      expect(failed.failure.reason).toBe('revision-mismatch');
      const text = JSON.stringify(seen);
      expect(text).not.toMatch(/probe|16px/i);
      // The two projects differ by their identities and what covers them.
      const { projectId, sessionId } = stale;
      const cursorsSeen = [];
      answers.push(
        text
          .replaceAll(projectId, '<project>')
          .replaceAll(sessionId, '<session>')
          .replace(
            /"(cursor|since|base)":"([a-f0-9]{64})"/g,
            (_, key, value) => {
              if (!cursorsSeen.includes(value)) cursorsSeen.push(value);
              return `"${key}":${cursorsSeen.indexOf(value)}`;
            },
          ),
      );
    } finally {
      await project.close();
    }
  }
  expect(answers[0]).toBe(answers[1]);
}, 60_000);

test('a base that is unknown, evicted, of another owner or of another session gives the whole context', async () => {
  const project = await openProject();
  let restarted;
  try {
    const input = { task: TASK, level: 'examples' };
    const base = await project.whole(input);
    await project.step(({ tokens }) => {
      tokens.spacing.md.meta = { description: 'Next revision' };
    });
    const plain = await project.context(input);
    const expectFresh = (response, reference = plain) => {
      const { delta, ...summary } = assertPage(response).summary;
      expect(delta).toEqual({ state: 'fresh', reason: 'base-unavailable' });
      const { delta: none, ...expected } = reference.result.summary;
      expect(none).toEqual({ state: 'not-requested' });
      expect(summary).toEqual(expected);
      expect(response.result.page).toEqual(reference.result.page);
    };
    const known = await project.context({ ...input, since: base.cursor });
    expect(known.result.summary.delta.state).toBe('delta');
    expectFresh(await project.context({ ...input, since: 'a'.repeat(64) }));

    // Another owner of the same session.
    const binding = await compiler.createAgentBinding({
      session: project.session,
    });
    const capability = binding.mintCapability({ grants: ['consult'] });
    const asOther = async (extra) =>
      binding.dispatch(
        request(
          'context',
          { rev: await project.revision(), budget, ...input, ...extra },
          { view: 'detail' },
        ),
        { capability },
      );
    expectFresh(await asOther({ since: base.cursor }));

    // The answer starts again, whatever offset the lost delta had reached, and
    // its continuations are those of a whole context.
    const lost = await project.context(
      {
        ...input,
        since: 'b'.repeat(64),
        budget: { bytes: 2048, items: 3 },
        page: { offset: 7, limit: 20 },
      },
      { view: 'compact' },
    );
    expect(lost.result.page.offset).toBe(0);
    expect(lost.references[0].input).not.toHaveProperty('since');
    expect((await walk(project, lost)).records).toEqual(
      plain.result.page.records,
    );

    // 64 later contexts push the oldest one out.
    for (let i = 0; i < 64; i++)
      await project.whole({ task: { objective: { text: `word${i}` } } });
    expectFresh(await project.context({ ...input, since: base.cursor }));

    // A restart keeps the project, not the session.
    const latest = (await project.whole(input)).cursor;
    await project.session.close();
    restarted = compiler.createPublicProjectSession({
      rootDir: project.rootDir,
      roots: [`${project.rootDir}/src`],
      outDir: `${project.rootDir}/generated`,
      definition: structuredClone(project.definition),
    });
    const next = await compiler.createAgentBinding({
      session: restarted,
      initialize: true,
    });
    const rev = (await restarted.current()).revision;
    await restarted.validate(rev);
    const ask = (extra) =>
      next.dispatch(
        request(
          'context',
          { rev, budget, ...input, ...extra },
          { view: 'detail' },
        ),
        { capability: next.mintCapability({ grants: ['consult'] }) },
      );
    const again = await ask({});
    expectFresh(await ask({ since: latest }), again);
    expect(again.result.page).toEqual(plain.result.page);
  } finally {
    await restarted?.close();
    await project.close();
  }
}, 60_000);

test('one request has one answer, from a cold and from a warm store', async () => {
  const project = await openProject();
  try {
    const rev = await project.revision();
    const cold = async () => {
      const binding = await compiler.createAgentBinding({
        session: project.session,
      });
      const capability = binding.mintCapability({ grants: ['consult'] });
      return (input, extra) =>
        binding.dispatch(request('context', { rev, ...input }, extra), {
          capability,
        });
    };
    for (const level of LEVELS)
      for (const limits of [budget, { bytes: 1024 }]) {
        const input = { task: TASK, level, budget: limits };
        const ask = await cold();
        const answers = [];
        for (const dispatch of [ask, ask, await cold()])
          answers.push(JSON.stringify(await dispatch(input)));
        expect(new Set(answers).size).toBe(1);
        // The order and the spelling of the selectors do not name another list.
        const shuffled = await ask({
          ...input,
          task: {
            entities: [...TASK.entities, TASK.entities[0]].reverse(),
            files: TASK.files.toReversed(),
          },
        });
        const { page, summary } = JSON.parse(answers[0]).result;
        expect(shuffled.result.page).toEqual(page);
        expect(shuffled.result.summary.cursor).toBe(summary.cursor);
      }
  } finally {
    await project.close();
  }
});

test('a delta splits under a budget, reads what it withholds and dies with its revision', async () => {
  const project = await openProject();
  try {
    const input = { task: TASK, level: 'examples' };
    const base = await project.whole(input);
    await project.step(({ tokens }, write) => {
      tokens.spacing.sm.meta = {
        description: 'é'.repeat(250),
        examples: [{ property: 'padding' }],
      };
      write('a.js', use('spacing.absent'));
      write('b.js', use('spacing.absent'));
    });
    const first = await project.context(
      { ...input, since: base.cursor, budget: { bytes: 1024 } },
      { view: 'compact' },
    );
    const { summary } = first.result;
    // The new violations come first, and the page says that more follow.
    expect(first.result.page.records[0]).toMatchObject({
      change: 'added',
      item: { section: 'violation' },
    });
    expect(summary.violations).toMatchObject({ errors: 2, inScope: 2 });
    expect(summary.essential.state).toBe('split');
    expect(summary.cursor).toBeNull();
    const { records, pages } = await walk(project, first);
    const withheld = pages.flatMap(({ page }) => page.withheld);
    expect(withheld.map(({ address }) => address.kind)).toContain(
      'context-change',
    );
    const fresh = await project.whole(input);
    expect(applyDelta(base.records, records, fresh.records.length)).toEqual(
      fresh.records,
    );
    // Unchanged violations are not repeated. They stay counted.
    const quiet = assertPage(
      await project.context({ ...input, since: fresh.cursor }),
    );
    expect(quiet.page.records).toEqual([]);
    expect(quiet.summary.violations).toMatchObject({ errors: 2, inScope: 2 });

    await project.step(({ tokens }) => {
      tokens.spacing.md.value = '3px';
    });
    expect(
      (await follow(project.dispatch, first.references[0])).failure.reason,
    ).toBe('revision-mismatch');
    const read = await readReferenced(project.dispatch, {
      operation: 'records.read',
      view: 'compact',
      input: {
        rev: await project.revision(),
        address: { ...withheld[0].address, subject: { entity: 99999 } },
        page: { offset: 0, limit: 64 },
      },
    });
    expect(read.response.failure.reason).toBe('index-out-of-range');
  } finally {
    await project.close();
  }
});

test('answers stay the same size and old bases expire over a long session', async () => {
  const project = await openProject();
  try {
    const input = { task: TASK, level: 'examples' };
    const cursors = [];
    const sizes = new Set();
    let { cursor } = await project.whole(input);
    // Revision numbers of two digits, so that only history could change a size.
    for (let i = 0; i < 80; i++) {
      await project.step(({ tokens }) => {
        tokens.spacing.sm.meta.description = i % 2 ? 'odds' : 'even';
      });
      const response = await project.context({ ...input, since: cursor });
      expect(response.result.summary.delta).toMatchObject({
        state: 'delta',
        effect: 'metadata',
        updated: 4,
      });
      if ((await project.revision()).revisionId >= 10)
        sizes.add(response.limits.responseBytes);
      ({ cursor } = response.result.summary);
      cursors.push(cursor);
    }
    expect((await project.revision()).revisionId).toBeLessThan(100);
    expect(sizes.size).toBe(1);
    const state = async (since) =>
      (await project.context({ ...input, since })).result.summary.delta.state;
    // The history holds 64 contexts.
    expect(await state(cursors.at(-64))).toBe('delta');
    expect(await state(cursors.at(-65))).toBe('fresh');
    expect(await state(cursors[0])).toBe('fresh');
  } finally {
    await project.close();
  }
}, 60_000);
