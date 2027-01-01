/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #564: a project whose definition imports modules of each kind, and the edits
 * of them that each host follows. A host gives `open(project)`, which answers
 * `{ served, kept, close }`. `served()` is what a page gets now: the text of its
 * compiled module and of its stylesheet, or `{ refusal }`, the text of what the
 * host shows instead. `kept()` is what it still serves then.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const modules = fileURLToPath(
  new URL('../../../../node_modules', import.meta.url),
);

// A watcher can drop a save that follows another one at once.
const PAUSE = 80;

const px = (name, value) => `export const ${name} = ${value};\n`;
// It writes a line for each evaluation.
const system = (from = './scale.js') => `import fs from 'node:fs';
import { ink } from '../src/shared.js';
import brand from '../../libs/brand/index.js';
import { active } from './selector.js';
import { gap } from '${from}';
fs.appendFileSync(new URL('../evaluations', import.meta.url), '.');
export default {
  systemId: 'modules@1',
  packages: { brand },
  conditions: { active },
  tokens: { spacing: { gap: { value: gap } }, colors: { ink: { value: ink } } },
};
`;
const palette = (soft, pressed) =>
  `export const soft = '${soft}';\nexport const pressed = '${pressed}';\n`;
const FILES = {
  'design/system.js': system(),
  'design/scale.js': `import { createRequire } from 'node:module';
import { unit } from './deep/unit.js';
import sizes from './sizes.json' with { type: 'json' };
import { step } from '../../shared/step.js';
export const gap = sizes.gap * step + createRequire(import.meta.url)('./old.cjs') + unit;
`,
  // The classes of a page hold it.
  'design/selector.js': "export const active = ':hover';\n",
  'design/deep/unit.js': "export const unit = 'px';\n",
  'design/sizes.json': '{"gap":10}',
  'design/old.cjs': 'module.exports = 0;\n',
  // A page has this one too.
  'src/shared.js': "export const ink = '#112233';\n",
  '../shared/step.js': px('step', 1),
  '../libs/brand/package.json':
    '{"name":"@acme/brand","version":"1.0.0","type":"module","exports":"./index.js"}',
  '../libs/brand/index.js': `import { pressed, soft } from './palette.js';
export default { format: 1, url: import.meta.url, conditions: { pressed }, tokens: { colors: { soft: { value: soft } } } };
`,
  '../libs/brand/palette.js': palette('#445566', ':active'),
};

const page = (
  design,
  property = 'padding',
) => `import { create, props, token } from '../.pandamstyle/${design}';
import { ink } from './shared.js';
const s = create({ a: { ${property}: token('spacing.gap'), color: token('colors.ink'), _active: { color: token('colors.brand.soft') }, _pressed: { padding: token('spacing.gap') } } });
export const box = props(s.a);
globalThis.box = [box, ink];
`;

export function definitionProject(
  t,
  { design = 'design.js', source = 'src/page.js' } = {},
) {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-modules-')),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'one/app');
  const file = (name) => path.join(root, name);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
  };
  const manifest = '{"type":"module"}';
  write('package.json', manifest);
  write('../package.json', manifest);
  for (const place of ['node_modules', '../node_modules'])
    fs.symlinkSync(modules, file(place), 'dir');
  for (const [name, text] of Object.entries(FILES)) write(name, text);
  write(source, page(design));
  return {
    root,
    source,
    file,
    write,
    remove: (name) => fs.rmSync(file(name), { recursive: true }),
    page: (property) => page(design, property),
    evaluations: () => fs.readFileSync(file('evaluations'), 'utf8').length,
  };
}

/** Waits for a state of the host, with the reason in the message. */
async function until(seen, holds, what) {
  let last;
  for (const end = Date.now() + 12000; Date.now() < end; await delay(20))
    if (holds((last = await seen()))) return last;
  return assert.fail(
    `${what}: ${JSON.stringify(last)?.slice(0, 2000) ?? 'nothing'}`,
  );
}

