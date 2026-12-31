/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.0: what the built compiler can express of the two calibrated designs.
//
// The Alpha 1 classification (classify.mjs) asks a pinned policy module a
// question. This one compiles: each distinct declaration is written in every
// way that expressions.mjs proposes, the compiler emits CSS, and the first way
// whose CSS equals the design counts. See "Effective classification" in the
// README for the results, the rules and the limits.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO, tally } from './classify.mjs';
import {
  compareCss,
  customProperties,
  emittedDeclarations,
} from './css-equality.mjs';
import { sha256 } from './declarations.mjs';
import { PLACEHOLDER_SOURCE } from './digest.mjs';
import { camelKey, candidatesOf } from './expressions.mjs';

export const EFFECTIVE =
  'tests/core-evolution/corpus/calibration/effective.v1.json';
export const COMPILER_BUNDLE = '.pms-test-support/compiler-inspection.cjs';
export const RESULTS = Object.freeze([
  'default',
  'token',
  'approval',
  'composite',
  'resource',
  'rewrite',
  'none',
]);
export const NO_TICKET = 'no-ticket';

/** The compiler that `yarn build` made, with its private policy functions. */
export function loadCompiler() {
  const file = path.join(REPO, COMPILER_BUNDLE);
  if (!fs.existsSync(file))
    throw new Error(`${COMPILER_BUNDLE} is missing: run \`yarn build\` first`);
  return createRequire(import.meta.url)(file);
}

// ---------------------------------------------------------------------------
// Why a declaration has no expression. `invalid-input` is CSS that no browser
// applies. `refused` has the recorded decision that refuses it. A `none` that no
// entry names is a gap of the compiler, and the record is then refused.

const FOCUS = 'docs/research/ce-05.1-design-note.md, point 4';
const TOUCH =
  'CE-FX-PROP-webkit-tap-highlight-color (disposition-only); docs/research/ce-05.3-design-note.md, point 7';
export const DISPOSITIONS = [
  {
    when: (c) => c.important === true,
    reason: 'important',
    disposition: 'refused',
    decision: 'docs/research/ce-07.3-design-note.md, "!important"',
  },
  {
    // The variable is in no stylesheet of the input.
    when: (c) => c.property === 'background' && c.value === 'var(--surface)',
    reason: 'undefined-custom-property',
    disposition: 'invalid-input',
  },
  {
    when: (c) =>
      c.property === 'direction' && !['ltr', 'rtl'].includes(c.value),
    reason: 'invalid-css',
    disposition: 'invalid-input',
    decision: 'SF-03',
  },
  {
    when: (c) => c.property === 'outline' && c.value === 'none',
    reason: 'focus-ring-kept',
    disposition: 'refused',
    decision: FOCUS,
    owner: '#520',
  },
  {
    when: (c) => c.property === '-webkit-tap-highlight-color',
    reason: 'vendor-property',
    disposition: 'refused',
    decision: TOUCH,
    owner: '#520',
  },
];
export const GAP = 'compiler-gap';

const dispositionOf = (item) => {
  const { reason, disposition, decision, owner } =
    DISPOSITIONS.find(({ when }) => when(item)) ?? {};
  return {
    reason: reason ?? null,
    disposition: disposition ?? GAP,
    ...(decision ? { decision } : {}),
    // The ticket that settled what a project writes instead.
    ...(owner ? { owner } : {}),
  };
};

// What a documented lowering or rewrite may differ in. `missing` longhands must
// be initial in the design, and unknown to the compiler: nothing can set them.
const RULES = {
  'prefixed-form-written-by-compiler': { added: ['user-select'] },
  'inherited-font-as-longhands': {
    missing: ['font-language-override', 'font-variant-emoji'],
  },
  // Not the same CSS: the same rendering, for a box out of flow. The browser
  // run of tests/core-evolution/migration/accounting.mjs proves it.
  'empty-clip-as-clip-path': {
    design: { property: 'clip-path', value: 'inset(50%)' },
    needs: (item) => item.outOfFlow,
  },
};
// Longhands that the compiler writes beside a value, whatever the page asks:
// the declarations an ellipsis needs, and the prefixed form of `user-select`.
const WRITTEN_BESIDE = {
  'text-overflow': ['overflow', 'white-space'],
  'user-select': ['-webkit-user-select'],
};

