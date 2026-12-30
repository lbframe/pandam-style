/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.2: after each edit a warm session shows what a cold process shows. The
 * rules are in `docs/architecture/incremental-identity.md`, and the edits in
 * `incremental-matrix.js`. A wide run takes other seeds:
 *
 *   PMS_INCREMENTAL_SEEDS=1,2,3 PMS_INCREMENTAL_STEPS=200
 *
 * and PMS_INCREMENTAL_OUT names a file for the counts of each edit.
 */

'use strict';

jest.autoMockOff();

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { differences, published } = require('./incremental-observe.cjs');
const {
  EDITS,
  WAYS,
  copyOf,
  openProject,
  randomSteps,
} = require('./incremental-matrix');

const SEEDS = (process.env.PMS_INCREMENTAL_SEEDS ?? '1').split(',').map(Number);
const STEPS = Number(process.env.PMS_INCREMENTAL_STEPS ?? 4);
const WIDE = process.env.PMS_INCREMENTAL_SEEDS != null;
const SYSTEMS = [
  'resources',
  'patterns',
  'packages',
  'approved',
  'private',
  'narrowed',
  'opt-in',
  'platform',
  'plain',
];

jest.setTimeout(WIDE ? 3600000 : 120000);

let work;
const open = [];
const openIn = async (system, options) => {
  const project = await openProject(system, { work, ...options });
  open.push(project);
  return project;
};
beforeAll(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-matrix-'));
});
afterEach(async () => {
  for (const project of open.splice(0)) await project.close();
});
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

const json = (value) => JSON.parse(JSON.stringify(value));

