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
// Why a declaration has no expression, and the ticket that owns it. A `none`
// that no entry names has no owner, and the record is then refused.

const property = (names, reason, owner) => ({
  when: (c) => names.includes(c.property),
  reason,
  owner,
});
export const OWNERS = [
  { when: (c) => c.important, reason: 'important', owner: 62 },
  {
    when: (c) => c.descriptor && c.property === 'src',
    reason: 'font-asset',
    owner: 67,
  },
  { when: (c) => c.descriptor, reason: 'font-face-descriptor', owner: 65 },
  {
    when: (c) => c.undefinedVariable,
    reason: 'undefined-custom-property',
    owner: 67,
  },
  {
    when: (c) => c.property === 'font' && c.value === 'inherit',
    reason: 'css-wide-shorthand',
    owner: 62,
  },
  property(['transition'], 'transition-property-list', NO_TICKET),
  property(['list-style'], 'list-property', 66),
  property(['content'], 'generated-content', 66),
  property(
    ['font-kerning', 'text-rendering', '-webkit-font-smoothing'],
    'font-rendering-property',
    66,
  ),
  {
    when: (c) => c.property === 'text-decoration' && c.value.includes(' '),
    reason: 'decoration-style',
    owner: 66,
  },
  // SF-03: invalid CSS of the consumer, which #82 accounts for.
  {
    when: (c) =>
      c.property === 'direction' && !['ltr', 'rtl'].includes(c.value),
    reason: 'invalid-css',
    owner: 82,
  },
  {
    when: (c) => c.property === 'outline' && c.value === 'none',
    reason: 'focus-ring-kept',
    owner: NO_TICKET,
  },
  property(['clip'], 'deprecated-property', NO_TICKET),
  property(['-webkit-tap-highlight-color'], 'vendor-property', NO_TICKET),
];

const ownerOf = (item) => {
  const entry = OWNERS.find(({ when }) => when(item));
  return { reason: entry?.reason ?? null, owner: entry?.owner ?? null };
};

// What a documented lowering or rewrite may differ in. `missing` longhands must
// be initial in the design, and unknown to the compiler: nothing can set them.
const RULES = {
  'shorthand-as-longhands': {
    missing: ['text-decoration-style', 'text-decoration-thickness'],
  },
  'prefixed-form-written-by-compiler': { added: ['user-select'] },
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
    for (const d of set.declarations) {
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
        cases.set(key, { ...item, css, undefinedVariable, count: {} });
      const { count } = cases.get(key);
      count[set.inputId] = (count[set.inputId] ?? 0) + 1;
    }
  }
  return [...cases.values()].sort((a, b) =>
    a.property < b.property ? -1 : a.property > b.property ? 1 : 0,
  );
}

// ---------------------------------------------------------------------------
// Two design systems hold every token and resource. The first approves
// nothing, so what it compiles needs no approval. The second approves all that
// a candidate asks for, beside the defaults.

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

function openSystem(compiler, definition) {
  const design = compiler.buildDesignSystem({
    systemId: 'effective-coverage',
    ...definition,
  });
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
  const { missing, different, added } = compareCss(
    { property: item.property, value: item.css },
    emitted,
  );
  const rule = RULES[candidate.rule] ?? {};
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

function measureCases(compiler, cases) {
  const vocabulary = createVocabulary(compiler);
  for (const item of cases)
    item.candidates =
      item.important || item.descriptor || item.undefinedVariable
        ? []
        : candidatesOf(compiler, item.property, item.css, vocabulary.use);
  const { tokens, resources } = vocabulary;
  const candidates = cases.flatMap((item) => item.candidates);
  const plain = openSystem(compiler, { tokens, resources });
  const approved = openSystem(compiler, {
    tokens,
    resources,
    propertyDomains: approvalsOf(compiler, candidates, tokens),
  });
  const { record: resolution } = compiler.targets.resolveTargets(null);
  let compiled = 0;
  const rows = cases.map((item) => {
    const row = {
      property: item.property,
      value: item.value,
      ...(item.important ? { important: true } : {}),
      ...(item.descriptor ? { descriptor: item.descriptor } : {}),
      count: item.count,
    };
    for (const candidate of item.candidates) {
      const system =
        Object.keys(candidate.approve).length === 0 ? plain : approved;
      compiled += 1;
      const style = compileStyle(compiler, system, candidate.style);
      if (
        style.css == null ||
        !equalToDesign(compiler, item, candidate, system, style)
      )
        continue;
      const targets = targetFindings(
        compiler,
        resolution,
        system,
        style.injected,
      );
      return {
        ...row,
        result: candidate.result,
        ...(candidate.form ? { form: candidate.form } : {}),
        ...(candidate.needs?.length ? { needs: candidate.needs } : {}),
        ...(candidate.rule ? { rule: candidate.rule } : {}),
        ...(targets.length ? { targets } : {}),
      };
    }
    // The refusal of the literal, so that `none` is also an observed result.
    const direct = compileStyle(compiler, approved, {
      [camelKey(item.property)]: item.css,
    });
    return {
      ...row,
      result: 'none',
      ...ownerOf(item),
      ...(direct.refusal ? { refusal: direct.refusal } : {}),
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
    task: 'CE-15.0',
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
      noneByOwner: countBy(none, all, (row) => String(row.owner)),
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
 * of the sets without exactly one result, an input that changed, or a `none`
 * without a reason and an owner. It needs no build.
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
  for (const row of record.cases)
    if (row.result === 'none' && (row.owner == null || row.reason == null))
      problems.push(`${row.property}: ${row.value} has no owner`);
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