// ---------------------------------------------------------------------------
// Cases: the distinct declarations of the Alpha 1 denominator.

const PLACEHOLDER = new RegExp(PLACEHOLDER_SOURCE, 'g');

// The value with each `var()` replaced by what the same stylesheet declares.
function withVariables(value, variables) {
  let undefinedVariable = false;
  let css = value;
  const replace = (_, name) => {
    if (!variables.has(name)) undefinedVariable = true;
    return variables.get(name) ?? 'undefined';
  };
  for (let depth = 0; depth < 8 && css.includes('var(--'); depth += 1)
    css = css.replace(/var\((--[\w-]+)\)/g, replace);
  return { css, undefinedVariable };
}

function casesOf(sets) {
  const cases = new Map();
  for (const set of sets) {
    const variables = new Map(
      set.declarations
        .filter((d) => d.property.startsWith('--'))
        .map((d) => [d.property, d.value]),
    );
    let position = null;
    for (const d of set.declarations) {
      if (d.property === 'position') position = d;
      if (d.denominator !== 'alpha1-baseline') continue;
      const resolved = withVariables(d.value, variables);
      const { undefinedVariable } = resolved;
      let { css } = resolved;
      // A redacted string stands for a name that only its owner knows.
      const redacted = [...new Set(css.match(PLACEHOLDER) ?? [])];
      for (const [i, text] of redacted.entries())
        css = css.replaceAll(text, `redacted ${i + 1}`);
      const item = {
        property: d.property,
        value: d.value,
        important: d.important === true,
        descriptor: d.context.descriptor ?? null,
      };
      const key = JSON.stringify([...Object.values(item), css]);
      if (!cases.has(key))
        cases.set(key, {
          ...item,
          css,
          undefinedVariable,
          outOfFlow: true,
          count: {},
        });
      // A set keeps the order of the declarations, not their rules: the last
      // `position` under the same conditions is the one of a `clip`.
      cases.get(key).outOfFlow &&=
        /^(?:absolute|fixed)$/.test(position?.value) &&
        JSON.stringify(position.context) === JSON.stringify(d.context);
      const { count } = cases.get(key);
      count[set.inputId] = (count[set.inputId] ?? 0) + 1;
    }
  }
  return [...cases.values()].sort((a, b) =>
    a.property < b.property ? -1 : a.property > b.property ? 1 : 0,
  );
}

// ---------------------------------------------------------------------------
// Three design systems hold every token and resource. The first approves
// nothing, so what it compiles needs no approval. The second approves all that
// a candidate asks for, beside the defaults. The third declares Electron and
// approves the properties that only Electron has.

const ELECTRON = 'pandamstyle:electron@1';
const forElectron = (compiler, { approve }) =>
  Object.keys(approve).some(
    (key) => compiler.descriptorOf(key).status === 'platform',
  );

function createVocabulary(compiler) {
  const tokens = {};
  const resources = {};
  const named = new Map();
  const nameOf = (space, value) => {
    const key = `${space} ${JSON.stringify(value)}`;
    if (!named.has(key)) named.set(key, `n${named.size}`);
    return named.get(key);
  };
  return {
    tokens,
    resources,
    use: {
      token(category, value) {
        const name = nameOf(category, value);
        tokens[category] ??= {};
        tokens[category][name] = { value, visibility: 'public' };
        return compiler.token(`${category}.${name}`);
      },
      resource(kind, value) {
        const name = nameOf(kind, value);
        resources[name] = { kind, value };
        return name;
      },
      // The sets keep no link between a frame and its name, so each named
      // animation gets a stand-in frame. The name of the output is generated.
      keyframes(name) {
        resources[name] = {
          kind: 'keyframes',
          value: { from: { opacity: 0 }, to: { opacity: 1 } },
        };
        return name;
      },
    },
  };
}

