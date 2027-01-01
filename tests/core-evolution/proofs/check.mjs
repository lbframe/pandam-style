/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#84): checks the proof records of the 48 capabilities, those of the
// request cases and the list of the required properties, without a build and
// without a browser.
//
//   node tests/core-evolution/proofs/check.mjs [directory of the records]
//
// The registry says what each capability has to prove: its fixture sets and its
// classes of evidence. A record gives each pair of them a proof, a gap or the
// reason why the pair has no meaning. The states follow from that, so a record
// cannot claim more than it links.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { isMain } from '../../../tools/pms/is-main.mjs';
import { accountingProblems } from '../migration/accounting-record.mjs';
import { recordsProblems } from '../migration/check-record.mjs';
import { AMENDED, AMENDMENTS, amendmentProblems } from './amendments.mjs';
import { readJson, REGISTRY, REPO } from './catalogue.mjs';
import { PAGE, pageOf } from './page.mjs';
import { deriveProperties, PROPERTIES } from './properties.mjs';
import { declaredTests } from './titles.mjs';

const require = createRequire(import.meta.url);
const { compilerSuites } = require('../../../tools/pms/run-compiler-tests.js');
const { STEP_GROUPS } = require('../../../tools/pms/step-groups.js');
const {
  DX_SUITES,
  WEBPACK_OWNER_SUITE,
} = require('../../../tools/pms/test-results.js');

export const DIRECTORY = 'tests/core-evolution/proofs';
const DEFERRED = 'deferred, not supported';
const DEFERRED_CAPABILITIES = ['CAP-37', 'CAP-38', 'CAP-39', 'CAP-40'];
const DEFERRED_SETS = { 'CAP-42': ['accepted-source-format-matrix'] };
/**
 * The scope decision of 2026-12-31: a planned property that Chrome, Firefox or
 * Safari lacks is left out until the three have it. It stays refused and named,
 * and it keeps no capability partial. A name leaves this list when it is
 * admitted.
 */
