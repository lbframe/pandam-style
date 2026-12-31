/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-14.2: takes the migrated application, built with the packed archives, and
// compares each page with its original. See docs/research/ce-14.2-comparison.md.
//
//   node tests/core-evolution/migration/run.mjs \
//     --work <empty directory outside the repository> \
//     --playwright <directory whose node_modules hold playwright-core> \
//     [--page <names>] [--part pages,compiler,faults,engines] \
//     [--engines <directory of install-engines.sh, or PMS_ENGINES>] [--engine <names>] \
//     [--archives <output of package-qualification.js --candidate-archives>] \
//     [--browser <Chromium executable>] [--records <directory>]
//
// Without `--part` it does all but the other engines. `--page` limits each part.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { launchEngine } from '../../../tools/pms/engines.mjs';
import {
  build,
  candidateArchives,
  here,
  install,
  must,
  pool,
  repo,
  variant,
  withdraw,
} from './build.mjs';
import {
  assertionsOf,
  compilerProblems,
  engineProblems,
  engineSpecs,
  fixtureOf,
  pageProblems,
} from './check-record.mjs';
import { RECORDED, judgeEngine } from './engines.mjs';
import {
  ENGINE_FAULT,
  FAULTS,
  faultProblems,
  judgeEngineFault,
  judgeFault,
} from './faults.mjs';
import { digestOf, recordInputs } from './inputs.mjs';
import {
  WIDTH,
  assertionRow,
  cascadeResults,
  isCascade,
  isVocabulary,
  judgeAssertion,
  judgeCascade,
  judgeCells,
  judgeHydration,
  judgeLoads,
  judgeReference,
  openSites,
} from './judge.mjs';
import {
  CASCADE_PROBES,
  PAGES,
  PROBES,
  WEB_EDITS,
  WEB_TARGET,
  WITHOUT_MARK,
  cellsOf,
} from './pages.mjs';
import { compareSession } from './session.mjs';
import { result } from './verdicts.mjs';

const PARTS = ['pages', 'compiler', 'faults', 'engines'];
const NAMES = [
  'work',
  'playwright',
  'archives',
  'browser',
  'records',
  'engines',
  'page',
  'part',
  'engine',
];
const LISTS = {
  page: PAGES.map((p) => p.page),
  part: PARTS,
  engine: [...RECORDED, 'electron'],
};

function options(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!NAMES.includes(name) || argv[i + 1] == null)
      throw new Error(`unknown or empty option ${argv[i]}`);
    if (LISTS[name] == null) {
      out[name] = path.resolve(argv[i + 1]);
      continue;
    }
    out[name] = argv[i + 1].split(',');
    const other = out[name].find((one) => !LISTS[name].includes(one));
    if (other != null) throw new Error(`--${name}: ${other} is not one`);
  }
  out.page ??= LISTS.page;
  out.part ??= ['pages', 'compiler', 'faults'];
  out.engine ??= RECORDED;
  if (out.work == null) throw new Error('--work is required');
  if (out.playwright == null && out.part.some((one) => one !== 'engines'))
    throw new Error('--playwright is required');
  if (`${out.work}${path.sep}`.startsWith(repo + path.sep))
    throw new Error('--work must be outside the repository');
  return out;
}

