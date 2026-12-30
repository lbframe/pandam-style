/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-07.3 differential: a project that uses no list of fallback values, no
// `null` and none of the two declared changes of order gives byte for byte the
// classes, rules, priorities and stylesheet of the base, in the three resolution
// modes, layered and lowered. The two changes are checked on their own terms:
//
//   disabled  a rule with `:disabled`: the same text, only the priority moves;
//   tie       two rules of one property and one priority under different
//             conditions: the same text, only their order moves.
//
// Without the rules of these two classes, what is left is the same sequence.
//
//   yarn build && node tools/policy/cascade-differential.mjs \
//     --base <built checkout of the base> [--cases 1200]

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
const compilers = [load('.'), load(argument('--base'))];
const total = Number(argument('--cases', '1200'));

const CONDITIONS = {
  hover: ':hover',
  active: ':active',
  visible: ':focus-visible',
  checked: ':checked',
  mixed: ':indeterminate',
  disabled: ':disabled',
  off: ':disabled, [aria-disabled="true"]',
  before: '::before',
  aria: '[aria-expanded="true"]',
  data: '[data-state="open"]',
  narrow: '@media (min-width: 30rem)',
  wide: '@media (min-width: 48rem)',
  upper: '@media (max-width: 900px)',
  range: '@media (400px <= width <= 700px)',
  dark: '@media (prefers-color-scheme: dark)',
  contrast: '@media (prefers-contrast: more)',
  print: '@media print',
  grid: '@supports (display: grid)',
  flex: '@supports (display: flex)',
  card: '@container card (min-width: 20rem)',
  box: '@container (min-width: 30rem)',
};
const open = (value) => ({ value, visibility: 'public' });
const DEFINITION = {
  systemId: 'ce073-differential',
  tokens: {
    colors: { ink: open('#123'), paper: open('#fed'), line: open('#789') },
    spacing: {
      a: open('4px'),
      b: open('8px'),
      c: open({ default: '1px', dark: '2px', wide: '3px' }),
    },
  },
  themes: { night: { tokens: { colors: { ink: { value: '#eee' } } } } },
  conditions: CONDITIONS,
};

// A linear congruential generator: the cases are the same at every run.
let seed = 62;
const random = (n) => {
  seed = (seed * 48271) % 2147483647;
  return seed % n;
};
const pick = (list) => list[random(list.length)];
const names = Object.keys(CONDITIONS);
const VALUES = new Map([
  ['opacity', [0, 0.5, 1]],
  ['color', ['colors.ink', 'colors.paper', 'colors.line']],
  ['margin', ['spacing.a', 'spacing.b', 'spacing.c']],
  ['marginInlineStart', ['spacing.a', 'spacing.b']],
  ['marginLeft', ['spacing.a', 'spacing.c']],
  ['display', ['block', 'flex', 'none']],
]);

// A sheet is plain data: the same one is built for each compiler.
const generate = () =>
  Array.from({ length: 1 + random(4) }, () =>
    Array.from({ length: 1 + random(3) }, () => {
      const property = pick([...VALUES.keys()]);
      return {
        property,
        value: pick(VALUES.get(property)),
        path: Array.from({ length: random(3) }, () => pick(names)),
      };
    }),
  );

const CLASSIFIED = /:disabled/;
const conditionOf = (ltr) =>
  ltr.slice(0, ltr.lastIndexOf('{')).replace(/\.[\w-]+/g, '');
const propertyOf = (ltr) =>
  ltr.slice(ltr.lastIndexOf('{') + 1).split(':', 1)[0];

function compile(compiler, design, sheet, options) {
  const styles = Object.fromEntries(
    sheet.map((entries, index) => {
      const style = {};
      for (const { property, value, path: at } of entries) {
        let block = style;
        for (const name of at) block = block[`_${name}`] ??= {};
        block[property] =
          typeof value === 'string' && value.includes('.')
            ? compiler.token(value)
            : value;
      }
      return [`s${index}`, style];
    }),
  );
  try {
    const { compiled, injected } = compiler.compileStyles({
      registry: design.registry,
      varsByToken: design.varsByToken,
      namespaces: styles,
      options,
    });
    return { compiled, injected: { ...design.injected, ...injected } };
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return { refused: error.diagnostics.map(({ code, rule }) => [code, rule]) };
  }
}

