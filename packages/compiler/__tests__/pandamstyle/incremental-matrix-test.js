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
  MOVES,
  PARTS,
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
    const [none, design] = [
      { kind: 'values', value: 1 },
      { kind: 'relay', to: '$design' },
    ];
    await project.edit(relays(none, 1));
    // Refused (#558), then followed. A page of before stayed not compiled.
    expect((await project.edit(relays(design, 1))).verdict).toBe('refused');
    const { verdict, warm } = await project.edit(relays(design, 3));
    expect(verdict).toBe('accepted');
    expect(warm.sources['src/a.js'].javascript).not.toContain('create(');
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
 * CE-13.1. An edit saved with the deletion of a file that it no longer needs.
 * All is on the disk at once, and the host tells the session in parts. Each
 * answer is that of a cold process on the same files.
 */
describe('a file that is gone before the session hears of it', () => {
  const A = 'src/a.js';
  const B = 'src/b.tsx';
  const X = 'src/x.js';
  const Y = 'lib/y.js';
  const pageOf = ({ modules }, imports = []) => ({
    ...copyOf(modules[A]),
    imports,
  });
  /** `a` imports `x`, and `x` imports `y`. `also` changes it before the start. */
  async function start(seed, mode, also = () => {}) {
    const project = await openIn('plain', { seed, name: `${mode}${seed}` });
    await project.edit((model) => {
      model.modules[Y] = pageOf(model);
      model.modules[X] = pageOf(model, [Y]);
      model.modules[A].imports = [X];
      model.modules[X].styles = [{ opacity: { $token: 'opacities.a' } }];
      also(model);
    });
    return project;
  }
  const drop = (model) => {
    model.modules[A].imports = [];
    delete model.modules[X];
  };
  const accepted = async (project, answer) => {
    expect((await answer).verdict).toBe('accepted');
    expect(project.faults).toEqual([]);
  };
  const refusedAt = async (project, answer, from) => {
    const { verdict, warm } = await answer;
    expect(verdict).toBe('refused');
    expect(warm.diagnostics.map(({ context }) => context.from)).toEqual(from);
    expect(project.faults).toEqual([]);
  };

  describe.each(['watcher', 'verified-explicit'])('%s', (mode) => {
    test('the edit is told, then the removal', async () => {
      const project = await start(41, mode);
      project.unsaid(drop);
      await accepted(project, project.tell({ changed: [A] }, { mode }));
      await accepted(project, project.tell({ removed: [X] }, { mode }));
      await accepted(project, project.step(['style, change'], undefined, mode));
    });

    test('the removal is told, then the edit', async () => {
      const project = await start(42, mode);
      project.unsaid(drop);
      await project.session.validate(
        (
          await project.session.applyChanges({
            baseRevision: (await project.session.current()).revision,
            mode,
            changed: [],
            added: [],
            removed: [X],
            renamed: [],
          })
        ).revision,
      );
      await accepted(project, project.tell({ changed: [A] }, { mode }));
    });

    test('a chain of two files', async () => {
      const project = await start(43, mode, (model) => {
        model.modules['src/y.js'] = pageOf(model);
        model.modules[X].imports = ['src/y.js'];
      });
      project.unsaid((model) => {
        drop(model);
        delete model.modules['src/y.js'];
      });
      await accepted(project, project.tell({ changed: [A] }, { mode }));
      await accepted(
        project,
        project.tell({ removed: ['src/y.js'] }, { mode }),
      );
      await accepted(project, project.tell({ removed: [X] }, { mode }));
    });

    test('the file comes back, and nobody says so', async () => {
      const project = await start(44, mode);
      const old = copyOf(project.model.modules[X]);
      project.unsaid(drop);
      await accepted(project, project.tell({ changed: [A] }, { mode }));
      project.unsaid((model) => {
        model.modules[X] = old;
        model.modules[A].styles.pop();
      });
      await accepted(project, project.tell({ changed: [A] }, { mode }));
      project.unsaid((model) => {
        delete model.modules[X];
      });
      await accepted(project, project.tell({ removed: [X] }, { mode }));
      project.unsaid((model) => {
        model.modules[X] = old;
        model.modules[A].imports = [X];
      });
      await accepted(
        project,
        project.tell({ added: [X], changed: [A] }, { mode }),
      );
    });

    test('a rename, told in two parts', async () => {
      const project = await start(45, mode);
      project.unsaid((model) => {
        model.modules['src/z.js'] = model.modules[X];
        delete model.modules[X];
        model.modules[A].imports = ['src/z.js'];
      });
      await accepted(
        project,
        project.tell({ changed: [A], added: ['src/z.js'] }, { mode }),
      );
      await accepted(project, project.tell({ removed: [X] }, { mode }));
      project.unsaid((model) => {
        model.modules['src/w.js'] = model.modules['src/z.js'];
        delete model.modules['src/z.js'];
        model.modules[A].imports = ['src/w.js'];
      });
      // It is no file of a root until the host says that it is there.
      await project.said({ changed: [A] }, { mode });
      const renamed = [{ from: 'src/z.js', to: 'src/w.js' }];
      await accepted(project, project.tell({ renamed }, { mode }));
    });

    test('a module that only forwards the design system', async () => {
      const relay = 'src/way.js';
      const project = await start(46, mode, (model) => {
        model.modules[relay] = { kind: 'relay', to: 'lib/system.js' };
        model.modules[A].design = relay;
      });
      project.unsaid((model) => {
        model.modules[A].design = 'lib/system.js';
        delete model.modules[relay];
      });
      await accepted(project, project.tell({ changed: [A] }, { mode }));
      await accepted(project, project.tell({ removed: [relay] }, { mode }));
    });

    test('an importer that stays is named, before and after the removal', async () => {
      const project = await start(47, mode, (model) => {
        model.modules[B].imports = [X];
        model.modules['src/deep/c.ts'].imports = [X];
      });
      project.unsaid(drop);
      const from = ['src/deep/c.ts', B].map((file) =>
        expect.stringMatching(new RegExp(`${file}$`)),
      );
      await refusedAt(project, project.tell({ changed: [A] }, { mode }), from);
      await refusedAt(project, project.tell({ removed: [X] }, { mode }), from);
      project.unsaid((model) => {
        model.modules[B].imports = [];
        model.modules['src/deep/c.ts'].imports = [];
      });
      await accepted(
        project,
        project.tell({ changed: [B, 'src/deep/c.ts'] }, { mode }),
      );
    });

    test('another file answers the import of the one that stays', async () => {
      const winner = 'src/x.ts';
      const project = await start(48, mode, (model) => {
        model.modules[winner] = pageOf(model);
        model.modules[A].imports = [winner];
        model.modules[B] = { ...pageOf(model, [X]), bare: true };
      });
      project.unsaid((model) => {
        model.modules[A].imports = [];
        delete model.modules[winner];
      });
      await accepted(project, project.tell({ changed: [A] }, { mode }));
      await accepted(project, project.tell({ removed: [winner] }, { mode }));
    });

    test('a refused revision between the two', async () => {
      const project = await start(49, mode);
      const { styles } = copyOf(project.model.modules[A]);
      project.unsaid((model) => {
        drop(model);
        model.modules[A].styles.push({ color: '#000001' });
      });
      expect((await project.tell({ changed: [A] }, { mode })).verdict).toBe(
        'refused',
      );
      expect((await project.tell({ removed: [X] }, { mode })).verdict).toBe(
        'refused',
      );
      project.unsaid((model) => {
        model.modules[A].styles = styles;
      });
      await accepted(project, project.tell({ changed: [A] }, { mode }));
    });

    test('an edit of the definition at the same time', async () => {
      const project = await start(50, mode);
      const before = copyOf(project.model);
      project.unsaid((model) => {
        drop(model);
        model.definition.tokens.opacities.a.value = '0.35';
      });
      await accepted(project, project.tell({ changed: [A] }, { mode, before }));
      await accepted(project, project.tell({ removed: [X] }, { mode }));
    });

    test('a module of the definition that a page imports too', async () => {
      const project = await openIn('packages', {
        seed: 52,
        name: `${mode}52`,
      });
      const { url } = Object.values(project.model.definition.packages)[0];
      const shared = path.posix.join(path.posix.dirname(url.$url), 'tokens.js');
      await accepted(
        project,
        project.edit((model) => {
          model.modules[A].imports = [shared];
        }),
      );
      const before = copyOf(project.model);
      project.unsaid((model) => {
        model.modules[A].imports = [];
        EDITS['package, remove'](model, {
          ...project.random,
          shuffle: (list) => [...list],
          chance: () => false,
        });
      });
      const changed = Object.keys(project.model.modules);
      await accepted(project, project.tell({ changed }, { mode, before }));
      await accepted(project, project.tell({ removed: [shared] }, { mode }));
    });

    test('an addition that is told after the edit that needs it', async () => {
      const project = await start(53, mode);
      project.unsaid((model) => {
        model.modules['src/0.js'] = pageOf(model);
        model.modules[A].imports = [X, 'src/0.js'];
      });
      await project.session.validate(
        (
          await project.session.applyChanges({
            baseRevision: (await project.session.current()).revision,
            mode,
            changed: [A],
            added: [],
            removed: [],
            renamed: [],
          })
        ).revision,
      );
      await accepted(project, project.tell({ added: ['src/0.js'] }, { mode }));
    });

    test('a file with a fault of syntax', async () => {
      const project = await start(54, mode);
      const text = { kind: 'text', text: 'export const = ;\n' };
      expect(
        (
          await project.edit((model) => {
            model.modules[X] = text;
          })
        ).verdict,
      ).toBe('refused');
      project.unsaid(drop);
      await accepted(project, project.tell({ changed: [A] }, { mode }));
      await accepted(project, project.tell({ removed: [X] }, { mode }));
    });

    const asRoot = process.getuid?.() === 0;
    (asRoot ? test.skip : test)('a file that cannot be read', async () => {
      const project = await start(56, mode);
      const file = path.join(project.rootDir, X);
      fs.chmodSync(file, 0o000);
      const told = await project.said({ changed: [X] }, { mode });
      expect(told.ok).toBe(false);
      expect(told.diagnostics.map(({ context }) => context)).toEqual([
        expect.objectContaining({
          from: expect.stringMatching(/src\/x\.js$/),
          request: '<unparseable>',
        }),
      ]);
      fs.chmodSync(file, 0o644);
      await accepted(project, project.tell({ changed: [X] }, { mode }));
    });

    test('a file that is there and is no module any more', async () => {
      const project = await start(55, mode);
      const file = path.join(project.rootDir, X);
      const outside = path.join(work, `${mode}-outside.js`);
      fs.renameSync(file, outside);
      fs.symlinkSync(outside, file);
      project.unsaid((model) => {
        model.modules[A].styles.pop();
      });
      const told = await project.said({ changed: [A] }, { mode });
      expect(told.ok).toBe(false);
      expect(told.diagnostics.map(({ context }) => context.from)).toEqual([
        expect.stringMatching(/src\/a\.js$/),
      ]);
      fs.rmSync(file);
      fs.renameSync(outside, file);
      await accepted(project, project.tell({ changed: [X] }, { mode }));
    });

    test('a file that is a root itself', async () => {
      const project = await start(51, mode, (model) => {
        model.config.roots = ['src/a.js', 'src/b.tsx'];
        model.modules['lib/z.js'] = pageOf(model);
        model.modules[B].imports = ['lib/z.js'];
      });
      const old = copyOf(project.model.modules[B]);
      project.unsaid((model) => {
        delete model.modules[B];
      });
      expect((await project.tell({ removed: [B] }, { mode })).verdict).toBe(
        'refused',
      );
      project.unsaid((model) => {
        model.modules[B] = old;
      });
      await accepted(project, project.tell({ added: [B] }, { mode }));
    });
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

  test.each([
    ['random steps', {}],
    ['random files, told in two parts', { edits: MOVES, ways: PARTS }],
  ])(`%s, seeds ${SEEDS.join()}`, async (_, choice) => {
    const projects = [];
    await Promise.all(
      SEEDS.map(async (seed) => {
        const project = await openIn(SYSTEMS[seed % SYSTEMS.length], {
          seed,
          name: `p${seed}${choice.ways === PARTS ? 'f' : ''}`,
        });
        projects.push(project);
        await project.check('first');
        await randomSteps(project, STEPS, choice);
      }),
    );
    await run(projects);
  });
});