function loadPlaywright(directory) {
  const requireFrom = createRequire(path.join(directory, 'package.json'));
  for (const name of ['playwright-core', 'playwright'])
    try {
      return {
        chromium: requireFrom(name).chromium,
        version: `${name}@${requireFrom(`${name}/package.json`).version}`,
      };
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  throw new Error(`no playwright-core in ${directory}`);
}

const editsOf = (profile) =>
  profile === 'web' ? [...WEB_EDITS, WEB_TARGET] : [];

async function built(root, development) {
  const { code, output } = await build(root, development);
  if (code !== 0) throw new Error(`${root}: ${output}`);
  return root;
}

// ---------------------------------------------------------------------------
// ORC-VOCAB.

/**
 * The application with one page only: nothing else can need a word. The
 * stylesheet has every token of the definition, so the one that only `forms`
 * uses and that some browsers lack is a word of that page.
 */
function alone(app, target, { page, profile, module }) {
  const root = variant(app, target, [
    ...editsOf(profile),
    ...(page === 'forms' ? [] : WITHOUT_MARK),
  ]);
  const keep = new Set([
    'Document.jsx',
    'ds.js',
    'render.jsx',
    'entry-client.jsx',
    ...module.map((name) => `${name}.jsx`),
  ]);
  const src = path.join(root, 'src');
  for (const file of fs.readdirSync(src))
    if (!keep.has(file)) fs.rmSync(path.join(src, file));
  if (page === 'ssr') {
    const file = path.join(src, 'render.jsx');
    const gone = LISTS.page
      .filter((name) => name !== 'ssr')
      .concat('extras')
      .map((name) => `^ {2}'?${name}'?: page\\(\\w+\\),\n`);
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/^import .* from '\.\/(?!Ssr\.jsx|SsrSettings\.jsx).*';\n/gm, '')
      .replace(new RegExp(gone.join('|'), 'gm'), '');
    fs.writeFileSync(file, text);
    return root;
  }
  fs.writeFileSync(
    path.join(src, 'render.jsx'),
    `import { renderToStaticMarkup } from 'react-dom/server';
import { ${module[0]} } from './${module[0]}.jsx';

export const pages = {
  '${page}': () => renderToStaticMarkup(<${module[0]} />),
};
`,
  );
  fs.writeFileSync(path.join(src, 'entry-client.jsx'), 'export {};\n');
  return root;
}

/** The corpus names each word: the path of the same word in the definition. */
const wordOf = (spec, category, name) =>
  spec.words?.[`${category}.${name}`] ?? [...category.split('.'), name];

/**
 * The page alone has no diagnostic, and without any one item of the accepted
 * vocabulary its build is refused with a message that names the item.
 */
async function vocabulary(app, work, context) {
  const { fixture, page, profile } = context;
  const { tokens, conditions, resources } = fixture.acceptedVocabulary;
  const items = [
    ...tokens.map((t) => [`tokens.${t.category}`, t.name]),
    ...conditions.map((c) => ['conditions', c.name]),
    ...resources
      // Neither is a word of a definition: SHELL-V2 and SSR-C1 judge them.
      .filter(
        (r) => !['platform-extension', 'route-stylesheet'].includes(r.kind),
      )
      .map((r) => ['resources', r.name]),
  ];
  const directory = path.join(work, 'alone', page);
  const whole = alone(app, path.join(directory, 'whole'), context);
  await built(whole);
  const { output } = await must(process.execPath, [
    path.join(here, 'diagnostics.mjs'),
    whole,
    profile === 'web' ? WEB_TARGET.to : WEB_TARGET.from,
  ]);
  const without = async (category, name, i) => {
    const keys = wordOf(context, category, name);
    const root = alone(app, path.join(directory, String(i)), context);
    withdraw(root, keys);
    const { code, messages } = await build(root);
    fs.rmSync(root, { recursive: true });
    return {
      item: `${category}.${name}`,
      refused: code !== 0,
      named: messages.some((m) => /^PMS_/.test(m) && m.includes(keys.at(-1))),
      message: messages[0] ?? null,
    };
  };
  return {
    diagnostics: JSON.parse(output),
    withdrawn: await pool(items, WIDTH, ([category, name], i) =>
      without(category, name, i),
    ),
    without,
  };
}