export const LEFT_OUT = Object.freeze({
  decision: '2026-12-31',
  issue: '#601',
  page: 'docs/architecture/core-evolution-scope-2026-12-31.md',
  properties: Object.freeze([
    '-webkit-user-drag',
    'baseline-source',
    'd',
    'dynamic-range-limit',
    'font-language-override',
    'font-variant-emoji',
    'font-width',
    'hanging-punctuation',
    'initial-letter',
    'margin-trim',
    'mask-border',
    'mask-border-outset',
    'mask-border-repeat',
    'mask-border-slice',
    'mask-border-source',
    'mask-border-width',
    'ruby-overhang',
    'text-justify',
  ]),
});
/** What a record says of the names that the decision leaves out. */
export const leftOutText = (names) =>
  `Left out until Chrome, Firefox and Safari have ${names.length === 1 ? 'it' : 'them'}, by the scope decision of ${LEFT_OUT.decision} (${LEFT_OUT.issue}): ${names.map((name) => `\`${name}\``).join(', ')}.`;
const ACCEPTED = 'accepted limit';
/**
 * The scope decision of 2027-01-01: what stays refused or without a promise. It
 * is no proof: its pairs and their sets and classes are an `accepted limit`, and
 * the capability counts it. `cells` is where a record may say so, `names` what
 * the record and the page say. A limit that grows needs a new decision.
 */
export const ACCEPTED_LIMITS = Object.freeze({
  decision: '2027-01-01',
  issue: '#85',
  page: 'docs/architecture/core-evolution-scope-2027-01-01.md',
  cells: Object.freeze({
    'CAP-02': ['revert-layer-semantics E3', 'revert-layer-semantics E4'],
    'CAP-09': ['side-width-style-color E4'],
    'CAP-28': ['shorthand-reset-logical-physical-conflicts E4'],
  }),
  names: Object.freeze({
    'CAP-02': ['`revert-layer`'],
    'CAP-09': [
      '`application-order`',
      '`legacy-expand-shorthands`',
      '56',
      '252',
      '812 pairs',
    ],
    'CAP-28': [
      '`application-order`',
      '`legacy-expand-shorthands`',
      '56',
      '252',
      '812 pairs',
    ],
  }),
  keywords: Object.freeze(['revert-layer']),
  // The pairs that leave the documented order, and the SHA-256 of their sorted
  // lines.
  pairs: Object.freeze({
    'application-order': {
      count: 56,
      digest:
        '7f6029b7b7265252e5851ea7f16a0ba7675c0f294e87e080e140b59cf43a73dd',
    },
    'legacy-expand-shorthands': {
      count: 252,
      digest:
        '348b71aacf842d03584a913e248c49cb88908c135036fcf7071a124f277cb9bc',
    },
  }),
});
const KEYWORDS = 'packages/compiler/src/design-system/policy/domains.js';
const PAIRS =
  'packages/compiler/__tests__/pandamstyle/border-cascade-known.v1.json';

/** What the compiler refuses or does not promise beyond the accepted limits. */
export function limitProblems({
  keywords = codeOf(KEYWORDS),
  pairs = readJson(PAIRS),
  page = fs.readFileSync(path.join(REPO, ACCEPTED_LIMITS.page), 'utf8'),
} = {}) {
  const problems = [];
  const refused = /CSS_WIDE_UNSUPPORTED = Object\.freeze\(\[([^\]]*)\]\)/.exec(
    keywords,
  )?.[1];
  const names = [...(refused ?? '').matchAll(/'([^']+)'/g)].map(
    ([, name]) => name,
  );
  if (!same(names, ACCEPTED_LIMITS.keywords))
    problems.push(
      `${KEYWORDS} refuses the keywords ${names.join(', ') || '(not found)'}, and the accepted limit is ${ACCEPTED_LIMITS.keywords.join(', ')}`,
    );
  if (!same(Object.keys(pairs), Object.keys(ACCEPTED_LIMITS.pairs)))
    problems.push(
      `${PAIRS} lists ${Object.keys(pairs).join(', ')}, and the accepted limit is for ${Object.keys(ACCEPTED_LIMITS.pairs).join(', ')}`,
    );
  for (const [mode, { count, digest }] of Object.entries(
    ACCEPTED_LIMITS.pairs,
  )) {
    const lines = [...(pairs[mode] ?? [])].sort();
    const own = createHash('sha256').update(lines.join('\n')).digest('hex');
    if (lines.length !== count || own !== digest)
      problems.push(
        `${PAIRS} has ${lines.length} pairs of ${mode} (${own}), and these are not the ${count} accepted ones`,
      );
  }
  for (const name of new Set(Object.values(ACCEPTED_LIMITS.names).flat()))
    if (!page.includes(name))
      problems.push(`${ACCEPTED_LIMITS.page} does not name ${name}`);
  return problems;
}
/** What a pending proof waits for. */
const WAITS_FOR = /#83|#84|budgets of January/;
const GAP_STATES = ['partial', 'missing', 'pending', ACCEPTED];

// ------------------------------------------------------------ what the CI runs

const VERIFY = 'verify-pms.sh';
const TESTS = '.github/workflows/tests.yml';
/** Who starts each script. Its name has to be in the code of the starter. */
const STARTED_BY = {
  'tools/pms/host-pages.mjs': 'tools/pilot/qualify-host-pages.mjs',
  'tools/pms/host-contracts.mjs': 'tools/pms/host-pages.mjs',
  'tools/pilot/qualify-host-pages.mjs': 'tools/pilot/run-host-pages.js',
  'tools/pilot/run-host-pages.js': 'tools/pilot/run-pilot.sh',
  'tools/pilot/qualify-vitest.mjs': 'tools/pilot/run-pilot.sh',
  'tools/pilot/run-pilot.sh': VERIFY,
  'tools/pms/package-qualification.js': VERIFY,
  'tools/pms/qualify-engines.mjs': 'tools/pms/run-engines.mjs',
  'tools/pms/run-engines.mjs': '.github/workflows/browsers.yml',
  [VERIFY]: TESTS,
};
/** The step of `verify-pms.sh` that starts a script. */
const STEP = {
  'tools/pilot/run-pilot.sh': 'pilot',
  'tools/pms/package-qualification.js': 'package-qualification',
};

const MIGRATED = 'tests/core-evolution/migration/records';
const readMigrated = () => recordsProblems(path.join(REPO, MIGRATED));

/** The readers of the records that a proof may name by a key. */
const READERS = {
  [REGISTRY]: () => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [path.join(REPO, 'tests/core-evolution/validate.mjs')],
      { encoding: 'utf8' },
    );
    return status === 0 ? [] : [`${stdout}${stderr}`.trim()];
  },
  [`${MIGRATED}/ssr.v1.json`]: readMigrated,
  [`${MIGRATED}/svg-media.v1.json`]: readMigrated,
  'tests/core-evolution/migration/accounting.v1.json': accountingProblems,
  [`${DIRECTORY}/${AMENDMENTS}`]: (record) => amendmentProblems(record),
};

const once = (read) => {
  const known = new Map();
  return (key) => {
    if (!known.has(key)) known.set(key, read(key));
    return known.get(key);
  };
};
const exists = (file) => fs.existsSync(path.join(REPO, file));
const testsOf = once((file) =>
  declaredTests(fs.readFileSync(path.join(REPO, file), 'utf8')),
);

/** The code of a script or a workflow without its comments. */
const codeOf = once((file) => {
  const text = fs.readFileSync(path.join(REPO, file), 'utf8');
  if (!/\.m?js$/.test(file))
    return text
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
  const { comments } = require('@babel/parser').parse(text, {
    sourceType: 'unambiguous',
    plugins: ['jsx', 'flow'],
  });
  let code = '';
  let at = 0;
  for (const { start, end } of comments) {
    code += text.slice(at, start);
    at = end;
  }
  return code + text.slice(at);
});

const suites = once(
  () =>
    new Set([
      ...compilerSuites(REPO),
      ...DX_SUITES,
      WEBPACK_OWNER_SUITE,
      'packages/core/__tests__/core-test.js',
      ...fs
        .readdirSync(path.join(REPO, 'tools/pms/__tests__'))
        .filter((name) => name.endsWith('-test.js'))
        .map((name) => `tools/pms/__tests__/${name}`),
    ]),
);
const steps = new Set(Object.values(STEP_GROUPS).flat());

/** Why the CI does not run a file, or null. */
function notInCi(file) {
  // `node --test` of the static job names its suites one by one.
  if (suites().has(file) || codeOf(TESTS).includes(` ${file}`)) return null;
  const starter = STARTED_BY[file];
  if (starter == null) return `no job of the CI runs ${file}`;
  if (!codeOf(starter).includes(path.basename(file)))
    return `${starter} does not start ${file}`;
  const step = STEP[file];
  if (
    step != null &&
    !(steps.has(step) && codeOf(VERIFY).includes(`run_step "${step}"`))
  )
    return `no group of the CI has the step ${step}`;
  return starter.startsWith('.github/') ? null : notInCi(starter);
}

// ------------------------------------------------------------------- one proof

const valueAt = (record, key) =>
  key.split('.').reduce((value, name) => value?.[name], record);
const readerProblems = once((file) => READERS[file](readJson(file)));

function linkProblems({ file, test, key, text, proves }) {
  const kinds = [test, key, text].filter((one) => one != null);
  if (kinds.length !== 1 || typeof file !== 'string')
    return ['a proof names one file, and one test, key or text of it'];
  if (!exists(file)) return [`${file} does not exist`];
  const problems = [];
  if (!/^[A-Z`].*\.$/.test(proves ?? ''))
    problems.push(`${file}: a proof says in a sentence what it proves`);
  if (key != null) {
    if (READERS[file] == null) return [...problems, `${file} has no reader`];
    const value = valueAt(readJson(file), key);
    if (value == null || Object.keys(value).length === 0)
      problems.push(`${file} has nothing at ${key}`);
    return [
      ...problems,
      ...readerProblems(file).map((one) => `${file} is stale: ${one}`),
    ];
  }
  if (test != null) {
    const { tests, duplicates } = testsOf(file);
    if (!tests.has(test)) problems.push(`${file} has no test "${test}"`);
    else if (tests.get(test) != null)
      problems.push(`${file}: "${test}" does not run (${tests.get(test)})`);
    else if (duplicates.has(test))
      problems.push(`${file} has two tests "${test}"`);
  } else if (/__tests__|\.test\./.test(file)) {
    problems.push(`${file} is a suite: name a test`);
  } else if (!codeOf(file).includes(text)) {
    problems.push(`${file} has no code "${text}"`);
  }
  const left = notInCi(file);
  return left == null ? problems : [...problems, left];
}

