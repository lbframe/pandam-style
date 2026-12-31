/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#606): the expectations of the frozen corpus that the design
// contradicts. The corpus keeps its bytes. `amendments.v1.json` has the new
// expectation of each one, and it is as strict as an oracle: these diagnostics,
// or these rules, and no other.
//
// `amendmentProblems` compares it with the corpus and with the records of the
// migrated pages. `measureAmendments` compiles the pages with the built
// compiler, for what these records do not hold.
//
//   node tests/core-evolution/proofs/amendments.mjs \
//     [<amendments> [<directory of the migration records>]]

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileFunction } from 'node:vm';

import { isMain } from '../../../tools/pms/is-main.mjs';
import { applyEdits, here, MEDIA } from '../migration/build.mjs';
import { corpus, fixtureOf } from '../migration/check-record.mjs';
import {
  cellsOf,
  PAGES,
  WEB_EDITS,
  WITHOUT_MARK,
} from '../migration/pages.mjs';
import { readJson, REPO } from './catalogue.mjs';

const DIRECTORY = 'tests/core-evolution/proofs';
export const AMENDMENTS = 'amendments.v1.json';
/** The decision of #606 names these assertions. Nothing else is amended. */
export const AMENDED = Object.freeze({
  capability: 'CAP-45',
  decision: '2026-12-31',
  issue: '#606',
  ids: Object.freeze(['FORMS-V1', 'NOTICES-V1', 'CONTENT-V1', 'SSR-C1']),
});

const require = createRequire(import.meta.url);
const MIGRATED = path.join(here, 'records');
const CORPUS = 'tests/core-evolution/corpus/corpus.v1.json';
const ACCOUNTING = 'tests/core-evolution/migration/accounting.v1.json';
const PROFILE = 'pandamstyle:default@1';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** The line that a migrated page prints for one amended diagnostic. */
const messageOf = ({ severity, code, feature, engines, profile, fallback }) =>
  `${severity} ${code}: Optional enhancement ${feature} is not native on ${engines.join(', ')} in ${profile}; fallback "${fallback}" applies there.`;

// The part of an amendment that each kind of object may have, and nothing else.
const FIELDS = {
  record: 'schemaVersion kind capability decision issue corpus amendments',
  amendment: 'id fixture oracle was now why evidence',
  evidence: 'record lacks',
  vocabulary: 'diagnostics',
  diagnostic:
    'severity code feature property value conditions place engines profile fallback',
  place: 'owner file line text',
  stylesheet: 'document stylesheet rules states cost',
  rule: 'id css',
  cost: 'of bytes gzip',
};
const fieldProblems = (kind, value) => {
  const fields = FIELDS[kind].split(' ');
  const own = value !== null && typeof value === 'object' ? value : {};
  return [
    ...Object.keys(own)
      .filter((key) => !fields.includes(key))
      .map((key) => `${key} is no part of the ${kind}`),
    ...fields
      .filter((key) => own[key] == null || own[key] === '')
      .map((key) => `the ${kind} has no ${key}`),
  ];
};
const twice = (list, name) =>
  list
    .filter((one, i) => list.indexOf(one) !== i)
    .map((one) => `a ${name} twice: ${one}`);

const difference = (wanted, found, name) => [
  ...twice(wanted, name),
  ...found
    .filter((one) => !wanted.includes(one))
    .map((one) => `another ${name}: ${one}`),
  ...wanted
    .filter((one) => !found.includes(one))
    .map((one) => `a missing ${name}: ${one}`),
];
const failingOf = (row) =>
  row.results.filter(({ ok }) => !ok).map(({ kind }) => kind);

// ------------------------------------------------------- the committed records

function vocabularyProblems({ now }, row) {
  const problems = fieldProblems('vocabulary', now);
  if (!(now.diagnostics?.length > 0))
    return [...problems, 'the new expectation is a list of diagnostics'];
  for (const one of now.diagnostics)
    problems.push(
      ...fieldProblems('diagnostic', one),
      ...fieldProblems('place', one.place),
    );
  if (problems.length > 0) return problems;
  if (!same(failingOf(row), ['accepted']))
    problems.push('the record fails for something else than a diagnostic');
  const { diagnostics } = row.results.find(
    ({ kind }) => kind === 'accepted',
  ).measured;
  const wanted = now.diagnostics.map(messageOf);
  problems.push(...difference(wanted, diagnostics, 'diagnostic'));
  for (const { place } of now.diagnostics)
    if (lineOf(place) !== place.text)
      problems.push(`${place.file}:${place.line} is not "${place.text}"`);
  return problems;
}