async function vocabularyResults(app, work, context, words, a) {
  if (a.case === 'negative') {
    const item = words.withdrawn.find((i) => i.item.endsWith(a.mutation.item));
    return [result('acceptedWithout', item)];
  }
  if (a.expect.accepted)
    return [
      result('accepted', { diagnostics: words.diagnostics }),
      result('withdrawnItemsNamed', words.withdrawn),
    ];
  const word = a.expect.rejectedWithout;
  const acceptedWith = true;
  if (word !== '-webkit-app-region') {
    const [, category, name] = /^(\w+)\.(.+)$/.exec(word);
    const { refused, named, message } = await words.without(
      category,
      name,
      'variant',
    );
    return [
      result('rejectedWithout', { refused, named, message, acceptedWith }),
    ];
  }
  // The profile of the web refuses what only a desktop window has.
  const root = variant(app, path.join(work, 'web-with-region'), [WEB_TARGET]);
  const { code, messages } = await build(root);
  return [
    result('rejectedWithout', {
      refused: code !== 0,
      named: messages.some((m) => m.includes('app-region')),
      message: messages[0] ?? null,
      acceptedWith,
    }),
  ];
}

// ---------------------------------------------------------------------------
// One page.

const MODULES = {
  'app-shell': ['AppShell'],
  forms: ['Forms'],
  notices: ['Notices'],
  'data-grid': ['DataGrid'],
  content: ['Content'],
  'rtl-vertical': ['RtlVertical'],
  'svg-media': ['SvgMedia'],
  ssr: ['Ssr', 'SsrSettings'],
  'component-library': ['ComponentLibrary'],
  'interaction-states': ['InteractionStates'],
};

/** What a negative row changes in what the server gives, or null. */
function servedMutation({ kind, css, target, attribute, value }) {
  if (kind === 'append-css') return { css: `\n${css}\n` };
  if (kind === 'inject-style-element')
    return {
      html: (text) =>
        text.replace('</head>', '<style>body { color: red }</style></head>'),
    };
  if (kind !== 'set-attribute') return null;
  return {
    html: (text) =>
      text.replace(new RegExp(`<[^>]*data-testid="${target}"[^>]*>`), (tag) =>
        tag
          .replace(new RegExp(` ${attribute}="[^"]*"`), '')
          .replace(/^<[\w-]+/, (start) => `${start} ${attribute}="${value}"`),
      ),
  };
}

async function judgePage(browser, app, work, roots, spec, context) {
  const { fixture, page, profile } = context;
  const first = profile === context.profiles[0];
  const root = roots[profile];
  const byId = new Map(fixture.assertions.map((a) => [a.id, a]));
  const wanted = assertionsOf(spec, profile);
  const mutated = new Map();
  // Everything that builds comes before the browser.
  const words = first ? await vocabulary(app, work, context) : null;
  if (first)
    await pool(
      Object.entries(context.sourceMutations),
      WIDTH,
      async ([id, edits]) =>
        mutated.set(
          id,
          await built(
            variant(app, path.join(work, 'mutated', id), [
              ...editsOf(profile),
              ...edits,
            ]),
          ),
        ),
    );
  const development =
    context.documents == null
      ? null
      : await built(
          variant(app, path.join(work, 'development'), editsOf(profile)),
          true,
        );
  const sites = await openSites(root, context);
  try {
    const cascade = await judgeCascade(browser, root, sites, context);
    const under = async (changes, other, task) => {
      const own = await openSites(other ?? root, context, changes);
      try {
        return await task(own);
      } finally {
        own.close();
      }
    };
    const evaluate = async (a) => {
      if (isVocabulary(a))
        return vocabularyResults(app, work, context, words, a);
      if (a.case !== 'negative')
        return isCascade(a)
          ? cascadeResults(a, cascade, root, fixture)
          : judgeAssertion(browser, sites, context, a);
      const target = byId.get(a.mustFail);
      const source = mutated.get(a.id);
      const served = servedMutation(a.mutation);
      if (source == null && served == null)
        throw new Error(`${a.id}: no mutation`);
      return under({ migrated: served ?? {} }, source, async (own) =>
        isCascade(a)
          ? cascadeResults(
              target,
              await judgeCascade(browser, source, own, context),
              source,
              fixture,
            )
          : judgeAssertion(browser, own, context, target),
      );
    };
    // Before and after: a positive assertion is judged on the reference too.
    const judgeRow = async (a) => {
      const results = await evaluate(a);
      const before =
        a.case === 'negative' || isVocabulary(a) || isCascade(a)
          ? null
          : await judgeReference(browser, sites, context, a);
      return assertionRow(a, results, before);
    };
    const isKeyboard = (a) =>
      (a.expect ?? byId.get(a.mustFail).expect).focusOrder != null;
    // The judge compares two layouts of the page around a rotating spinner: on
    // a loaded machine the second one is late. These rows run alone.
    const judged = [
      ...(await pool(wanted.filter(isKeyboard), 1, judgeRow)),
      ...(await pool(
        wanted.filter((a) => !isKeyboard(a)),
        WIDTH,
        judgeRow,
      )),
    ];
    return {
      page,
      profile,
      assertions: wanted.map((a) => judged.find((row) => row.id === a.id)),
      cascade,
      loads: await judgeLoads(browser, sites, context),
      ...(development == null
        ? {}
        : {
            hydration: await judgeHydration(
              browser,
              { development },
              context,
              sites,
            ),
          }),
      ...(await judgeCells(browser, sites, context, cellsOf(context, fixture))),
    };
  } finally {
    sites.close();
  }
}