describe('faults that this matrix found', () => {
  const page = (styles) => (model) => {
    model.modules['src/a.js'].styles = styles;
  };

  test('two texts with one short digest are two rules', async () => {
    const project = await openIn('plain', { seed: 11 });
    await project.edit(page([{ fontFamily: { $token: 'fontFamilies.a' } }]));
    const font = (value) => (model) => {
      model.definition.tokens.fontFamilies.a.value = value;
    };
    await project.edit(font('Ab'));
    const { verdict, warm } = await project.edit(font('BA'));
    expect(verdict).toBe('accepted');
    expect(warm.published['styles.css']).toContain('BA');
    expect(project.faults).toEqual([]);
  });

  test('the compiler and the session follow relays to one depth', async () => {
    const project = await openIn('plain', { seed: 17 });
    const relays = (last, maxRelayDepth) => (model) => {
      Object.assign(model.modules['src/a.js'], { design: 'lib/r0.js' });
      Object.assign(model.modules, {
        'lib/r0.js': { kind: 'relay', to: 'lib/r1.js' },
        'lib/r1.js': { kind: 'relay', to: 'lib/r2.js' },
        'lib/r2.js': last,
      });
      model.config.engineOptions = { maxRelayDepth };
    };
    const code = ({ warm }) => warm.sources['src/a.js'].javascript;
    const [none, design] = [
      { kind: 'values', value: 1 },
      { kind: 'relay', to: '$design' },
    ];
    await project.edit(relays(none, 1));
    expect(code(await project.edit(relays(design, 1)))).toContain('create(');
    expect(code(await project.edit(relays(design, 3)))).not.toContain(
      'create(',
    );
    expect(project.faults).toEqual([]);
  });

  test('the configuration alone repairs the name of the design module', async () => {
    const project = await openIn('plain', { seed: 15 });
    const name = (file) => (model) => {
      model.config.designSystemFile = file;
      // A page that asks for one name, whatever the configuration says.
      model.modules['src/a.js'].design = 'out/design.js';
    };
    expect((await project.edit(name('theme.js'))).verdict).toBe('refused');
    const { verdict } = await project.edit(name('design.js'), 'watcher');
    expect(verdict).toBe('accepted');
    expect(project.faults).toEqual([]);
  });

  test('the order of the rules is not the one of the locale', async () => {
    const project = await openIn('plain', { seed: 12 });
    await project.edit(
      page([
        { zIndex: { $token: 'zIndices.a' } },
        { transitionDuration: { $token: 'durations.a' } },
        { opacity: { $token: 'opacities.a' } },
      ]),
    );
    const cold = [];
    for (const locale of ['C', 'et_EE.UTF-8'])
      cold.push((await project.cold({ locale })).published['styles.css']);
    expect(cold[1]).toBe(cold[0]);
  });

  test('the record of a file has the import that brings it now', async () => {
    const project = await openIn('plain', { seed: 13 });
    const by = (kind) => (model) => {
      model.modules['lib/way.js'] =
        kind === 'relay'
          ? { kind, to: 'lib/more.js' }
          : { ...copyOf(model.modules['src/a.js']), imports: ['lib/more.js'] };
      model.modules['src/a.js'].imports = ['lib/way.js'];
      model.modules['lib/more.js'] ??= {
        ...copyOf(model.modules['src/b.tsx']),
        imports: [],
      };
      model.config.auditPolicy = 'inline';
    };
    await project.edit(by('page'));
    expect((await project.edit(by('relay'))).verdict).toBe('accepted');
    expect(project.faults).toEqual([]);
  });

  test('modules of a cycle that come back have their digests', async () => {
    const project = await openIn('plain', { seed: 18 });
    const way = { kind: 'relay', to: 'lib/x.js' };
    await project.edit((model) => {
      const { modules } = model;
      const page = (to) => ({ ...copyOf(modules['src/a.js']), imports: [to] });
      modules['lib/x.js'] = page('lib/y.js');
      modules['lib/y.js'] = page('lib/x.js');
      modules['lib/way.js'] = way;
      modules['src/a.js'].imports = ['lib/way.js'];
    });
    const { verdict } = await project.edit((model) => {
      delete model.modules['lib/way.js'];
    }, 'verified-explicit');
    expect(verdict).toBe('refused');
    const { warm } = await project.edit((model) => {
      model.modules['lib/way.js'] = way;
    }, 'verified-explicit');
    expect(warm.sources['lib/x.js'].sourceDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(project.faults).toEqual([]);
  });

  test('a refusal says nothing of an earlier revision', async () => {
    const project = await openIn('plain', { seed: 14 });
    await project.check('first');
    const { verdict } = await project.step(['import, of a missing file']);
    expect(verdict).toBe('refused');
    expect(project.faults).toEqual([]);
  });

  test('a refusal does not say where the project is', async () => {
    const project = await openIn('plain', { seed: 16 });
    const { warm } = await project.edit((model) => {
      model.config.roots = ['src/gone.js'];
    });
    const [{ message, context }] = warm.diagnostics;
    expect(message).toBe('Declared root does not exist: src/gone.js');
    expect(context).toEqual({ root: 'src/gone.js' });
    expect(project.faults).toEqual([]);
  });
});

/**
 * Makes the writes of this process below `root` fail: those from the call
 * `from` on, or that one alone. A full disk takes a part of a file.
 */
const WRITES = {
  copyFileSync: 1,
  linkSync: 1,
  mkdirSync: 0,
  renameSync: 1,
  rmSync: 0,
  rmdirSync: 0,
  writeFileSync: 0,
};
function breakWrites(root, { from, crash, code }) {
  const real = {};
  const calls = [];
  for (const [name, target] of Object.entries(WRITES)) {
    real[name] = fs[name];
    fs[name] = (...args) => {
      if (!String(args[target]).startsWith(root)) return real[name](...args);
      const own = calls.push(name) - 1;
      if (own < from || (own > from && !crash)) return real[name](...args);
      if (name === 'writeFileSync')
        real[name](args[0], Buffer.from(args[1]).subarray(0, 5));
      throw Object.assign(new Error(`${code}: ${name}`), { code });
    };
  }
  return () => {
    Object.assign(fs, real);
    return calls.length > from;
  };
}

describe('a publication that fails', () => {
  test.each([
    ['one write fails', { crash: false, code: 'EACCES' }],
    ['the process ends', { crash: true, code: 'ENOSPC' }],
  ])('%s, at each write: the next one is whole', async (_name, how) => {
    const project = await openIn('resources', { seed: 21 });
    const old = copyOf(project.model);
    const next = copyOf(old);
    next.definition.tokens.colors.a.value = '#abcdef';
    next.files['images/one.png'] += 'x';
    delete next.modules['src/deep/c.ts'];
    next.modules['src/new.js'] = copyOf(old.modules['src/b.tsx']);
    next.modules['src/a.js'].styles.pop();
    const cold = await project.cold({ model: next });
    const names = () => fs.readdirSync(project.rootDir).sort();
    const shown = await project.look();
    expect(shown.ok).toBe(true);
    const clean = names();
    let failures = 0;
    for (let from = 0; ; from++) {
      await project.bring(next);
      const mend = breakWrites(project.rootDir, { from, ...how });
      let error = null;
      let reached;
      try {
        await project.show().catch((thrown) => {
          error = thrown;
        });
      } finally {
        reached = mend();
      }
      if (!reached) break;
      if (error !== null) failures += 1;
      // A reader has the old files or the new ones, and never some of each.
      const disk = published(project.rootDir);
      if (!how.crash)
        expect(
          [shown.published, cold.published].map(
            (whole) => differences(disk, whole).length,
          ),
        ).toContain(0);
      if (how.crash) await project.reopen();
      expect(differences(json(await project.show()), cold)).toEqual([]);
      const { added, removed } = {
        added: names().filter((name) => !clean.includes(name)),
        removed: clean.filter((name) => !names().includes(name)),
      };
      expect({ from, added, removed }).toEqual({
        from,
        added: [],
        removed: [],
      });
      await project.look(old);
    }
    expect(failures).toBeGreaterThan(15);
  });

  test('a second process on one output is refused, then builds the same', async () => {
    const project = await openIn('plain', { seed: 22 });
    const { cold } = await project.check('first');
    const before = published(project.rootDir);
    const second = await project.cold({ there: true });
    expect(second.ok).toBe(false);
    expect(second.thrown).toMatch(/PMS_/);
    expect(published(project.rootDir)).toEqual(before);
    await project.session.close();
    expect(differences(await project.cold({ there: true }), cold)).toEqual([]);
    await project.reopen();
  });
});

describe('edits', () => {
  const run = async (projects) => {
    const totals = {};
    for (const { counts } of projects)
      for (const [label, { accepted, refused }] of Object.entries(counts)) {
        totals[label] ??= { accepted: 0, refused: 0 };
        totals[label].accepted += accepted;
        totals[label].refused += refused;
      }
    const faults = projects.flatMap((project) => project.faults);
    if (process.env.PMS_INCREMENTAL_OUT)
      fs.writeFileSync(
        process.env.PMS_INCREMENTAL_OUT,
        JSON.stringify({ totals, faults }, null, 1),
      );
    expect(faults).toEqual([]);
    return totals;
  };

  // The projects have the same names of files, tokens and systems, in one process.
  (WIDE ? test.skip : test)('each edit and each way, once', async () => {
    const names = Object.keys(EDITS);
    const ways = [...new Set(WAYS)].filter((way) => way !== 'two edits');
    const projects = [];
    await Promise.all(
      ['resources', 'patterns', 'approved'].map(async (system, part, all) => {
        const project = await openIn(system, { seed: 31 + part });
        projects.push(project);
        await project.check('first');
        for (let i = part; i < names.length; i += all.length) {
          // An edit that finds no place finds one after a change.
          for (let tries = 0; tries < 9; tries++) {
            if ((await project.step([names[i]])) !== null) break;
            await project.step(
              tries % 2 === 0
                ? ['package, add']
                : ['member, change', 'import, add'],
            );
            await project.back();
          }
          // A refused project hides the next edits.
          await project.back();
        }
        for (let i = part; i < ways.length; i += all.length)
          await project.step(['style, change', 'member, change'], ways[i]);
      }),
    );
    const totals = await run(projects);
    const done = (label) => Object.hasOwn(totals, label);
    expect(names.filter((name) => !done(name))).toEqual([]);
    expect(ways.filter((way) => !done(`way: ${way}`))).toEqual([]);
  });

  test(`random steps, seeds ${SEEDS.join()}`, async () => {
    const projects = [];
    await Promise.all(
      SEEDS.map(async (seed) => {
        const project = await openIn(SYSTEMS[seed % SYSTEMS.length], { seed });
        projects.push(project);
        await project.check('first');
        await randomSteps(project, STEPS);
      }),
    );
    await run(projects);
  });
});