function lineOf({ file, line }) {
  const at = path.join(here, file);
  if (!fs.existsSync(at)) return null;
  return fs.readFileSync(at, 'utf8').split('\n')[line - 1]?.trim();
}

function stylesheetProblems({ now }, row, spec, profile) {
  const { document, stylesheet, rules, states, cost } = now;
  const problems = [
    ...fieldProblems('stylesheet', now),
    ...fieldProblems('cost', cost),
    ...(rules ?? []).flatMap((one) => fieldProblems('rule', one)),
  ];
  if (problems.length > 0) return problems;
  if (!same(failingOf(row), ['routeRulesOnlyInRoute']))
    problems.push(
      'the record fails for something else than the place of the rules',
    );
  const loaded = profile.loads
    .find((one) => one.document === document)
    ?.migrated.filter(({ kind }) => kind === 'stylesheet')
    .map(({ address }) => address);
  if (!same(loaded, [stylesheet]))
    problems.push(
      `${document} loads ${loaded?.join(', ')}, not ${stylesheet} alone`,
    );
  // The accounting has the emitted CSS of each declaration of the stylesheet.
  const own = readJson(ACCOUNTING)
    .pages.find(({ fixture }) => fixture === spec.fixture)
    .rows.filter(({ id }) => id.startsWith(`${spec.fixture}:route#`))
    .map(({ id, css }) => ({ id: id.split(':')[1], css }));
  problems.push(
    ...difference(
      rules.map((one) => JSON.stringify(one)),
      own.map((one) => JSON.stringify(one)),
      'rule',
    ),
  );
  const cells = cellsOf(spec, fixtureOf(spec)).filter(
    ({ show }) => show === document,
  );
  const nameOf = ({ viewport, state }) => `${viewport} ${state}`;
  problems.push(...difference(states, cells.map(nameOf), 'state'));
  const measured = profile.states.filter(({ show }) => show === document);
  if (!same(measured.map(nameOf), cells.map(nameOf)))
    problems.push(`the record has not each state of ${document}, once`);
  for (const cell of measured)
    if (
      cell.structure !== 'same' ||
      cell.elements === 0 ||
      cell.styles !== 0 ||
      cell.pixels !== 0 ||
      cell.boxes.length > 0
    )
      problems.push(`${document} is not its reference: ${nameOf(cell)}`);
  return problems;
}

/** Why the amendments are not those of the corpus and of the records. */
export function amendmentProblems(record, records = MIGRATED) {
  if (
    record.kind !== 'core-evolution-corpus-amendments' ||
    record.schemaVersion !== 1 ||
    record.capability !== AMENDED.capability ||
    record.decision !== AMENDED.decision ||
    record.issue !== AMENDED.issue
  )
    return ['another record'];
  const ids = record.amendments.map(({ id }) => id);
  const problems = fieldProblems('record', record);
  if (record.corpus !== CORPUS)
    problems.push(`${record.corpus} is not the corpus`);
  problems.push(
    ...ids
      .filter((id) => !AMENDED.ids.includes(id))
      .map((id) => `${id} is not on the list of ${AMENDED.issue}`),
  );
  if (new Set(ids).size !== ids.length) problems.push('an amendment twice');
  for (const id of AMENDED.ids)
    if (!ids.includes(id)) problems.push(`${id} has no amendment`);
  for (const amendment of record.amendments) {
    const { id, fixture, oracle, was, now, evidence } = amendment;
    const add = (found) =>
      problems.push(...found.map((one) => `${id}: ${one}`));
    const planned = corpus.fixtures
      .find((one) => one.id === fixture)
      ?.assertions.find((one) => one.id === id);
    const spec = PAGES.find((one) => one.fixture === fixture);
    if (planned == null || spec == null) {
      add([`${fixture} has no such assertion`]);
      continue;
    }
    if (planned.oracle !== oracle || !same(planned.expect, was))
      add(['the old expectation is not the one of the corpus']);
    add([
      ...fieldProblems('amendment', amendment),
      ...fieldProblems('evidence', evidence),
    ]);
    const own = `tests/core-evolution/migration/records/${spec.page}.v1.json`;
    if (evidence?.record !== own)
      add([`the evidence is ${own}, not ${evidence?.record}`]);
    const [profile] = json(path.join(records, `${spec.page}.v1.json`)).profiles;
    const row = profile.assertions.find((one) => one.id === id);
    if (row.status !== 'fail') {
      add(['the record passes it: there is nothing to amend']);
      continue;
    }
    add(
      oracle === 'ORC-VOCAB'
        ? vocabularyProblems({ now }, row)
        : stylesheetProblems({ now }, row, spec, profile),
    );
  }
  // What fails and has no amendment stays a gap that nobody names.
  for (const { page } of PAGES) {
    const { summary } = json(path.join(records, `${page}.v1.json`));
    for (const id of summary.flatMap(({ failing }) => failing))
      if (!AMENDED.ids.includes(id))
        problems.push(`${id} fails, and is not amended`);
  }
  return problems;
}

