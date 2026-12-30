/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.2 (#66): an edit, a refused edit and the removal of each typography
 * resource against a cold build, and the same refusal from every operation of
 * an agent.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  compiler,
  definitionWith,
  emptyMutation,
  openAgentProject,
  request,
  sha256,
} = require('./agent-helpers');
const { evaluateDefinitionText } = require('./pms-helpers');
const { openProject } = require('./session-helpers');
const { version } = require('../../package.json');
const { hasLoaderHooks } = require('../../src/project/candidate/loader-proof');

const ref = (name) => ['$resource', name];
const page = 'src/typography.js';
const pageOf = (style) =>
  `import { create } from '../generated/design.pandamstyle';\nexport const s = create({ root: { ${style} } });\n`;
const USES = {
  tags: "fontFeatureSettings: ['$resource', 'tags']",
  axis: "fontVariationSettings: ['$resource', 'axis']",
  marks: "quotes: ['$resource', 'marks']",
  section: "counterReset: ['$resource', 'section']",
  both: "counterIncrement: ['$resource', 'both']",
  number: "content: { before: ['$resource', 'number'] }",
};
const HIDDEN = 'hiddenTypographySentinel';

const input = (base, change = () => {}) => {
  base.conditions = { ...base.conditions, before: '::before' };
  base.resources = {
    ...base.resources,
    [HIDDEN]: {
      kind: 'content',
      visibility: 'private',
      value: ['hiddenTextSentinel'],
    },
    tags: { kind: 'fontFeatures', value: [['ss01', 1]] },
    axis: { kind: 'fontVariations', value: [['GRAD', 50]] },
    marks: { kind: 'quotes', value: [['a', 'b']] },
    section: { kind: 'counter', value: {} },
    figure: { kind: 'counter', value: { start: 3 } },
    both: { kind: 'counterGroup', value: [ref('section'), ref('figure')] },
    number: {
      kind: 'content',
      value: [{ counter: ref('section') }, '. '],
    },
  };
  base.propertyDomains = {
    ...base.propertyDomains,
    fontVariantNumeric: { values: ['tabular-nums slashed-zero'] },
    quotes: { values: ['none'] },
  };
  change(base);
  return base;
};

/** Every generated file but those that name a revision. */
const filesOf = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .filter((name) => /\.(?:css|js|ts)$|^manifest\.json$/.test(name))
    .sort()
    .map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]);