function summary({ page, profile, assertions, states }) {
  const count = (status) =>
    assertions.filter((r) => r.status === status).length;
  return {
    page,
    profile,
    assertions: assertions.length,
    pass: count('pass'),
    failing: assertions.filter((r) => r.status !== 'pass').map((r) => r.id),
    states: states.length,
    differentPixels: states.reduce((n, s) => n + (s.pixels ?? NaN), 0),
    differentBoxes: states.reduce((n, s) => n + s.boxes.length, 0),
  };
}

// ---------------------------------------------------------------------------
// The compiler: probes and the incremental session (CE-15.0).

async function probe(app, work, { id, edits, files }) {
  const root = variant(app, path.join(work, 'probes', id), edits, files);
  const { code, messages } = await build(root);
  const report = path.join(root, '.pandamstyle/build-report.json');
  const failing =
    code === 0
      ? JSON.parse(fs.readFileSync(report, 'utf8')).targets.failing.map(
          ({ feature }) => feature,
        )
      : undefined;
  return { id, code, messages, ...(failing == null ? {} : { failing }) };
}

/** The declarations of a page that one probe changes, against the reference. */
async function probeCascade(browser, app, work, { id, page, edits }) {
  const root = await built(variant(app, path.join(work, 'probes', id), edits));
  const spec = PAGES.find((p) => p.page === page);
  const context = {
    ...spec,
    fixture: fixtureOf(spec),
    profile: 'desktop-renderer',
  };
  const sites = await openSites(root, context);
  try {
    const { different } = await judgeCascade(browser, root, sites, context);
    return { id, code: 0, different };
  } finally {
    sites.close();
  }
}

// ---------------------------------------------------------------------------

/** JSON with one line for each row, so that a diff stays readable. */
function format(value, depth = 0) {
  const text = JSON.stringify(value);
  if (
    depth === 4 ||
    value == null ||
    typeof value !== 'object' ||
    text.length < 80
  )
    return text;
  const pad = ' '.repeat(depth + 1);
  const rows = Array.isArray(value)
    ? value.map((item) => pad + format(item, depth + 1))
    : Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(
          ([key, item]) =>
            `${pad}${JSON.stringify(key)}: ${format(item, depth + 1)}`,
        );
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  return `${open}\n${rows.join(',\n')}\n${' '.repeat(depth)}${close}`;
}