// ---------------------------------------------------------- the built compiler

const MODULES = {
  forms: ['Forms'],
  notices: ['Notices'],
  content: ['Content'],
  ssr: ['Ssr', 'SsrSettings'],
};

/** One page alone with the definition of the web build, compiled once. */
async function compile(
  compiler,
  page,
  edits = [],
  enhancements = null,
  read = null,
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-ce152-page-'));
  let session;
  try {
    for (const name of [
      'design.pages.js',
      'design.pandamstyle.config.js',
      'package.json',
      'src',
    ])
      fs.cpSync(path.join(here, name), path.join(root, name), {
        recursive: true,
      });
    fs.mkdirSync(path.join(root, 'public'));
    fs.copyFileSync(MEDIA, path.join(root, 'public/media.svg'));
    fs.symlinkSync(
      path.join(REPO, 'node_modules'),
      path.join(root, 'node_modules'),
    );
    for (const { file, line, from, to } of edits) {
      const target = path.join(root, file);
      const lines = fs.readFileSync(target, 'utf8').split('\n');
      lines[line - 1] = lines[line - 1].replace(from, () => to);
      fs.writeFileSync(target, lines.join('\n'));
    }
    applyEdits(root, [...WEB_EDITS, ...(page === 'forms' ? [] : WITHOUT_MARK)]);
    const kept = ['ds', 'Document', ...MODULES[page]];
    for (const file of fs.readdirSync(path.join(root, 'src')))
      if (!kept.includes(path.parse(file).name))
        fs.rmSync(path.join(root, 'src', file));
    const { default: definition } = await import(
      pathToFileURL(path.join(root, 'design.pandamstyle.config.js')).href
    );
    session = compiler.createProjectSession({
      rootDir: root,
      definition:
        enhancements == null ? definition : { ...definition, enhancements },
      roots: ['./src'],
      outDir: './.pandamstyle',
      targets: { profiles: [PROFILE] },
    });
    const { revision } = await session.initialize();
    const { ok, diagnostics } = await session.validate(revision);
    if (ok) await session.compile(revision);
    return {
      diagnostics: diagnostics.map((one) => ({
        ...one,
        file:
          one.location?.file == null
            ? null
            : path
                .relative(
                  fs.realpathSync(root),
                  fs.realpathSync(one.location.file),
                )
                .split(path.sep)
                .join('/'),
      })),
      css: ok
        ? fs.readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8')
        : null,
      own: ok ? await read?.({ root, session, revision }) : null,
    };
  } finally {
    await session?.close();
    fs.rmSync(root, { recursive: true });
  }
}

const variablesOf = (css) =>
  new Map(
    [...css.matchAll(/(--x[0-9a-z]+):([^;{}]*)/g)].map(([, name, value]) => [
      name,
      value,
    ]),
  );
const resolved = (value, variables) =>
  value.replace(/var\((--x[0-9a-z]+)\)/g, (_, name) => variables.get(name));

/**
 * What the compiler says of a page alone. The warning of an optional value has
 * no place: without its policy the same value is refused where it is written,
 * which gives the property, the value, the conditions and the owner.
 */