/** A server that starts now, on a copy, gives the page the same bytes. */
async function sameAsNew(project, host, open, what) {
  const directory = path.dirname(project.root);
  const copy = path.join(directory, '../new');
  fs.cpSync(directory, copy, {
    recursive: true,
    filter: (name) =>
      !/\/(?:\.pandamstyle[^/]*|dist|generated|\.next)$/.test(name),
  });
  const root = path.join(copy, 'app');
  const other = {
    ...project,
    root,
    file: (name) => path.join(root, name),
  };
  // The evaluations of this one are not the ones of the host.
  let started;
  try {
    started = await open(other);
    const wanted = JSON.stringify(
      await until(
        started.served,
        ({ css, refusal }) => css ?? refusal,
        `a new server after ${what}`,
      ),
    ).replaceAll('/new/', '/one/');
    const isWanted = (text) => text === wanted;
    const text = async () => JSON.stringify(await host.served());
    // What differs, and not the whole module.
    await until(text, isWanted, what).catch(async () => {
      const seen = await text();
      let at = 0;
      while (seen[at] === wanted[at]) at += 1;
      const part = (whole) => whole.slice(Math.max(0, at - 80), at + 80);
      assert.equal(part(seen), part(wanted), `a new server after ${what}`);
    });
  } finally {
    await started?.close();
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

/** Every kind of edit, one at a time, each evaluated once. */
export async function followsEachModule(t, open, options) {
  const project = definitionProject(t, options);
  // A package that was saved during the load is loaded again.
  await delay(PAUSE);
  const host = await open(project);
  try {
    await editsOfEachKind(project, host, open);
  } finally {
    // The last edit is refused: the host closes all the same (#428).
    const end = new AbortController();
    const late = delay(10_000, 'late', { signal: end.signal }).catch(() => {});
    const first = await Promise.race([host.close(), late]);
    end.abort();
    assert.notEqual(first, 'late', 'the host does not close');
  }
}

async function editsOfEachKind(project, host, open) {
  const { write, remove, evaluations } = project;
  const shows = (text, what) =>
    until(host.served, ({ css }) => css?.includes(text), what);
  const refuses = async (pattern, what) => {
    const { refusal } = await until(
      host.served,
      ({ refusal }) => refusal !== undefined && pattern.test(refusal),
      what,
    );
    return refusal;
  };
  await shows(':10px', 'the start');
  assert.equal(evaluations(), 1, 'evaluations at the start');
  let count = 1;
  const edit = async (what, change, text) => {
    await delay(PAUSE);
    change();
    await shows(text, what);
    count += 1;
    assert.equal(evaluations(), count, `evaluations after ${what}`);
  };
  await edit(
    'a module that the definition imports',
    () =>
      write(
        'design/scale.js',
        FILES['design/scale.js'].replace('sizes.gap', '(sizes.gap + 1)'),
      ),
    ':11px',
  );
  await edit(
    'a data file',
    () => write('design/sizes.json', '{"gap":20}'),
    ':21px',
  );
  await edit(
    'a module of `require`',
    () => write('design/old.cjs', 'module.exports = 2;\n'),
    ':23px',
  );
  await edit(
    'a module outside of the root',
    () => write('../shared/step.js', px('step', 2)),
    ':44px',
  );
  await edit(
    'a module of a page too',
    () => write('src/shared.js', "export const ink = '#223344';\n"),
    '#223344',
  );
  await until(
    host.served,
    // A host that makes no bundle gives the import as it is.
    ({ module }) => /#223344|'\.\/shared\.js'/.test(module),
    'the page of the shared module',
  );
  await edit(
    'a module of a package of the design system',
    () => write('../libs/brand/palette.js', palette('#556677', ':active')),
    '#556677',
  );
  // The classes of the page change too.
  await edit(
    'a selector',
    () => write('design/selector.js', "export const active = ':focus';\n"),
    ':focus',
  );
  await sameAsNew(project, host, open, 'a selector');
  await edit(
    'a selector of a package',
    () => write('../libs/brand/palette.js', palette('#556677', ':target')),
    ':target',
  );
  await sameAsNew(project, host, open, 'a selector of a package');

  // Each refusal keeps the last version, names its file and has a correction.
  // The correction of one is no edit of another file.
  const accepted = await host.kept();
  const refuse = async (what, change, pattern, correct, text) => {
    await delay(PAUSE);
    change();
    await refuses(pattern, what);
    assert.equal(await host.kept(), accepted, `the output after ${what}`);
    await delay(PAUSE);
    correct();
    await shows(text, `the correction of ${what}`);
  };
  const unit = "export const unit = 'px';\n";
  const fixed = () => write('design/deep/unit.js', unit);
  await refuse(
    'a module that throws',
    () =>
      write('design/deep/unit.js', "\nthrow new Error('no unit');\n" + unit),
    /no unit[^]*deep\/unit\.js:2/,
    fixed,
    ':44px',
  );
  await refuse(
    'a module that does not parse',
    () => write('design/deep/unit.js', "export const unit = 'px'; }\n"),
    /deep\/unit\.js:1/,
    fixed,
    ':44px',
  );
  await refuse(
    'a definition that is no data',
    () => write('design/deep/unit.js', 'export const unit = 1n;\n'),
    /BigInt|bigint/,
    fixed,
    ':44px',
  );
  await refuse(
    'a deleted module',
    () => remove('design/deep/unit.js'),
    /deep\/unit\.js/,
    fixed,
    ':44px',
  );
  await refuse(
    'a deleted directory',
    () => remove('design/deep'),
    /deep\/unit\.js/,
    fixed,
    ':44px',
  );
  // An import that is added before its module is there, and dropped again.
  await refuse(
    'a missing module',
    () => write('design/system.js', system('./new/size.js')),
    /new\/size\.js/,
    () => write('design/new/size.js', "export const gap = '30px';\n"),
    ':30px',
  );
  // The definition is saved again once its module is there (#428).
  const late = system('./new/late.js');
  await delay(PAUSE);
  write('design/system.js', late);
  await refuses(/new\/late\.js/, 'a second missing module');
  write('design/new/late.js', "export const gap = '33px';\n");
  await delay(PAUSE);
  write('design/system.js', `${late}// Again.\n`);
  await shows(':33px', 'the definition again');
  await delay(PAUSE);
  write('design/system.js', system('./new/size.js'));
  await shows(':30px', 'the first module again');
  await delay(PAUSE);
  write('design/new/size.js', "export const gap = '31px';\n");
  await shows(':31px', 'an edit of the added module');

  // A page that is saved while an edit is refused comes with its correction.
  await delay(PAUSE);
  write('design/new/size.js', 'export const gap = ;\n');
  await refuses(/new\/size\.js/, 'the refusal before a page');
  await delay(PAUSE);
  write(project.source, project.page('margin'));
  await delay(300);
  write('design/new/size.js', "export const gap = '32px';\n");
  const { css } = await shows(':32px', 'the correction after a page');
  assert.match(css, /margin/);

  // The definition no longer has the module: it is no part of it any more.
  await delay(PAUSE);
  write('design/system.js', system());
  await shows(':44px', 'an import that is dropped');
  const dropped = evaluations();
  await delay(PAUSE);
  write('design/new/size.js', 'export const gap = ;\n');
  await delay(400);
  assert.equal(evaluations(), dropped, 'a dropped module is evaluated');
  assert.equal((await host.served()).refusal, undefined);
  await sameAsNew(project, host, open, 'every edit');
  await delay(PAUSE);
  write('design/system.js', system('./never.js'));
  await refuses(/never\.js/, 'a missing module before the close');
}

/**
 * #603: what a linked package needs goes away and comes back. The server ends as
 * one that starts then, and still follows the package.
 */
export async function followsALinkedPackage(t, open, options) {
  const project = definitionProject(t, options);
  const { write, file } = project;
  const libs = '../libs/brand';
  const link = file('design/node_modules/@acme/brand');
  fs.mkdirSync(path.dirname(link), { recursive: true });
  const putLink = () => fs.symlinkSync(file(libs), link, 'dir');
  putLink();
  write(
    'design/system.js',
    system()
      .replace('../../libs/brand/index.js', '@acme/brand')
      .replace(
        'packages: { brand },',
        "$&\n  approvedResources: ['brand.logo'],",
      ),
  );
  write(
    `${libs}/index.js`,
    FILES[`${libs}/index.js`].replace(
      'tokens:',
      "resources: { logo: { kind: 'asset', value: { file: './files/logo.svg', svg: true } } }, $&",
    ),
  );
  write(
    `${libs}/files/logo.svg`,
    '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>',
  );
  const away = file('../away');
  const move = (name) => ({
    go: () => fs.renameSync(file(name), away),
    come: () => fs.renameSync(away, file(name)),
  });
  await delay(PAUSE);
  const host = await open(project);
  const shows = (text, what) =>
    until(host.served, ({ css }) => css?.includes(text), what);
  try {
    await shows('#445566', 'the start');
    let count = 0;
    for (const [what, pattern, { go, come }] of [
      [
        'the link',
        /@acme\/brand/,
        { go: () => fs.unlinkSync(link), come: putLink },
      ],
      ['a directory of files', /logo\.svg/, move(`${libs}/files`)],
      [
        'a deleted directory of files',
        /logo\.svg/,
        {
          go() {
            fs.cpSync(file(`${libs}/files`), away, { recursive: true });
            project.remove(`${libs}/files`);
          },
          come() {
            fs.cpSync(away, file(`${libs}/files`), { recursive: true });
            fs.rmSync(away, { recursive: true });
          },
        },
      ],
      ['`package.json`', /package\.json/, move(`${libs}/package.json`)],
      ['the package', /@acme\/brand|brand\/index\.js/, move(libs)],
      // Last, because the other copy stays. The link alone is the correction.
      [
        'the link before another copy, without a token of the page',
        /brand\.soft/,
        {
          go() {
            const other = '../../node_modules/@acme/brand';
            fs.cpSync(file(libs), file(other), { recursive: true });
            write(
              `${other}/index.js`,
              fs
                .readFileSync(file(`${libs}/index.js`), 'utf8')
                .replace('colors: { soft:', 'colors: { other:'),
            );
            fs.unlinkSync(link);
          },
          come: putLink,
        },
      ],
    ]) {
      const kept = await host.kept();
      await delay(PAUSE);
      go();
      await until(
        host.served,
        ({ refusal }) => refusal !== undefined && pattern.test(refusal),
        `${what} goes`,
      );
      assert.equal(await host.kept(), kept, `the output without ${what}`);
      await delay(PAUSE);
      come();
      await until(
        host.served,
        ({ css }) => css !== undefined,
        `${what} comes back`,
      );
      assert.equal(await host.kept(), kept, `the output after ${what}`);
      await delay(PAUSE);
      const colour = `#44556${(count += 1)}`;
      write(`${libs}/palette.js`, palette(colour, ':active'));
      await shows(colour, `an edit after ${what}`);
    }
    await sameAsNew(project, host, open, 'the package');
  } finally {
    await host.close();
  }
}

/** A generator with a seed: one seed gives the same edits each time. */
function randomFrom(seed) {
  let state = seed;
  return (count) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % count;
  };
}

/**
 * Edits of one to three files at random, some of them refused. After each one
 * the page has what a server that starts now gives it.
 */
export async function randomEdits(t, open, options = {}) {
  const edits = Number(process.env.PMS_MODULE_EDITS ?? 6);
  const seed = Number(process.env.PMS_MODULE_SEED ?? 1);
  const random = randomFrom(seed);
  const project = definitionProject(t, options);
  const { write, remove, file } = project;
  const colour = () => `#${(0x100000 + random(0xefffff)).toString(16)}`;
  const selector = () =>
    [':hover', ':focus', ':active', ':target', ':checked'][random(5)];
  // What each file can hold. A definition names one of the two sizes.
  const texts = {
    'design/system.js': () => system(['./scale.js', './other.js'][random(2)]),
    'design/scale.js': () =>
      FILES['design/scale.js'].replace(
        'sizes.gap',
        `(sizes.gap + ${random(9)})`,
      ),
    'design/other.js': () => `export const gap = '${random(90)}px';\n`,
    'design/sizes.json': () => `{"gap":${random(90)}}`,
    'design/old.cjs': () => `module.exports = ${random(90)};\n`,
    'design/selector.js': () => `export const active = '${selector()}';\n`,
    'design/deep/unit.js': () =>
      `export const unit = '${['px', 'rem', 'em'][random(3)]}';\n`,
    '../shared/step.js': () => px('step', 1 + random(5)),
    '../libs/brand/palette.js': () => palette(colour(), selector()),
    'src/shared.js': () => `export const ink = '${colour()}';\n`,
    [project.source]: () => project.page(['padding', 'margin'][random(2)]),
  };
  const names = Object.keys(texts);
  // Every size has a file from the start, and these two can go and come back.
  write('design/other.js', texts['design/other.js']());
  const broken = new Set();
  const inUse = (name) => {
    const entry = fs.readFileSync(file('design/system.js'), 'utf8');
    if (name === 'design/other.js') return entry.includes('./other.js');
    const ofScale = /design\/(?:scale|sizes|old|deep)|shared\/step/.test(name);
    return !ofScale || entry.includes('./scale.js');
  };
  await delay(PAUSE);
  const host = await open(project);
  try {
    await sameAsNew(project, host, open, 'the start');
    for (let index = 0; index < edits; index += 1) {
      const what = `seed ${seed}, edit ${index}`;
      const kept = await host.kept();
      const evaluated = project.evaluations();
      await delay(PAUSE);
      const said = [];
      for (let count = 1 + random(3); count > 0; count -= 1) {
        // Something that is broken is repaired first, most of the time.
        const name =
          broken.size > 0 && random(4) > 0
            ? [...broken][0]
            : names[random(names.length)];
        const kind = broken.has(name) ? 9 : random(10);
        const isModule = name.endsWith('.js') && name !== project.source;
        if (kind === 0 && /other|unit|selector/.test(name)) {
          remove(name);
          broken.add(name);
        } else if (kind === 1 && isModule && !name.startsWith('src/')) {
          write(name, `${texts[name]()}}\n`);
          broken.add(name);
        } else {
          write(name, texts[name]());
          broken.delete(name);
        }
        said.push(`${name}${broken.has(name) ? ' (broken)' : ''}`);
      }
      const about = `${what}: ${said.join(', ')}`;
      if ([...broken].some(inUse) || broken.has('design/system.js')) {
        await until(host.served, ({ refusal }) => refusal !== undefined, about);
        assert.equal(await host.kept(), kept, about);
      } else await sameAsNew(project, host, open, about);
      // The same files again: nothing is evaluated for them.
      const count = project.evaluations() - evaluated;
      assert.ok(count <= said.length, `${about}: ${count} evaluations`);
    }
  } finally {
    await host.close();
  }
}