test('an edit or a removal is a cold build, and a refused edit changes nothing', async () => {
  const project = await openAgentProject('valid', {
    definition: definitionWith(openProject('valid'), input),
  });
  const css = () =>
    fs.readFileSync(path.join(project.fixture.outDir, 'styles.css'), 'utf8');
  const publish = async (change, style) => {
    if (style != null)
      fs.writeFileSync(project.fixture.src(page), pageOf(style));
    await project.session.applyChanges({
      ...emptyMutation(await project.revision()),
      definition: input(project.definition(), change),
    });
    const revision = await project.revision();
    const verdict = await project.session.validate(revision);
    if (verdict.ok) await project.session.compile(revision);
    return verdict;
  };
  const accept = async (change, style) => {
    expect((await publish(change, style)).diagnostics).toEqual([]);
    const clean = openProject('valid');
    fs.copyFileSync(project.fixture.src(page), clean.src(page));
    const session = clean.openPublicSession({
      definition: definitionWith(clean, (base) => input(base, change)),
    });
    try {
      const { revision } = await session.initialize();
      expect((await session.validate(revision)).ok).toBe(true);
      await session.compile(revision);
      const files = filesOf(clean.outDir);
      expect(files.length).toBeGreaterThan(3);
      expect(filesOf(project.fixture.outDir)).toEqual(files);
    } finally {
      await session.close();
    }
    return css();
  };
  const refuse = async (change, code, style) => {
    const kept = filesOf(project.fixture.outDir);
    const { ok, diagnostics } = await publish(change, style);
    expect(ok).toBe(false);
    expect([...new Set(diagnostics.map((own) => own.code))]).toEqual([code]);
    expect(filesOf(project.fixture.outDir)).toEqual(kept);
  };
  const all = Object.values(USES).join(', ');
  try {
    const first = await accept(() => {}, all);
    expect(first).toContain('"ss01" 1');
    // [what is edited, what the sheet then has, a value that is refused]
    const edits = {
      tags: [{ value: [['ss01', 2]] }, '"ss01" 2', [['s', 1]]],
      axis: [{ value: [['GRAD', 88]] }, '"GRAD" 88', [['GRAD', '88']]],
      marks: [{ value: [['c', 'd']] }, '"c" "d"', [['c']]],
      section: [{ value: { start: 7 } }, ' 7}', { start: 0.5 }],
      both: [{ value: [ref('section')] }, ' 1}', ['x']],
      number: [
        { value: [{ counter: ref('section') }, ') '] },
        '"\\29  "',
        ['\u0000'],
      ],
    };
    for (const [name, [edit, text, wrong]] of Object.entries(edits)) {
      const edited = await accept((base) => {
        Object.assign(base.resources[name], edit);
      });
      expect(edited).not.toBe(first);
      expect(edited).toContain(text);
      await refuse((base) => {
        base.resources[name].value = wrong;
      }, 'PMS_INVALID_RESOURCE');
      expect(await accept(() => {})).toBe(first);
    }

    // A counter before the others changes their names, in every place at once.
    const moved = await accept((base) => {
      const { section, ...others } = base.resources;
      base.resources = {
        added: { kind: 'counter', value: {} },
        ...others,
        section,
      };
    });
    const names = (own) => [...new Set(own.match(/pms-cn-\w+/g))].sort();
    expect(names(moved)).toHaveLength(2);
    expect(names(moved)).not.toEqual(names(first));

    // The removal: refused while something names it, then a cold build.
    for (const name of Object.keys(USES)) {
      const remove = (base) => {
        delete base.resources[name];
        if (name === 'section') {
          delete base.resources.both;
          delete base.resources.number;
        }
      };
      await accept(() => {}, USES[name]);
      await refuse(remove, 'PMS_MISSING_RESOURCE');
      const without = await accept(remove, "display: 'flex'");
      expect(without).not.toMatch(/pms-cn-|ss01|GRAD|quotes/);
    }
  } finally {
    await project.close();
  }
}, 120000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
// [style, code, what the message says, a value that is accepted instead]
const WRONG = [
  [
    'content: { before: \'"x"\' }',
    'PMS_UNSUPPORTED_PROPERTY',
    'content',
    USES.number,
  ],
  [
    "counterReset: 'section'",
    'PMS_UNSUPPORTED_PROPERTY',
    'counterReset',
    USES.section,
  ],
  ['quotes: \'"a" "b"\'', 'PMS_FORBIDDEN_VALUE', 'quotes', "quotes: 'none'"],
  [
    "fontVariantNumeric: 'slashed-zero tabular-nums'",
    'PMS_FORBIDDEN_VALUE',
    'fontVariantNumeric',
    "fontVariantNumeric: 'tabular-nums slashed-zero'",
  ],
  [
    "counterIncrement: ['$resource', 'undeclared']",
    'PMS_MISSING_RESOURCE',
    'undeclared',
    USES.both,
  ],
  [
    "writingMode: 'vertical-rl'",
    'PMS_UNSUPPORTED_PROPERTY',
    'writingMode',
    USES.tags,
  ],
];

qualifiedTest(
  'each operation refuses the same values, and none names what is private',
  async () => {
    const legacy = 'src/legacy.js';
    const project = await openAgentProject('valid', {
      definition: definitionWith(openProject('valid'), input),
      prepare: (fixture) =>
        fs.writeFileSync(fixture.src(legacy), 'export const old = 1;\n'),
    });
    try {
      const capability = project.binding.mintCapability({
        grants: ['consult', 'simulate', 'mutate-sources', 'run-checks'],
      });
      const call = (operation, own) =>
        project.dispatch(operation, own, {}, { capability });
      const rev = await project.revision();
      expect((await project.session.validate(rev)).ok).toBe(true);

      const consulted = [
        await call('context', {
          rev,
          task: { objective: { text: 'number the sections with a counter' } },
          budget: { bytes: 100000 },
        }),
        await call('query', { rev, text: 'counter' }),
        await call('query', { rev, text: 'content' }),
        await call('query', { rev, text: 'hidden' }),
        await call('query', { rev, text: 'spacing' }),
      ];
      for (const response of consulted) {
        expect(response.outcome).toBe('success');
        expect(JSON.stringify(response)).not.toMatch(/hidden\w*Sentinel/);
      }
      // The answers do hold public names.
      expect(JSON.stringify(consulted)).toContain('"spacing.md"');

      const before = fs.readFileSync(project.fixture.src(legacy), 'utf8');
      const change = (text) => ({
        path: legacy,
        expectedSha256: sha256(before),
        edits: [{ start: 0, end: before.length, text }],
      });
      const candidate = async (text) => {
        const { result } = await call('candidate.create', {
          rev,
          changes: [{ kind: 'edit', ...change(text) }],
        });
        const { candidateId, changeHash } = result.receipt;
        const checked = await call('candidate.check', {
          candidateId,
          changeHash,
        });
        const read = await call('candidate.read', {
          candidateId,
          part: 'diagnostics',
        });
        await call('candidate.discard', { candidateId });
        return [checked, JSON.stringify(read)];
      };
      const migration = (text) =>
        call('migration.plan', {
          rev,
          fromVersion: 'none',
          toVersion: version,
          scope: [legacy],
          changes: [change(text)],
          gaps: [],
        });
      for (const [wrong, code, message] of WRONG) {
        const [checked, read] = await candidate(pageOf(wrong));
        expect([wrong, checked.result?.verdict?.ok ?? false]).toEqual([
          wrong,
          false,
        ]);
        expect(read).toContain(code);
        expect(read).toContain(message);
        const plan = await migration(pageOf(wrong));
        expect(plan.outcome).not.toBe('success');
        expect(JSON.stringify(plan)).toContain(code);
      }
      const right = pageOf(WRONG.map(([, , , style]) => style).join(', '));
      const [, accepted] = await candidate(right);
      expect(accepted).not.toContain('PMS_');
      expect((await migration(right)).result).toMatchObject({
        verdict: { ok: true, complete: true },
        diagnostics: { total: 0 },
      });

      // The page itself, and what a repair proposes for it.
      for (const [wrong, code, message] of WRONG) {
        fs.writeFileSync(project.fixture.src(legacy), pageOf(wrong));
        await project.session.applyChanges({
          ...emptyMutation(await project.revision()),
          changed: [legacy],
        });
        const revision = await project.revision();
        const { diagnostics } = await project.session.validate(revision);
        expect(diagnostics.map((own) => own.code)).toEqual([code]);
        expect(JSON.stringify(diagnostics)).toContain(message);
        const repair = JSON.stringify(
          await call('repair.propose', { rev: revision, diagnostics: [0] }),
        );
        expect(repair).toContain(code);
        expect(repair).not.toMatch(/hidden\w*Sentinel/);
      }
    } finally {
      await project.close();
    }
  },
  90000,
);

qualifiedTest(
  'an extension of the definition is refused as the definition is',
  async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'pms-typography-extend-')),
    );
    const name = 'design.config.mjs';
    const file = path.join(root, name);
    const text = `export default {
  systemId: 'typography-extension',
  tokens: { durations: { quick: { value: '150ms', visibility: 'public' } } },
  resources: {
    section: { kind: 'counter', value: {} },
  },
};
`;
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    fs.writeFileSync(file, text);
    fs.writeFileSync(path.join(root, 'src/page.js'), 'export const a = 1;\n');
    const session = compiler.createPublicProjectSession({
      projectId: 'typography-extension',
      rootDir: root,
      definition: evaluateDefinitionText(file),
      roots: ['src'],
      outDir: '.pandamstyle',
      designSystemFile: 'design.pandamstyle.js',
    });
    try {
      const { revision: rev } = await session.initialize();
      expect((await session.validate(rev)).ok).toBe(true);
      await session.compile(rev);
      const binding = await compiler.createAgentBinding({
        session,
        definitionFile: file,
        applySources: async () => {
          throw new Error('This test applies nothing.');
        },
      });
      const capability = binding.mintCapability({
        grants: [
          'consult',
          'extend-design-system',
          'simulate',
          'mutate-sources',
        ],
      });
      const call = (operation, own) =>
        binding.dispatch(request(operation, own), { capability });
      const body = {
        intent: 'Number the sections.',
        missingConcept: 'A generated number.',
        affectedUsages: ['src/page.js'],
        alternatives: ['The markup has no number today.'],
        gapType: 'missing-vocabulary',
        proposal: {
          target: { token: 'durations.slow' },
          summary: 'Add a slow duration.',
        },
        expectedVerification: ['Compile the definition.'],
      };
      const check = async (after) => {
        const { requestDigest } = (
          await call('extend.request', { rev, request: body })
        ).result;
        await call('extend.propose', {
          rev,
          request: body,
          requestDigest,
          unresolvedReason: null,
        });
        const { sha256: proposalDigest } = compiler.recordInfo([
          'pandamstyle-extension-proposal-v1',
          requestDigest,
        ]);
        return call('extend.check', {
          rev,
          request: body,
          requestDigest,
          proposalDigest,
          edit: {
            path: name,
            expectedSha256: sha256(text),
            edits: [{ start: 0, end: text.length, text: after }],
          },
        });
      };
      const added = (entry) =>
        text
          .replace('resources: {', `resources: {\n    ${entry}`)
          .replace(
            'durations: {',
            "durations: { slow: { value: '1s', visibility: 'public' },",
          );
      const section = "['$resource', 'section']";
      const right = await check(
        added(
          `number: { kind: 'content', value: [{ counter: ${section} }, '. '] },`,
        ),
      );
      expect(right.outcome).toBe('success');
      for (const entry of [
        "number: { kind: 'content', value: [{ counter: 'section' }] },",
        "number: { kind: 'content', value: ['a\\u0000'] },",
        "tags: { kind: 'fontFeatures', value: [['ss01', '1']] },",
        "other: { kind: 'counter', value: { start: 0.5 } },",
        "marks: { kind: 'quotes', value: [['</style>', '']] },",
      ]) {
        const wrong = await check(added(entry));
        expect(wrong.outcome).toBe('constraint-violation');
        expect(wrong.result.diagnostics).toMatchObject({
          total: 1,
          entries: [
            { code: 'PMS_INVALID_RESOURCE', rule: 'definition.resources' },
          ],
        });
      }
      expect(fs.readFileSync(file, 'utf8')).toBe(text);
    } finally {
      await session.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
  90000,
);
