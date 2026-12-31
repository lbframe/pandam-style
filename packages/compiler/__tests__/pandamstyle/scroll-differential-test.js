/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.3 (#56): a style that uses none of the new vocabulary has the same
 * classes, rules, priorities, removals and `props` results as before, in the
 * three style resolution modes. `layout-differential-test.js` covers the other
 * layout vocabulary; this one the neighbours of the new rows.
 *
 * The digests below were computed by this file on `main` at 7049d340, which it
 * runs on unchanged: it uses nothing that CE-04.3 adds.
 * #508 changed them: the rules are the same, and one style of the 400 lists its
 * classes in another order.
 *
 * `PMS_DIFFERENTIAL_CASES` widens the run; the digests hold for 400 only.
 */

const { createHash } = require('crypto');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const CASES = Number(process.env.PMS_DIFFERENTIAL_CASES ?? 400);

const open = (value) => ({ value, visibility: 'public' });
const definition = {
  systemId: 'ce043-differential',
  tokens: {
    spacing: { a: open('4px'), b: open('8px') },
    sizes: { m: open('10rem') },
    colors: { c: open('#123456') },
  },
  conditions: {
    list: ':hover, :active',
    not: ':not(:disabled)',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
    card: '@container card (min-width: 20rem)',
  },
  // Vocabulary that `main` already approves and CE-04.3 adds values or
  // neighbours to.
  propertyDomains: {
    overflow: { values: ['visible', 'hidden', 'clip', 'scroll', 'auto'] },
    display: {
      values: [
        'flex',
        'inline-flex',
        'block',
        'grid',
        'none',
        'inline',
        'flow-root',
        'contents',
      ],
    },
    position: { values: ['relative', 'absolute', 'sticky', 'fixed'] },
    aspectRatio: { values: ['auto'] },
  },
};
const system = compiler.buildDesignSystem(definition);

const a = token('spacing.a');
const b = token('spacing.b');
const c = token('colors.c');
const size = token('sizes.m');

// [property, values]: every value is admitted by `main`.
const POOL = [
  ['overflow', ['visible', 'hidden', 'clip', 'scroll', 'auto']],
  [
    'display',
    ['flex', 'block', 'grid', 'none', 'inline', 'flow-root', 'contents'],
  ],
  ['position', ['relative', 'absolute', 'sticky', 'fixed']],
  ['top', [a, b]],
  ['columnGap', [a, b]],
  ['gap', [a]],
  ['marginTop', [a]],
  ['padding', [a, b]],
  ['width', [size, '100%']],
  ['aspectRatio', ['auto']],
  ['color', [c]],
];
const CONDITIONS = [
  null,
  null,
  null,
  'list',
  'not',
  'before',
  'grid',
  'wide',
  'card',
];

function namespaces() {
  let seed = 0x43;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  return Object.fromEntries(
    Array.from({ length: CASES }, (_, i) => {
      const style = {};
      for (let k = 1 + next(4); k > 0; k--) {
        const [property, values] = POOL[next(POOL.length)];
        const value = values[next(values.length)];
        const first = CONDITIONS[next(CONDITIONS.length)];
        const second = CONDITIONS[next(CONDITIONS.length)];
        style[property] =
          first == null
            ? value
            : second == null || second === first
              ? { base: value, [first]: value }
              : { [first]: { [second]: value } };
      }
      return [`n${i}`, style];
    }),
  );
}

/** Two pseudo-elements cannot meet: such a path is refused, before and after. */
function compileAll(styles, options) {
  return compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: styles,
    options,
  });
}

// The `application-order` digest was taken again for #595: only the entries that
// remove a longhand changed. The rules and the stylesheet are the earlier ones.
test.each([
  [
    'property-specificity',
    '15cdc35395bb84be904a3910a9776383ed3ed256a6cf9293e388080808112544',
  ],
  [
    'application-order',
    '55fe0000ac6007a9ee2ab9fbb000949534959282f2ac084c094e19d9cc507723',
  ],
  [
    'legacy-expand-shorthands',
    '33800f80f2af6a61fbc7faf2d63a377f4bf6a00de1a41ada36af640828153060',
  ],
])('%s output is the one of main', (styleResolution, expected) => {
  const result = compileAll(namespaces(), { styleResolution });
  const names = Object.keys(result.compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[name], 'ce043-differential')),
    ),
  );
  // Later references remove or join earlier ones.
  const merged = refs.map(
    (ref, i) =>
      props(ref, refs[(i * 7 + 3) % refs.length], refs[(i + 1) % refs.length])
        .className,
  );
  const digest = createHash('sha256')
    .update(JSON.stringify([result.compiled, result.injected, merged]))
    .digest('hex');
  expect(names).toHaveLength(CASES);
  if (CASES === 400) expect(digest).toBe(expected);
  else
    process.stdout.write(`scroll differential ${styleResolution} ${digest}\n`);
});
