/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-07.2 differential: a style that uses no marker must give byte for byte
// the classes, rules, priorities and removals of the base, in the three
// resolution modes. Two declared changes are checked on their own terms:
//
//   order  a condition with `:focus-visible` or `:focus-within`: same classes
//          and CSS, only the priority moves;
//   split  a selector list with a recent or vendor arm: same classes,
//          priorities and declarations, one rule for each such arm.
//
//   yarn build && node tools/policy/selector-differential.mjs \
//     --base <built checkout of the base> [--cases 4000]

import { createRequire } from 'node:module';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const argument = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const load = (root) => {
  const at = path.resolve(root);
  return createRequire(path.join(at, 'x.js'))(
    path.join(at, '.pms-test-support/compiler-inspection.cjs'),
  );
};
const head = load('.');
const base = load(argument('--base'));
const total = Number(argument('--cases', '4000'));

const CONDITIONS = {
  hover: ':hover',
  active: ':active',
  focus: ':focus',
  visible: ':focus-visible',
  within: ':focus-within',
  checked: ':checked',
  disabled: ':disabled',
  third: ':nth-child(3)',
  empty: ':empty',
  not: ':not(:disabled)',
  has: ':has(a)',
  is: ':is(:hover, :focus)',
  before: '::before',
  after: '::after',
  placeholder: '::placeholder',
  selection: '::selection',
  backdrop: '::backdrop',
  file: '::file-selector-button',
  thumb: '::thumb',
  scrollbar: '::-webkit-scrollbar',
  aria: '[aria-expanded="true"]',
  data: '[data-state="open"]',
  opened: '[data-open] &',
  rtl: '[dir=rtl] &',
  pair: '::before, ::after',
  either: ':hover, :focus',
  attrs: '[data-text="a,b"], [data-ready]',
  states: ':checked, :indeterminate',
  opens: ':open, :where([data-open])',
  marks: '::before, ::selection',
  wide: '@media (min-width: 40rem)',
  supports: '@supports (display: grid)',
  selectors: '@supports selector(::before)',
  card: '@container card (min-width: 20rem)',
  both: { all: ['wide', 'hover'] },
};
const ORDER = new Set(['visible', 'within']);
const SPLIT = new Set(['states', 'opens', 'marks']);

const DEFINITION = {
  systemId: 'ce072-differential',
  tokens: {
    colors: { ink: { value: '#123' }, paper: { value: '#fed' } },
    spacing: { a: { value: '4px' }, b: { value: '8px' } },
  },
  conditions: CONDITIONS,
};

// A linear congruential generator: the cases are the same at every run.
let seed = 58;
const random = (n) => {
  seed = (seed * 48271) % 2147483647;
  return seed % n;
};
const pick = (list) => list[random(list.length)];

const names = Object.keys(CONDITIONS);
const DECLARATIONS = [
  () => ['opacity', pick([0, 0.5, 1, null])],
  () => ['color', { token: pick(['colors.ink', 'colors.paper']) }],
  () => ['display', pick(['block', 'flex', 'none', null])],
  () => ['margin', { token: pick(['spacing.a', 'spacing.b']) }],
  () => ['marginInlineStart', { token: 'spacing.a' }],
  () => ['paddingTop', { token: 'spacing.b' }],
  () => ['flex', pick([1, 'none'])],
  () => ['transition', 'none'],
];

// A case is plain data: the same one is built for each compiler.
function generate() {
  const used = [];
  const condition = () => {
    const name = pick(names);
    used.push(name);
    return name;
  };
  const style = [];
  for (let i = 0, n = 1 + random(3); i < n; i += 1) {
    const [property, value] = pick(DECLARATIONS)();
    const shape = random(3);
    const path_ = [condition()];
    if (random(3) === 0) path_.push(condition());
    if (random(8) === 0) path_.push(condition());
    style.push({ property, value, shape, path: path_ });
  }
  return { style, used };
}