function approvalsOf(compiler, candidates, tokens) {
  const out = {};
  const add = (key, member, list) => {
    out[key] ??= { values: [], tokens: [] };
    for (const value of list)
      if (
        // `0` and `'0'` are one member where both are approvable.
        !out[key][member].some((v) => String(v) === String(value))
      )
        out[key][member].push(value);
  };
  for (const { approve } of candidates)
    for (const [key, entry] of Object.entries(approve)) {
      if (out[key] == null) {
        const { values, tokens: categories } =
          compiler.descriptorOf(key).default;
        add(key, 'values', values);
        add(
          key,
          'tokens',
          categories.filter((c) => tokens[c] != null),
        );
      }
      add(key, 'values', entry.values ?? []);
      add(key, 'tokens', entry.tokens ?? []);
    }
  return Object.fromEntries(
    Object.entries(out).map(([key, entry]) => [
      key,
      Object.fromEntries(Object.entries(entry).filter(([, v]) => v.length > 0)),
    ]),
  );
}

function openSystem(compiler, definition, targets) {
  const design = compiler.buildDesignSystem(
    { systemId: 'effective-coverage', ...definition },
    {},
    targets == null ? {} : { targets },
  );
  return { design, variables: customProperties(design.renderCss()) };
}

/** The rules of one style, or the first diagnostic of its refusal. */
function compileStyle(compiler, { design }, style) {
  try {
    const { injected } = compiler.compileStyles({
      registry: design.registry,
      varsByToken: design.varsByToken,
      namespaces: { n: style },
    });
    // The rule of an animation comes with the style that names it. Its frames
    // are not declarations of the design.
    const isFrames = ([, { ltr }]) => ltr.startsWith('@keyframes');
    const rules = Object.entries(injected);
    return {
      injected,
      css: compiler.renderCss(
        Object.fromEntries(rules.filter((rule) => !isFrames(rule))),
      ),
      frames: new Set(rules.filter(isFrames).map(([name]) => name)),
    };
  } catch (error) {
    if (!Array.isArray(error.diagnostics)) throw error;
    return { refusal: error.diagnostics[0].code };
  }
}

/** Whether the emitted CSS says what the design says, under a named rule. */
function equalToDesign(compiler, item, candidate, system, { css, frames }) {
  const emitted = emittedDeclarations(css, system.variables).map(
    ([name, value]) => [
      name,
      name === 'animation-name' && frames.has(value)
        ? candidate.style.animation[0].animationName[1]
        : value,
    ],
  );
  const rule = RULES[candidate.rule] ?? {};
  if (rule.needs?.(item) === false) return false;
  const { missing, different, added } = compareCss(
    rule.design ?? { property: item.property, value: item.css },
    emitted,
  );
  const free = (rule.missing ?? []).filter(
    (name) => compiler.descriptorOf(camelKey(name)) == null,
  );
  const extra = WRITTEN_BESIDE[item.property] ?? rule.added ?? [];
  return (
    different.length === 0 &&
    missing.every((name) => free.includes(name)) &&
    added.every((name) => extra.includes(name))
  );
}

/** The features that the default browser targets lack, as warnings. */
function targetFindings(compiler, resolution, system, injected) {
  const sources = Object.values(injected).map((rule) => ({
    owner: { role: 'page', file: 'page.js' },
    css: rule.ltr.replace(
      /var\((--[\w-]+)\)/g,
      (text, name) => system.variables.get(name) ?? text,
    ),
    generatedResets: rule.generatedResets,
  }));
  const { errors } = compiler.targets.evaluateTargets({ resolution, sources });
  return [...new Set(errors.map((error) => error.context.feature))].sort();
}

// The descriptors of a set are the ones of one face. A redacted address and a
// redacted format get a stand-in, which the emitted rule must repeat.
const FONT_ORIGIN = 'https://fonts.invalid';
const FONT_URL = `${FONT_ORIGIN}/face.woff2`;