async function main() {
  const given = options(process.argv.slice(2));
  const does = (part) => given.part.includes(part);
  fs.mkdirSync(given.work, { recursive: true });
  const work = fs.realpathSync(given.work);
  const app = path.join(work, 'app');
  if (fs.existsSync(app)) throw new Error(`${app} exists: use an empty --work`);
  const started = Date.now();
  const say = (text) =>
    console.log(`${Math.round((Date.now() - started) / 1000)} s: ${text}`);
  const archives = await candidateArchives(work, given.archives);
  const installed = await install(app, archives.directory);
  const web = path.join(work, 'web');
  await Promise.all([built(app), built(variant(app, web, editsOf('web')))]);
  const roots = { 'desktop-renderer': app, web };
  say('installed and built');

  const inputs = recordInputs();
  // The archives are packed from this tree.
  const { output: packages } = await must(
    'git',
    ['rev-parse', 'HEAD:packages'],
    { cwd: repo },
  );
  const records = given.records ?? path.join(work, 'records');
  fs.mkdirSync(records, { recursive: true });
  const write = (name, value) =>
    fs.writeFileSync(
      path.join(records, `${name}.v1.json`),
      `${format(value)}\n`,
    );
  write('inputs', inputs);
  const record = (name, engine, rows) =>
    write(name, {
      schemaVersion: 1,
      kind: 'core-evolution-comparison',
      task: 'CE-14.2',
      record: name,
      packagesTree: packages.trim(),
      inputs: digestOf(inputs),
      archives: installed,
      ...(engine == null ? {} : { engine }),
      ...rows,
    });
  const problems = [];
  const specs = PAGES.filter((spec) => given.page.includes(spec.page));
  const contextOf = (spec, profile) => ({
    ...spec,
    fixture: fixtureOf(spec),
    profile,
    module: MODULES[spec.page],
  });

  if (given.part.some((part) => part !== 'engines')) {
    const { chromium, version } = loadPlaywright(given.playwright);
    const browser = await chromium.launch({
      chromiumSandbox: true,
      executablePath: given.browser,
    });
    const engine = {
      browser: 'chromium',
      version: browser.version(),
      playwright: version,
    };
    try {
      for (const spec of does('pages') ? specs : []) {
        const profiles = [];
        for (const profile of spec.profiles) {
          const context = contextOf(spec, profile);
          profiles.push(
            await judgePage(browser, app, work, roots, spec, context),
          );
          problems.push(...pageProblems(spec, profiles.at(-1)));
        }
        record(spec.page, engine, {
          summary: profiles.map(summary),
          profiles,
        });
        say(JSON.stringify(profiles.map(summary)));
      }
      if (does('faults')) {
        const faults = [];
        for (const fault of FAULTS.filter((f) => given.page.includes(f.page))) {
          const spec = PAGES.find((one) => one.page === fault.page);
          const context = contextOf(spec, spec.profiles[0]);
          faults.push(
            await judgeFault(browser, app, work, context, fault, given),
          );
          problems.push(...faultProblems(faults.at(-1)));
          say(`fault: ${fault.id}`);
        }
        const context = contextOf(
          PAGES.find((one) => one.page === ENGINE_FAULT.page),
          'web',
        );
        const other = {
          id: ENGINE_FAULT.id,
          boxes: await judgeEngineFault(browser, web, context),
        };
        if (other.boxes.length > 0) problems.push(`${other.id}: in Chromium`);
        record('faults', engine, { faults, other });
      }
      if (does('compiler')) {
        const probes = await pool(PROBES, WIDTH, (one) =>
          probe(app, work, one),
        );
        for (const one of CASCADE_PROBES)
          probes.push(await probeCascade(browser, app, work, one));
        const session = await compareSession(app, work);
        record('compiler', engine, { probes, session });
        problems.push(...compilerProblems({ probes, session }));
        say('probes and session');
      }
    } finally {
      await browser.close();
    }
  }
  if (does('engines')) {
    for (const name of given.engine) {
      const wanted = engineSpecs(name).filter((spec) =>
        given.page.includes(spec.page),
      );
      const one = await judgeEngine(
        await launchEngine(name, given.engines),
        roots,
        wanted.map((spec) => contextOf(spec, spec.profile)),
      );
      record(`engine-${name}`, null, { engine: one });
      problems.push(...engineProblems(one, wanted));
      say(`${name} ${one.version}`);
    }
  }
  for (const problem of problems) console.error(problem);
  say(`${problems.length} problems`);
  if (problems.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.stack);
  process.exit(1);
});
