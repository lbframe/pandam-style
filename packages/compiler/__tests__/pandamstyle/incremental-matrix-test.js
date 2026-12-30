/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.2: after each edit a warm session shows what a cold process shows. The
 * rules are in `docs/architecture/incremental-identity.md`, and the edits in
 * `incremental-matrix.js`.
 */

'use strict';

jest.autoMockOff();

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { copyOf, openProject } = require('./incremental-matrix');

jest.setTimeout(120000);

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

describe('faults that this matrix found', () => {
  const page = (styles) => (model) => {
    model.modules['src/a.js'].styles = styles;
  };

  test('two texts with one short digest are two rules', async () => {
    const project = await openIn('plain', { seed: 11 });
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
