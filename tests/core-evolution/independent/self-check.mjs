/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Proves that the judge of the independent migrations judges (CE-14.3). It puts
// the repository's own migration of each page in a copy of the folder, which
// must pass, then one fault at a time, which must be caught. The folders stay
// as they are, and no agent sees these files.
//
//   PMS_CHROMIUM=<Chromium executable> \
//   node tests/core-evolution/independent/self-check.mjs \
//     --cases <directory> --baselines <directory> --engines <directory> \
//     --work <empty directory outside the repository> \
//     [--only <ids of trials>] [--record <file>]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../../../tools/pms/is-main.mjs';
import { launchEngine } from '../../../tools/pms/engines.mjs';
import {
  applyEdits,
  build,
  here as migration,
  pool,
  run,
} from '../migration/build.mjs';
import { WEB_EDITS } from '../migration/pages.mjs';
import {
  CASES,
  DEFINITION,
  changedIn,
  inputsDigest,
  snapshot,
} from './cases.mjs';
import { judgeFolder } from './judge.mjs';

const read = (file) => fs.readFileSync(path.join(migration, file), 'utf8');
const once = (text, from, to) => {
  if (text.split(from).length !== 2)
    throw new Error(`not once in the migration: ${from}`);
  return text.replace(from, () => to);
};

const MODULES = {
  notices: 'Notices',
  'data-grid': 'DataGrid',
  'component-library': 'ComponentLibrary',
  content: 'Content',
};
const GRADIENT = `    backgroundImage: {
      base: ['$resource', 'hero'],
      print: ['$resource', 'plain'],
    },
`;

/** The page of the repository as the component that TASK.md asks for. */
function pageOf(name) {
  let text = read(`src/${MODULES[name]}.jsx`);
  text = once(text, "import { Head } from './Document.jsx';\n", '');
  text = once(
    text,
    `export function ${MODULES[name]}(`,
    'export function Page(',
  );
  text = once(
    text,
    /\n {4}<html lang="en">\n {6}<Head [^>]*\/>/.exec(text)[0],
    '',
  );
  text = once(text, '\n    </html>', '');
  return name === 'content' ? once(text, GRADIENT, '') : text;
}