async function measuredDiagnostics(compiler, page) {
  const { diagnostics, css } = await compile(compiler, page);
  const { diagnostics: refused } = await compile(compiler, page, [], []);
  const variables = css == null ? new Map() : variablesOf(css);
  const located = refused.map(({ code, context, file }) => ({
    feature: context.feature,
    // The name of the property that holds a token is a hash.
    property: context.property?.startsWith('--')
      ? /token\([\w.-]+\)/.exec(context.feature)?.[0]
      : context.property,
    value: resolved(String(context.value), variables),
    conditions: context.conditions,
    owner: context.owner,
    file,
    engines: context.engines?.map(({ engine }) => engine),
    once:
      code === 'PMS_TARGET_CAPABILITY_INCOMPATIBLE' &&
      context.occurrencesInFile === 1,
  }));
  return { diagnostics, located };
}

const warned = ({ severity, code, context }) => ({
  severity,
  code,
  feature: context.feature,
  engines: context.engines?.map(({ engine }) => engine),
  profile: context.profile,
  fallback: context.fallback?.kind,
});
const lines = (list) => list.map((one) => JSON.stringify(one));

async function measuredVocabulary(compiler, page, wanted) {
  const { diagnostics, located } = await measuredDiagnostics(compiler, page);
  const problems = [
    ...difference(
      lines(
        wanted.map(
          ({ severity, code, feature, engines, profile, fallback }) => ({
            severity,
            code,
            feature,
            engines,
            profile,
            fallback,
          }),
        ),
      ),
      lines(diagnostics.map(warned)),
      'diagnostic',
    ),
    ...difference(
      lines(
        wanted.map(
          ({ feature, property, value, conditions, place, engines }) => ({
            feature,
            property,
            value,
            conditions,
            owner: place.owner,
            // The compiler names no file for a token of the design system.
            file: place.owner === 'page' ? place.file : null,
            engines,
            once: true,
          }),
        ),
      ),
      lines(located),
      'place',
    ),
  ];
  // The line is the place when the diagnostic goes with it, and no other does.
  for (const { feature, value, place } of wanted) {
    const without = await compile(compiler, page, [
      place.owner === 'page'
        ? { ...place, from: place.text, to: '' }
        : { ...place, from: `'${value}'`, to: "'CanvasText'" },
    ]);
    problems.push(
      ...difference(
        wanted.map((one) => one.feature).filter((one) => one !== feature),
        without.diagnostics.map(
          ({ context, message }) => context?.feature ?? message,
        ),
        `diagnostic without ${place.file}:${place.line}`,
      ),
    );
  }
  return problems;
}

/** `[class, .x | property | value]` of each rule: a name is a hash. */
function rulesOf(css) {
  const variables = variablesOf(css);
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(
    ([, selector, body]) =>
      body
        .split(';')
        .filter((one) => one.includes(':'))
        .map((one) => {
          const at = one.indexOf(':');
          return [
            /\.(x[0-9a-z]+)/.exec(selector)?.[1],
            [
              selector
                .trim()
                .replaceAll(':not(#\\#)', '')
                .replace(/(\.x[0-9a-z]+)\1*/g, '.x'),
              one.slice(0, at).trim(),
              resolved(one.slice(at + 1), variables).replace(/\s/g, ''),
            ].join(' | '),
          ];
        }),
  );
}
/** The same of a line of the accounting: `.x { top: var(--x) /* 0 *\/ }`. */
function accountedRule(text) {
  const [, selector, property, raw, value] =
    /^(.+?) \{ ([\w-]+): (.*?)(?: \/\* (.*) \*\/)? \}$/.exec(text);
  return [selector, property, (value ?? raw).replace(/\s/g, '')].join(' | ');
}

/** The elements of the body of a document in their order, with their classes. */
const elementsOf = (html) =>
  [
    ...html
      .slice(html.indexOf('<body'))
      .matchAll(/<([a-z][\w-]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g),
  ].map(([, tag, attributes]) => ({
    tag,
    classes: (/ class="([^"]*)"/.exec(attributes)?.[1] ?? '').split(' '),
  }));