const rulesOf = (injected) =>
  Object.entries(injected).map(([key, { priority, ...rule }]) => ({
    key: key.split(':')[0],
    priority,
    ...rule,
  }));
const textsOf = (rules) => rules.map(({ key, ltr, rtl }) => [key, ltr, rtl]);
const sorted = (list) =>
  list.map((item) => JSON.stringify(item)).sort((a, b) => (a < b ? -1 : 1));

/** The texts of the rules that one of the two declared changes can move. */
function movable(rules) {
  const byPlace = new Map();
  for (const { ltr, priority } of rules) {
    if (priority < 1) continue;
    const place = `${propertyOf(ltr)} ${priority}`;
    if (!byPlace.has(place)) byPlace.set(place, []);
    byPlace.get(place).push(ltr);
  }
  const out = new Set(
    rules.filter(({ ltr }) => CLASSIFIED.test(ltr)).map(({ ltr }) => ltr),
  );
  for (const texts of byPlace.values())
    if (new Set(texts.map(conditionOf)).size > 1)
      for (const ltr of texts) out.add(ltr);
  return out;
}

const counts = {
  identical: 0,
  refused: 0,
  sameStylesheet: 0,
  disabled: 0,
  tie: 0,
};
const failures = [];
for (const styleResolution of [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
]) {
  const options = { styleResolution };
  const designs = compilers.map((compiler) =>
    compiler.buildDesignSystem(DEFINITION, options),
  );
  for (let i = 0; i < total; i += 1) {
    const sheet = generate();
    const [a, b] = compilers.map((compiler, index) =>
      compile(compiler, designs[index], sheet, options),
    );
    const fail = (why) => failures.push({ why, sheet, styleResolution });
    if (a.refused || b.refused) {
      if (isDeepStrictEqual(a.refused, b.refused)) counts.refused += 1;
      else fail('verdict');
      continue;
    }
    if (!isDeepStrictEqual(a.compiled, b.compiled)) {
      fail('classes');
      continue;
    }
    const [head, base] = [rulesOf(a.injected), rulesOf(b.injected)];
    if (!isDeepStrictEqual(sorted(textsOf(head)), sorted(textsOf(base)))) {
      fail('rules');
      continue;
    }
    const quiet = (rules) =>
      sorted(rules.filter(({ ltr }) => !CLASSIFIED.test(ltr)));
    if (!isDeepStrictEqual(quiet(head), quiet(base))) {
      fail('priorities');
      continue;
    }
    const [first, second] = [a, b].map(({ injected }, index) =>
      [true, false].map((useLayers) =>
        compilers[index].processStylexRules(
          Object.entries(injected).map(([key, { priority, ...rule }]) => [
            key,
            rule,
            priority,
          ]),
          { useLayers },
        ),
      ),
    );
    if (isDeepStrictEqual(first, second)) {
      counts[isDeepStrictEqual(a, b) ? 'identical' : 'sameStylesheet'] += 1;
      continue;
    }
    const moved = new Set([...movable(head), ...movable(base)]);
    // The stylesheet without layers of the comparator alone.
    const left = [a, b].map(({ injected }, index) =>
      compilers[index]
        .renderCss(injected)
        .split('\n')
        .filter((row) => !moved.has(row)),
    );
    if (moved.size === 0) fail('unexpected difference');
    else if (!isDeepStrictEqual(left[0], left[1])) fail('order');
    else
      counts[
        head.some(({ ltr }) => CLASSIFIED.test(ltr)) ? 'disabled' : 'tie'
      ] += 1;
  }
}
console.log(
  JSON.stringify({ sheets: total * 3, ...counts, failures: failures.length }),
);
if (failures.length > 0) {
  console.log(JSON.stringify(failures.slice(0, 3), null, 2));
  process.exit(1);
}