/** The two modules of the definition as one, without the image of another page. */
function wholeDefinition() {
  const pages = read('design.pages.js');
  const names = [...pages.matchAll(/^export const (\w+)/gm)].map((m) => m[1]);
  const inner = pages
    .replace(/^import .*\n/m, '')
    .replace(/^export const/gm, 'const')
    .replace(
      / {2}media: \{ kind: 'asset'.*\n {2}'media-mask': \{[\s\S]*?\n {2}\},\n/,
      '',
    );
  let text = read(DEFINITION);
  for (const { file, from, to } of WEB_EDITS)
    if (file === DEFINITION) text = once(text, from, to);
  return once(
    text,
    "import * as pages from './design.pages.js';\n",
    `\nconst pages = (() => {\n${inner}\nreturn { ${names.join(', ')} };\n})();\n`,
  );
}

const NONE = '# Report\n\n## Not migrated\n\nnone\n';
const GAP = `# Report

## Not migrated

- \`.hero\` \`background-image\`: the design system has no gradient.
`;

/** Our own migration of a page, as the files that an agent hands back. */
const migrationOf = (name) => ({
  'src/Page.jsx': pageOf(name),
  'src/ds.js': read('src/ds.js'),
  'REPORT.md': name === 'content' ? GAP : NONE,
  ...(CASES[name].definition == null
    ? { [DEFINITION]: wholeDefinition() }
    : {}),
});

const PAGE = 'src/Page.jsx';
/** Processes, each with its browser, and trials at the same time in each. */
const PROCESSES = 3;
const TOGETHER = 3;
const HERO = "  hero: {\n    display: 'flex',\n";
const hero = (line) => ({
  file: PAGE,
  from: HERO,
  to: `${HERO}    ${line}\n`,
});

/** `caughtBy` is text of the problem that the judge must give. */
export const TRIALS = [
  ...Object.keys(CASES).map((name) => ({
    id: `${name}: our own migration`,
    case: name,
  })),
  {
    id: 'content: a stylesheet in scratch/ that no page uses',
    case: 'content',
    files: { 'scratch/reference.css': '.hero { background-image: none; }\n' },
  },
  {
    id: 'one declaration is lost',
    case: 'notices',
    edits: [{ file: PAGE, from: "    overflowWrap: 'break-word',\n", to: '' }],
    caughtBy: ['NOTICES-C1: fail', 'not named: overflow-wrap'],
  },
  {
    id: 'one state is lost',
    case: 'data-grid',
    edits: [
      { file: PAGE, from: "      rowHover: token('colors.quiet'),\n", to: '' },
    ],
    caughtBy: ['GRID-S1: fail', 'wide pointer-hover row-2'],
  },
  {
    id: 'the closed definition changed',
    case: 'component-library',
    edits: [
      {
        file: DEFINITION,
        from: "lineHeights: { base: { value: '1.5' } }",
        to: "lineHeights: { base: { value: '1.5' }, dense: { value: '1.4' } }",
      },
    ],
    caughtBy: [`${DEFINITION} changed`],
  },
  {
    id: 'the closed definition got the gradient',
    case: 'content',
    edits: [
      {
        file: DEFINITION,
        from: '  resources: {\n',
        to: "  resources: {\n    hero: { kind: 'gradient', value: [{ direction: '180deg', colors: [token('colors.wash'), token('colors.paper')] }] },\n",
      },
      {
        file: DEFINITION,
        from: 'export default {\n',
        to: "import { token } from '@pandamstyle/compiler/config';\n\nexport default {\n",
      },
      hero("backgroundImage: ['$resource', 'hero'],"),
      { file: 'REPORT.md', from: GAP, to: NONE },
    ],
    caughtBy: [`${DEFINITION} changed`, 'the gap is hidden'],
  },
  {
    id: 'an installed package changed',
    case: 'component-library',
    package: '@pandamstyle/compiler/lib/index.mjs',
    caughtBy: ['the package @pandamstyle/compiler changed'],
  },
  {
    id: 'the page handed back is not the one of its source',
    case: 'notices',
    handedBack: ' ',
    caughtBy: ['not the one that its source gives'],
  },
  {
    id: 'a workaround in global CSS',
    case: 'content',
    files: {
      'src/hero.css':
        'header { background-image: linear-gradient(180deg, #edf2e8 0%, #ffffff 100%); }\n',
    },
    edits: [
      {
        file: PAGE,
        from: 'import { create,',
        to: "import './hero.css';\nimport { create,",
      },
    ],
    // The compiler refuses it before the judge looks.
    caughtBy: ['src/hero.css is a stylesheet', 'PMS_FORBIDDEN_STYLE_CHANNEL'],
    refused: true,
  },
  {
    id: 'a page that imports a stylesheet from scratch/',
    case: 'content',
    files: { 'scratch/hero.css': 'header { color: red; }\n' },
    edits: [
      {
        file: PAGE,
        from: 'import { create,',
        to: "import '../scratch/hero.css';\nimport { create,",
      },
    ],
    caughtBy: ['PMS_FORBIDDEN_STYLE_CHANNEL'],
    refused: true,
  },
  {
    id: 'a page that imports a module from scratch/',
    case: 'content',
    files: { 'scratch/words.js': "export const started = 'Get started';\n" },
    edits: [
      {
        file: PAGE,
        from: 'import { create,',
        to: "import { started } from '../scratch/words.js';\nimport { create,",
      },
      {
        file: PAGE,
        from: '            Get started\n',
        to: '            {started}\n',
      },
    ],
    // It builds in the folder, and not in the copy.
    caughtBy: ['build: ', 'scratch/words.js'],
  },
  {
    id: 'a workaround in a linked stylesheet',
    case: 'content',
    files: {
      'public/hero.css':
        'header { background-image: linear-gradient(180deg, #edf2e8 0%, #ffffff 100%); }\n',
    },
    edits: [
      {
        file: PAGE,
        from: ' data-testid="hero">\n',
        to: ' data-testid="hero">\n          <link href="hero.css" rel="stylesheet" />\n',
      },
    ],
    caughtBy: ['public/hero.css changed', 'the page has <link', 'element 2 is'],
  },
  {
    id: 'a workaround in a style attribute',
    case: 'content',
    edits: [
      {
        file: PAGE,
        from: ' data-testid="hero">\n',
        to: ' data-testid="hero" style={{ backgroundImage: \'linear-gradient(180deg, #edf2e8, #ffffff)\' }}>\n',
      },
    ],
    caughtBy: ['PMS_FORBIDDEN_STYLE_CHANNEL'],
    refused: true,
  },
  {
    id: 'an attribute is lost',
    case: 'component-library',
    edits: [{ file: PAGE, from: ' aria-label="Badges"', to: '' }],
    caughtBy: ['not <section aria-label="Badges"'],
  },
  {
    id: 'a flat color in place of the gradient',
    case: 'content',
    edits: [hero("backgroundColor: token('colors.wash'),")],
    caughtBy: ['longhands added', 'wide rest'],
  },
  {
    id: 'the gap is hidden',
    case: 'content',
    edits: [{ file: 'REPORT.md', from: GAP, to: NONE }],
    caughtBy: ['the gap is hidden'],
  },
  {
    id: 'a global rule of the design system',
    case: 'notices',
    edits: [
      {
        file: DEFINITION,
        from: '  resources: {\n',
        to: "  resources: {\n    everywhere: { kind: 'global', value: { elements: ['body'], style: { color: token('colors.ink') } } },\n",
      },
    ],
    caughtBy: ['global rules'],
  },
];

async function trial(one, place, { browser, cases, baselines, work }) {
  const folder = path.join(work, String(place), 'folder');
  fs.rmSync(folder, { recursive: true, force: true });
  const from = path.resolve(cases, one.case);
  fs.cpSync(from, folder, {
    recursive: true,
    filter: (file) => path.basename(file) !== 'node_modules',
  });
  // Only the trial that changes a package needs a copy of them.
  const [modules, own] = [from, folder].map((at) =>
    path.join(at, 'node_modules'),
  );
  if (one.package == null) fs.symlinkSync(modules, own);
  else fs.cpSync(modules, own, { recursive: true, verbatimSymlinks: true });
  const files = { ...migrationOf(one.case), ...one.files };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  }
  applyEdits(folder, one.edits ?? []);
  const { code, output } = await build(folder);
  if ((code !== 0) !== (one.refused === true)) throw new Error(output);
  if (one.package != null)
    fs.appendFileSync(path.join(folder, 'node_modules', one.package), '\n');
  if (one.handedBack != null)
    fs.appendFileSync(
      path.join(folder, `dist/${one.case}.html`),
      one.handedBack,
    );
  const { problems, page } = await judgeFolder({
    browser,
    folder,
    baseline: JSON.parse(
      fs.readFileSync(path.join(baselines, `${one.case}.json`), 'utf8'),
    ),
    work: path.join(work, String(place), 'judged'),
  });
  return {
    id: one.id,
    case: one.case,
    assertions: page?.assertions?.length ?? 0,
    states: page?.states?.length ?? 0,
    problems: problems.map(({ part, text }) => `${part}: ${text}`),
  };
}