function measureFace(compiler, items) {
  if (items.length === 0) return () => null;
  const valueOf = (name) => items.find((c) => c.property === name).css;
  const weight = valueOf('font-weight').split(' ').map(Number);
  const { design } = openSystem(compiler, {
    resourceOrigins: [FONT_ORIGIN],
    tokens: { fontFamilies: { face: { value: ['$resource', 'face'] } } },
    resources: {
      face: {
        kind: 'fontFace',
        value: {
          family: valueOf('font-family'),
          faces: [
            {
              src: [{ url: FONT_URL }],
              weight: weight.length > 1 ? weight : weight[0],
              display: valueOf('font-display'),
            },
          ],
        },
      },
    },
  });
  const [, rule] = /@font-face\s*(\{[^}]*\})/.exec(design.renderCss());
  const emitted = new Map(emittedDeclarations(`x${rule}`, new Map()));
  const standIn = `url(${FONT_URL}) format("woff2")`;
  const plain = (text) => text.replace(/["']/g, '').replace(/,\s+/g, ',');
  return ({ property, css }) =>
    emitted.has(property) &&
    plain(emitted.get(property)) ===
      plain(
        property === 'src' &&
          /^url\(redacted \d\) format\(.redacted \d.\)$/.test(css)
          ? standIn
          : css,
      )
      ? { result: 'resource', form: 'fontFace' }
      : null;
}

function measureCases(compiler, cases) {
  const vocabulary = createVocabulary(compiler);
  for (const item of cases)
    item.candidates =
      item.descriptor || item.undefinedVariable
        ? []
        : candidatesOf(compiler, item.property, item.css, vocabulary.use);
  const { tokens, resources } = vocabulary;
  const candidates = cases.flatMap((item) => item.candidates);
  const isElectron = (candidate) => forElectron(compiler, candidate);
  const { record: resolution } = compiler.targets.resolveTargets(null);
  const { record: electron } = compiler.targets.resolveTargets({
    profiles: [ELECTRON],
  });
  const approving = (list, targets) =>
    openSystem(
      compiler,
      {
        tokens,
        resources,
        propertyDomains: approvalsOf(compiler, list, tokens),
      },
      targets,
    );
  const plain = openSystem(compiler, { tokens, resources });
  const approved = approving(candidates.filter((c) => !isElectron(c)));
  const platform = approving(candidates.filter(isElectron), electron);
  const faceOf = measureFace(
    compiler,
    cases.filter((c) => c.descriptor === 'font-face'),
  );
  let compiled = 0;
  const expressionOf = (item) => {
    if (item.descriptor) return faceOf(item);
    for (const candidate of item.candidates) {
      const onElectron = isElectron(candidate);
      const system = onElectron
        ? platform
        : Object.keys(candidate.approve).length === 0
          ? plain
          : approved;
      compiled += 1;
      const style = compileStyle(compiler, system, candidate.style);
      if (
        style.css == null ||
        !equalToDesign(compiler, item, candidate, system, style)
      )
        continue;
      const targets = targetFindings(
        compiler,
        onElectron ? electron : resolution,
        system,
        style.injected,
      );
      return {
        result: candidate.result,
        ...(candidate.form ? { form: candidate.form } : {}),
        ...(candidate.needs?.length ? { needs: candidate.needs } : {}),
        ...(candidate.rule ? { rule: candidate.rule } : {}),
        ...(onElectron ? { only: ELECTRON } : {}),
        ...(targets.length ? { targets } : {}),
      };
    }
    return null;
  };
  const rows = cases.map((item) => {
    const row = {
      property: item.property,
      value: item.value,
      ...(item.important ? { important: true } : {}),
      ...(item.descriptor ? { descriptor: item.descriptor } : {}),
      count: item.count,
    };
    const expression = expressionOf(item);
    if (expression != null && !item.important) return { ...row, ...expression };
    // The refusal of the literal, so that `none` is also an observed result.
    const direct = compileStyle(compiler, approved, {
      [camelKey(item.property)]: item.important
        ? `${item.css} !important`
        : item.css,
    });
    return {
      ...row,
      result: 'none',
      ...dispositionOf(item),
      ...(direct.refusal ? { refusal: direct.refusal } : {}),
      // What the same value is when nothing makes it important.
      ...(item.important
        ? { withoutImportance: expression?.result ?? 'none' }
        : {}),
    };
  });
  return { rows, compiled };
}

// ---------------------------------------------------------------------------
// Conditions. The sets keep the names of a context, not its selector: each name
// is compiled inside the at-rules of its declaration. A functional pseudo-class
// takes the other names of the context as its argument, or `:disabled`.

const FUNCTIONAL = new Set([':has', ':is', ':not', ':where']);

function atomsOf({ state = {} }) {
  const classes = state.pseudoClasses ?? [];
  const simple = [
    ...classes.filter((name) => !FUNCTIONAL.has(name)),
    ...(state.attributes ?? []).map((name) => `[${name}]`),
  ];
  const argument = simple.length > 0 ? simple.join(',') : ':disabled';
  return [
    ...simple,
    ...classes
      .filter((name) => FUNCTIONAL.has(name))
      .map((name) => `${name}(${argument})`),
    ...(state.pseudoElements ?? []),
  ];
}

const bare = (text) => text.toLowerCase().replace(/\s+/g, '');

function conditionWritten(compiler, atRules, atom) {
  const texts = [...atRules, ...(atom == null ? [] : [atom])];
  const names = texts.map((_, i) => `c${i}`);
  try {
    const system = openSystem(compiler, {
      conditions: Object.fromEntries(names.map((n, i) => [n, texts[i]])),
    });
    const style = names.reduceRight(
      (inner, name) => ({ [`_${name}`]: inner }),
      {
        opacity: 1,
      },
    );
    const { css } = compileStyle(compiler, system, style);
    return css != null && texts.every((text) => bare(css).includes(bare(text)));
  } catch (error) {
    if (!Array.isArray(error.diagnostics)) throw error;
    return false;
  }
}

function measureConditions(compiler, sets) {
  const contexts = new Map();
  for (const set of sets)
    for (const d of set.declarations) {
      const { atRules = [], state, descriptor } = d.context;
      if (d.denominator !== 'alpha1-baseline' || descriptor != null) continue;
      if (atRules.length === 0 && state == null) continue;
      const shown = {
        ...(atRules.length ? { atRules } : {}),
        ...(state ? { state } : {}),
      };
      const key = JSON.stringify(shown);
      if (!contexts.has(key)) contexts.set(key, { ...shown, count: {} });
      const { count } = contexts.get(key);
      count[set.inputId] = (count[set.inputId] ?? 0) + 1;
    }
  return [...contexts.values()].map((context) => {
    const atoms = atomsOf(context);
    const { atRules = [] } = context;
    return {
      ...context,
      written: (atoms.length > 0 ? atoms : [null]).every((atom) =>
        conditionWritten(compiler, atRules, atom),
      ),
    };
  });
}

// ---------------------------------------------------------------------------
// The record.

const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

function countBy(rows, weight, keyOf) {
  return tally(
    rows.flatMap((row) => Array(weight(row)).fill(row)),
    keyOf,
  );
}

const inOrder = (counts) =>
  Object.fromEntries(RESULTS.map((name) => [name, counts[name] ?? 0]));

function totalsOf(rows, weight) {
  const results = inOrder(countBy(rows, weight, (row) => row.result));
  return { declarations: sum(results), results };
}

/**
 * Measures the sets. `files` maps an input id to its committed file and set.
 */
export function measureEffective(compiler, files) {
  const sets = Object.values(files).map(({ set }) => set);
  const { rows, compiled } = measureCases(compiler, casesOf(sets));
  const conditions = measureConditions(compiler, sets);
  const all = (row) => sum(row.count);
  const catalog = compiler.effectivePropertiesOf(null);
  const none = rows.filter((row) => row.result === 'none');
  return {
    schemaVersion: 1,
    kind: 'core-evolution-effective-coverage',
    task: 'CE-14.1',
    generatedBy: 'node tools/coverage/cli.mjs effective',
    compiler: {
      catalogVersion: catalog.catalogVersion,
      catalogDigest: catalog.catalogDigest,
    },
    inputs: Object.entries(files).map(([inputId, { bytes, set }]) => ({
      inputId,
      setSha256: sha256(bytes),
      baseline: set.counts.baseline,
    })),
    totals: {
      all: totalsOf(rows, all),
      byInput: Object.fromEntries(
        sets.map(({ inputId }) => [
          inputId,
          totalsOf(rows, (row) => row.count[inputId] ?? 0),
        ]),
      ),
      noneByDisposition: countBy(none, all, (row) => row.disposition),
      withTargetFinding: sum(
        countBy(rows, all, (r) => (r.targets ? 'yes' : null)),
      ),
      cases: rows.length,
      candidatesCompiled: compiled,
    },
    conditions: {
      declarations: conditions.reduce((n, c) => n + sum(c.count), 0),
      notWritten: conditions
        .filter((c) => !c.written)
        .reduce((n, c) => n + sum(c.count), 0),
      contexts: conditions,
    },
    byProperty: Object.fromEntries(
      [...new Set(rows.map((row) => row.property))].map((name) => [
        name,
        countBy(
          rows.filter((row) => row.property === name),
          all,
          (row) => row.result,
        ),
      ]),
    ),
    cases: rows,
  };
}

const identityOf = ({ property, value, important, descriptor }) =>
  JSON.stringify([property, value, important === true, descriptor ?? null]);

/**
 * What makes a record unacceptable, whatever the compiler says: a declaration
 * of the sets without exactly one result, an input that changed, a `none` that
 * no recorded disposition explains, or an expression of something refused. It
 * needs no build.
 */
export function recordProblems(record, files) {
  const problems = [];
  if (record.inputs.length !== Object.keys(files).length)
    problems.push('the record does not name every input');
  for (const { inputId, baseline, setSha256 } of record.inputs) {
    const { bytes, set } = files[inputId];
    if (sha256(bytes) !== setSha256)
      problems.push(`${inputId}: the declaration set changed`);
    const total = record.totals.byInput[inputId]?.declarations;
    if (total !== baseline || baseline !== set.counts.baseline)
      problems.push(`${inputId}: ${total} results for ${set.counts.baseline}`);
    const wanted = tally(
      set.declarations.filter((d) => d.denominator === 'alpha1-baseline'),
      (d) => identityOf({ ...d, descriptor: d.context.descriptor }),
    );
    const found = {};
    for (const row of record.cases) {
      const count = row.count[inputId];
      if (count == null) continue;
      const key = identityOf(row);
      found[key] = (found[key] ?? 0) + count;
    }
    for (const key of new Set([...Object.keys(wanted), ...Object.keys(found)]))
      if (wanted[key] !== found[key])
        problems.push(
          `${inputId}: ${key} has ${found[key] ?? 0} results for ${wanted[key] ?? 0} declarations`,
        );
  }
  for (const row of record.cases) {
    const name = `${row.property}: ${row.value}`;
    const known = DISPOSITIONS.some(({ when }) => when(row));
    if (known && row.result !== 'none')
      problems.push(`${name} is ${row.result}, and a decision refuses it`);
    if (row.result !== 'none') continue;
    const { reason, disposition, decision, owner } = dispositionOf(row);
    if (disposition === GAP) problems.push(`${name} is a gap of the compiler`);
    else if (
      row.reason !== reason ||
      row.disposition !== disposition ||
      row.decision !== decision ||
      row.owner !== owner
    )
      problems.push(`${name} does not have its recorded disposition`);
  }
  const all = (row) => sum(row.count);
  const { totals } = record;
  if (
    JSON.stringify([totals.all, totals.noneByDisposition]) !==
    JSON.stringify([
      totalsOf(record.cases, all),
      countBy(
        record.cases.filter((row) => row.result === 'none'),
        all,
        (row) => row.disposition,
      ),
    ])
  )
    problems.push('the totals are not the ones of the cases');
  return problems;
}

export function loadEffectiveInputs(baseline) {
  return Object.fromEntries(
    baseline.sets.map(({ inputId, declarationSet }) => {
      const bytes = fs.readFileSync(path.join(REPO, declarationSet));
      return [inputId, { bytes, set: JSON.parse(bytes.toString('utf8')) }];
    }),
  );
}

/** One line per case and per context, so that a diff names what changed. */
export function serializeEffective({ conditions, cases, byProperty, ...head }) {
  const lines = (list) =>
    list.map((item) => `    ${JSON.stringify(item)}`).join(',\n');
  const { contexts, ...counts } = conditions;
  const properties = Object.entries(byProperty)
    .map(
      ([name, value]) =>
        `    ${JSON.stringify(name)}: ${JSON.stringify(value)}`,
    )
    .join(',\n');
  return (
    `${JSON.stringify(head, null, 2).replace(/\n\}$/, '')},\n` +
    `  "conditions": ${JSON.stringify(counts).replace(/\}$/, '')},"contexts":[\n${lines(contexts)}\n  ]},\n` +
    `  "byProperty": {\n${properties}\n  },\n` +
    `  "cases": [\n${lines(cases)}\n  ]\n}\n`
  );
}