// ----------------------------------------------------------------- the states

/** The state of a group of pairs. A pair without a meaning is left out. */
export function stateOf(cells) {
  const states = new Set(cells.filter((state) => state !== 'without'));
  if (states.size === 0) return null;
  if (states.size === 1) return [...states][0];
  states.delete('proved');
  const [one] = states;
  return states.size === 1 && ['pending', ACCEPTED].includes(one)
    ? one
    : 'partial';
}

const same = (a, b) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** The state of each pair, by `set class`, and what is wrong with the record. */
function cellsOf(record, sets, classes) {
  const problems = [];
  const proved = new Set();
  const others = new Map();
  const pairs = (row) => {
    for (const set of row.sets ?? [])
      if (!sets.includes(set)) problems.push(`no planned set is ${set}`);
    for (const one of row.classes ?? [])
      if (!classes.includes(one)) problems.push(`no planned class is ${one}`);
    if (!(row.sets?.length > 0 && row.classes?.length > 0))
      problems.push('a row without a set or without a class');
    return (row.sets ?? []).flatMap((set) =>
      (row.classes ?? []).map((one) => `${set} ${one}`),
    );
  };
  for (const proof of record.proofs)
    for (const pair of pairs(proof)) proved.add(pair);
  const other = (row, state) => {
    for (const pair of pairs(row)) {
      if (others.has(pair)) problems.push(`${pair} has two states`);
      others.set(pair, state);
    }
  };
  for (const gap of record.gaps) {
    if (!GAP_STATES.includes(gap.state))
      problems.push(`${gap.state} is no state of a gap`);
    if (!/^[A-Z`#].*\.$/.test(gap.missing ?? ''))
      problems.push('a gap says in a sentence what is missing');
    if (gap.state === 'pending' && !WAITS_FOR.test(gap.missing))
      problems.push('a pending gap names #83, #84 or the budgets of January');
    other(gap, gap.state);
  }
  for (const row of record.without) {
    if (!row.why) problems.push('a pair without a meaning has a reason');
    other(row, 'without');
  }
  const cells = new Map();
  for (const set of sets)
    for (const one of classes) {
      const pair = `${set} ${one}`;
      const state = others.get(pair);
      if (proved.has(pair) && ['missing', 'without'].includes(state))
        problems.push(`${pair} has a proof and is ${state}`);
      if (!proved.has(pair) && state === 'partial')
        problems.push(`${pair} is partial and has no proof`);
      if (!proved.has(pair) && state == null)
        problems.push(`${pair} has no state: link a proof or name the gap`);
      cells.set(pair, state ?? 'proved');
    }
  return { cells, problems };
}

function capabilityProblems(record, planned, properties) {
  const { id, proofRecord } = planned;
  const slugs = proofRecord.fixtureSets.map((set) =>
    set.replace(`CE-FX-${id}-`, ''),
  );
  const classes = proofRecord.evidenceClasses;
  if (
    record.kind !== 'core-evolution-capability-proof' ||
    record.id !== proofRecord.id ||
    record.capability !== id
  )
    return ['another record'];
  if (
    !same(Object.keys(record.sets), slugs) ||
    !same(Object.keys(record.classes), classes)
  )
    return ['every planned set and class has a state, and no other'];
  const deferredSets = DEFERRED_CAPABILITIES.includes(id)
    ? slugs
    : (DEFERRED_SETS[id] ?? []);
  const problems = [];
  const open = slugs.filter((set) => !deferredSets.includes(set));
  const { cells, problems: wrong } = cellsOf(record, open, classes);
  problems.push(...wrong, ...record.proofs.flatMap(linkProblems));
  const limits = [...cells].filter(([, state]) => state === ACCEPTED);
  const accepted = ACCEPTED_LIMITS.cells[id] ?? [];
  if (
    !same(
      limits.map(([pair]) => pair),
      accepted,
    )
  )
    problems.push('the accepted limits are not those of the scope decision');
  for (const { missing } of record.gaps.filter((one) => one.state === ACCEPTED))
    for (const name of [
      ...(ACCEPTED_LIMITS.names[id] ?? []),
      `Accepted by the scope decision of ${ACCEPTED_LIMITS.decision} (${ACCEPTED_LIMITS.issue})`,
    ])
      if (!missing.includes(name))
        problems.push(`the accepted limit does not say ${name}`);
  if ((record.deferred == null) !== (deferredSets.length === 0))
    problems.push(`only what the scope decision defers is ${DEFERRED}`);
  const expected = {
    sets: Object.fromEntries(
      slugs.map((set) => [
        set,
        deferredSets.includes(set)
          ? DEFERRED
          : stateOf(classes.map((one) => cells.get(`${set} ${one}`))),
      ]),
    ),
    classes: Object.fromEntries(
      classes.map((one) => [
        one,
        open.length === 0
          ? DEFERRED
          : stateOf(open.map((set) => cells.get(`${set} ${one}`))),
      ]),
    ),
  };
  for (const part of ['sets', 'classes'])
    for (const [name, state] of Object.entries(expected[part]))
      if (record[part][name] !== state)
        problems.push(
          `${name} is "${record[part][name]}", and its proofs give "${state}"`,
        );
  const own = (list) =>
    list.filter((one) => one.capability === id).map(({ name }) => name);
  const names = {
    notAdmitted: own(properties.notAdmitted),
    withoutBrowserProof: own(properties.withoutBrowserProof),
  };
  const lacks = names.notAdmitted.length + names.withoutBrowserProof.length > 0;
  if (
    JSON.stringify(record.properties ?? null) !==
    JSON.stringify(lacks ? names : null)
  )
    problems.push(
      'the properties that lack something are not those of the list',
    );
  const leftOut = names.notAdmitted.filter((name) =>
    LEFT_OUT.properties.includes(name),
  );
  if (
    (record.leftOut ?? null) !==
    (leftOut.length > 0 ? leftOutText(leftOut) : null)
  )
    problems.push('what the scope decision leaves out is not what it names');
  if (!same(record.amended ?? [], id === AMENDED.capability ? AMENDED.ids : []))
    problems.push('what is amended is not what the decision names');
  const isOpen =
    names.notAdmitted.length > leftOut.length ||
    names.withoutBrowserProof.length > 0;
  const state =
    open.length === 0
      ? DEFERRED
      : stateOf([
          // The decision accepts a limit: it is counted, not proved.
          ...[...cells.values()].map((one) =>
            one === ACCEPTED ? 'proved' : one,
          ),
          ...(isOpen ? ['partial'] : []),
        ]);
  if (record.state !== state)
    problems.push(
      `the state is "${record.state}", and it has to be "${state}"`,
    );
  return problems;
}

function requestProblems(record, planned) {
  if (record.request !== planned.request) return ['another request'];
  const problems = record.proofs.flatMap(linkProblems);
  const classes = [
    ...new Set(
      [...record.proofs, ...record.gaps].flatMap((one) => one.classes),
    ),
  ].sort();
  const give = (row) => ({ ...row, sets: ['request'] });
  if (record.gaps.some((one) => one.state === ACCEPTED))
    problems.push('the scope decision accepts no limit of a request');
  const { cells, problems: wrong } = cellsOf(
    {
      proofs: record.proofs.map(give),
      gaps: record.gaps.map(give),
      without: [],
    },
    ['request'],
    classes,
  );
  problems.push(...wrong);
  const state = stateOf([...cells.values()]);
  if (record.state !== state)
    problems.push(
      `the state is "${record.state}", and it has to be "${state}"`,
    );
  return problems;
}

// ---------------------------------------------------------------------- all

export function proofProblems(directory = path.join(REPO, DIRECTORY)) {
  const registry = readJson(REGISTRY);
  const problems = [];
  const read = (name) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
    } catch (error) {
      problems.push(`${name}: ${error.message}`);
      return null;
    }
  };
  const add = (name, found) =>
    problems.push(...found.map((one) => `${name}: ${one}`));

  const properties = read(PROPERTIES);
  if (properties == null) return problems;
  add(PROPERTIES, propertyProblems(properties, registry));

  const amendments = read(AMENDMENTS);
  if (amendments == null) return problems;
  add(AMENDMENTS, amendmentProblems(amendments));

  problems.push(...limitProblems());

  const records = [];
  for (const planned of registry.capabilities) {
    const name = `${planned.id}.json`;
    const record = read(name);
    if (record == null) continue;
    records.push(record);
    add(name, capabilityProblems(record, planned, properties));
  }
  const requests = read('requests.json');
  if (requests != null) {
    const ids = registry.requestCases.map(({ id }) => id);
    if (!same(Object.keys(requests.requests), ids))
      add('requests.json', ['not every request case, once']);
    else
      for (const planned of registry.requestCases)
        add(
          `requests.json ${planned.id}`,
          requestProblems(requests.requests[planned.id], planned),
        );
  }
  const known = [
    PROPERTIES,
    AMENDMENTS,
    'requests.json',
    ...registry.capabilities.map(({ id }) => `${id}.json`),
  ];
  for (const name of fs.readdirSync(directory))
    if (name.endsWith('.json') && !known.includes(name))
      problems.push(`${name} is no planned record`);
  if (
    problems.length === 0 &&
    fs.readFileSync(path.join(REPO, PAGE), 'utf8') !==
      pageOf({ registry, records, requests, properties, amendments })
  )
    problems.push(`${PAGE} is not the one of the records: run page.mjs`);
  return problems;
}

function propertyProblems(committed, registry) {
  const derived = deriveProperties(committed.browser, registry);
  const problems = Object.keys(derived)
    .filter(
      (part) =>
        JSON.stringify(committed[part]) !== JSON.stringify(derived[part]),
    )
    .map(
      (part) => `${part} is not what the catalogue gives: run properties.mjs`,
    );
  const refused = new Set(derived.notAdmitted.map(({ name }) => name));
  for (const name of LEFT_OUT.properties)
    if (!refused.has(name))
      problems.push(`${name} is left out, and the catalogue admits it`);
  const page = fs.readFileSync(path.join(REPO, LEFT_OUT.page), 'utf8');
  for (const name of LEFT_OUT.properties)
    if (!page.includes(`\`${name}\``))
      problems.push(`${LEFT_OUT.page} does not name ${name}`);
  for (const { file, test } of Object.values(committed.browser.suites))
    problems.push(...linkProblems({ file, test, proves: 'A test.' }));
  return problems;
}

if (isMain(import.meta.url)) {
  const [directory, ...others] = process.argv.slice(2);
  const print = (problems, prefix = '') => {
    for (const problem of problems) console.error(`${prefix}${problem}`);
    if (problems.length > 0) process.exitCode = 1;
  };
  if (others.length === 0) print(proofProblems(directory));
  else
    for (const one of [directory, ...others])
      print(proofProblems(one), `${path.basename(one)}: `);
}