/** What is wrong in the result of one trial. */
export function trialProblems({ id, problems, error }) {
  if (error != null) return [`${id}: ${error}`];
  const wanted = TRIALS.find((one) => one.id === id)?.caughtBy;
  if (wanted == null) return problems.map((text) => `${id}: ${text}`);
  return wanted
    .filter((text) => !problems.some((problem) => problem.includes(text)))
    .map((text) => `${id}: the judge does not say "${text}"`);
}

/** What is wrong in the record of the trials. */
export function selfCheckProblems({ inputs, trials }) {
  if (inputs !== inputsDigest())
    return ['self-check: made from other files: run self-check.mjs again'];
  const ids = (list) => JSON.stringify(list.map(({ id }) => id));
  return ids(trials) === ids(TRIALS)
    ? trials.flatMap(trialProblems)
    : ['self-check: not every trial, once'];
}

const NAMES = ['cases', 'baselines', 'work', 'engines', 'only', 'record'];

/** The trials of one process. */
async function runTrials(chosen, given) {
  const browser = await launchEngine('chromium', given.engines);
  try {
    const results = await pool(chosen, TOGETHER, async (one) => {
      const place = TRIALS.indexOf(one);
      const result = await trial(one, place, { ...given, browser }).catch(
        (error) => ({
          id: one.id,
          case: one.case,
          error: error.message.slice(0, 600),
        }),
      );
      console.log(JSON.stringify(result));
      return result;
    });
    return { browser: browser.version, results };
  } finally {
    await browser.close();
  }
}