function styleOf(compiler, entries) {
  const value = (v) =>
    v !== null && typeof v === 'object' ? compiler.token(v.token) : v;
  const out = {};
  for (const { property, value: raw, shape, path: names_ } of entries) {
    if (shape === 0) {
      out[property] = value(raw);
    } else if (shape === 1) {
      out[property] = {
        default: value(raw),
        ...names_.reduceRight((inner, name) => ({ [name]: inner }), value(raw)),
      };
    } else {
      let block = out;
      for (const name of names_) block = block['_' + name] ??= {};
      block[property] = value(raw);
    }
  }
  return out;
}

function compile(compiler, design, entries, options) {
  try {
    const { compiled, injected } = compiler.compileStyles({
      registry: design.registry,
      varsByToken: design.varsByToken,
      namespaces: { n: styleOf(compiler, entries) },
      options,
    });
    return { compiled: compiled.n, injected };
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return {
      refused: error.diagnostics.map((d) => [
        d.code,
        d.rule,
        d.context?.reason ?? null,
      ]),
    };
  }
}

// A rule's further priority groups are keyed `<class>:<priority>`.
const flatten = (injected) =>
  Object.entries(injected).flatMap(([name, rule]) =>
    [rule, ...(rule.additionalRules ?? [])].map((r) => ({
      key: name.split(':')[0],
      ...r,
    })),
  );
// Every `selector{declarations}` of a rule, with the at-rules it is under.
function blocks(rule) {
  const out = new Set();
  for (const css of [rule.ltr, rule.rtl ?? '']) {
    const wrappers = css.match(/@[^{]+\{/g)?.join('') ?? '';
    for (const [, selector, body] of css
      .replace(/@[^{]+\{/g, '')
      .matchAll(/([^{}]+)\{([^{}]*)\}/g))
      for (const arm of selector.split(/,(?![^(["]*[)\]"])/))
        out.add(`${rule.key} ${wrappers} ${arm.trim()} {${body}}`);
  }
  return out;
}
const union = (rules) => new Set(rules.flatMap((r) => [...blocks(r)]));

const designs = [head, base].map((compiler) =>
  compiler.buildDesignSystem(DEFINITION),
);
const OPTIONS = [
  { styleResolution: 'property-specificity' },
  { styleResolution: 'application-order' },
  { styleResolution: 'legacy-expand-shorthands' },
  {
    styleResolution: 'legacy-expand-shorthands',
    enableLogicalStylesPolyfill: true,
  },
];
const counts = { identical: 0, refused: 0, order: 0, split: 0 };
const failures = [];
for (let i = 0; i < total; i += 1) {
  const { style, used } = generate();
  // `both` is an intersection that reaches no changed selector.
  const order = used.some((name) => ORDER.has(name));
  const split = used.some((name) => SPLIT.has(name));
  for (const options of OPTIONS) {
    const [a, b] = [head, base].map((compiler, index) =>
      compile(compiler, designs[index], style, options),
    );
    if (isDeepStrictEqual(a, b)) {
      counts[a.refused ? 'refused' : 'identical'] += 1;
      continue;
    }
    const fail = (why) => failures.push({ why, style, options });
    if (a.refused || b.refused) fail('verdict');
    else if (!isDeepStrictEqual(a.compiled, b.compiled)) fail('classes');
    else if (!order && !split) fail('unexpected difference');
    else {
      const [rulesA, rulesB] = [flatten(a.injected), flatten(b.injected)];
      if (!isDeepStrictEqual(union(rulesA), union(rulesB)))
        fail('declarations');
      else if (
        !order &&
        !isDeepStrictEqual(
          rulesA.map((r) => r.priority).sort(),
          rulesB.map((r) => r.priority).sort(),
        )
      )
        fail('priority');
      else counts[order ? 'order' : 'split'] += 1;
    }
  }
}
console.log(
  JSON.stringify({
    cases: total,
    compilations: total * OPTIONS.length,
    ...counts,
    failures: failures.length,
  }),
);
if (failures.length > 0) {
  console.log(JSON.stringify(failures.slice(0, 5), null, 2));
  process.exit(1);
}