/** The second route as the server of the `ssr` page writes it. */
async function renderedRoute({ root, session, revision }) {
  const { outputFiles } = await require('esbuild').build({
    stdin: {
      contents: `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SsrApp } from './src/Ssr.jsx';
import { route } from './src/SsrSettings.jsx';
export const html = renderToStaticMarkup(
  createElement(SsrApp, { ...route, path: '/settings' }),
);`,
      resolveDir: root,
    },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['react', 'react-dom', 'react/jsx-runtime'],
    write: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'compiled-modules',
        setup: ({ onLoad }) =>
          onLoad({ filter: /[\\/]src[\\/]\w+\.jsx$/ }, async (args) => ({
            contents: (
              await session.readArtifact(
                revision,
                `src/${path.basename(args.path)}`,
              )
            ).javascript,
            loader: 'js',
          })),
      },
    ],
  });
  const module = { exports: {} };
  compileFunction(outputFiles[0].text, ['module', 'exports', 'require'])(
    module,
    module.exports,
    require,
  );
  return elementsOf(module.exports.html);
}

/** The class that a line of a reference stylesheet declares something for. */
function selectorAt(css, line) {
  const above = css.split('\n').slice(0, line).reverse();
  return above.map((text) => /^\.([\w-]+) \{$/.exec(text)?.[1]).find(Boolean);
}

/**
 * Each declaration of the second route, on each element that its rule selects
 * in the reference: the same element of the compiled page has a class with it.
 * An equal rule that another element uses does not count.
 */
async function measuredStylesheet(compiler, spec, { document, rules }, edits) {
  const { diagnostics, css, own } = await compile(
    compiler,
    spec.page,
    edits,
    null,
    renderedRoute,
  );
  const problems = diagnostics.map(({ message }) => message);
  if (css == null) return problems;
  const { inputs } = fixtureOf(spec);
  const textOf = (name) =>
    fs.readFileSync(
      path.join(REPO, inputs.find((one) => one.path.endsWith(name)).path),
      'utf8',
    );
  const reference = elementsOf(textOf(`/${document}`));
  if (
    !same(
      own.map(({ tag }) => tag),
      reference.map(({ tag }) => tag),
    )
  )
    return [...problems, `${document} has other elements than its reference`];
  const route = textOf('/route.css');
  const lines = new Map(
    readJson(ACCOUNTING)
      .pages.find(({ fixture }) => fixture === spec.fixture)
      .rows.map(({ id, line }) => [id, line]),
  );
  const emitted = rulesOf(css);
  for (const { id, css: declared } of rules) {
    const name = selectorAt(route, lines.get(`${spec.fixture}:${id}`));
    const places = reference.flatMap(({ classes }, i) =>
      classes.includes(name) ? [i] : [],
    );
    if (places.length === 0) problems.push(`no element has ${id}`);
    for (const i of places) {
      const given = new Set(
        emitted
          .filter(([className]) => own[i].classes.includes(className))
          .map(([, rule]) => rule),
      );
      for (const one of declared)
        if (!given.has(accountedRule(one)))
          problems.push(`<${own[i].tag}> .${name} has not ${id}: ${one}`);
    }
  }
  return problems;
}

/**
 * What the built compiler does otherwise than the amendments say. `edits`
 * change a line of the pages first: a test removes what must be missed.
 */
export async function measureAmendments(record, edits = []) {
  const compiler = await import(
    pathToFileURL(path.join(REPO, 'packages/compiler/lib/index.mjs')).href
  );
  const problems = [];
  for (const { id, fixture, now } of record.amendments) {
    const spec = PAGES.find((one) => one.fixture === fixture);
    const found =
      now.diagnostics == null
        ? await measuredStylesheet(compiler, spec, now, edits)
        : await measuredVocabulary(compiler, spec.page, now.diagnostics);
    problems.push(...found.map((one) => `${id}: ${one}`));
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const [file, records] = process.argv.slice(2);
  const record = json(file ?? path.join(REPO, DIRECTORY, AMENDMENTS));
  measureAmendments(record).then((measured) => {
    const problems = [...amendmentProblems(record, records), ...measured];
    for (const problem of problems) console.error(problem);
    process.exitCode = problems.length > 0 ? 1 : 0;
  });
}