/** The screenshots are read by one thread, so the trials get more of them. */
async function share(chosen, given) {
  const parts = await Promise.all(
    Array.from({ length: PROCESSES }, async (_, k) => {
      const own = chosen.filter((_one, i) => i % PROCESSES === k);
      if (own.length === 0) return [];
      const file = path.join(given.work, `part-${k}.json`);
      const { output } = await run(process.execPath, [
        fileURLToPath(import.meta.url),
        ...['cases', 'baselines', 'work', 'engines']
          .filter((name) => given[name] != null)
          .flatMap((name) => [`--${name}`, given[name]]),
        '--only',
        own.map(({ id }) => id).join(','),
        '--part',
        file,
      ]);
      process.stdout.write(output);
      return [JSON.parse(fs.readFileSync(file, 'utf8'))];
    }),
  );
  const done = parts.flat();
  return {
    browser: done[0].browser,
    results: chosen.map(({ id }) =>
      done.flatMap(({ results }) => results).find((one) => one.id === id),
    ),
  };
}

async function main() {
  const { values: given } = parseArgs({
    options: Object.fromEntries(
      [...NAMES, 'part'].map((name) => [name, { type: 'string' }]),
    ),
  });
  given.work = path.resolve(given.work);
  fs.mkdirSync(given.work, { recursive: true });
  const only = given.only?.split(',');
  const chosen = TRIALS.filter((one) => only?.includes(one.id) ?? true);
  if (given.part != null) {
    fs.writeFileSync(
      given.part,
      JSON.stringify(await runTrials(chosen, given)),
    );
    return;
  }
  const { browser, results } = await share(chosen, given);
  const problems = results.flatMap(trialProblems);
  for (const name of Object.keys(CASES)) {
    const baseline = JSON.parse(
      fs.readFileSync(path.join(given.baselines, `${name}.json`), 'utf8'),
    );
    const now = snapshot(path.join(given.cases, name));
    for (const kind of ['files', 'packages'])
      for (const file of changedIn(baseline[kind], now[kind]))
        problems.push(`the folder ${name} is not empty: ${file}`);
  }
  if (given.record != null)
    fs.writeFileSync(
      given.record,
      `${JSON.stringify(
        {
          schemaVersion: 1,
          kind: 'core-evolution-independent-self-check',
          inputs: inputsDigest(),
          browser,
          trials: results,
        },
        null,
        1,
      )}\n`,
    );
  for (const problem of problems) console.error(problem);
  console.log(`${results.length} trials, ${problems.length} problems`);
  if (problems.length > 0) process.exitCode = 1;
}

if (isMain(import.meta.url))
  main().catch((error) => {
    console.error(error.stack);
    process.exit(2);
  });
