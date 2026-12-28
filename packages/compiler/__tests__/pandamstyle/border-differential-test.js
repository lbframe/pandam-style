/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.1 (#59): a style that uses none of the new vocabulary has the same
 * classes, rules, priorities, removals, published sheet and `props` results as
 * before, in the three style resolution modes. That holds for the border
 * longhands, colours, radii, part shorthands and the border records.
 *
 * The digests below were computed by this file on `main` at 5395aceb, which it
 * runs on unchanged: it uses nothing that CE-05.1 adds. `:focus-visible` is
 * left out, as CE-07.2 changes its priority on purpose.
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
  systemId: 'ce051-differential',
  tokens: {
    colors: { c: open('#123456'), d: open('#abcdef') },
    borderWidths: { w: open('3px') },
    radii: { r: open('4px'), s: open('8px') },
  },
  resources: {
    fade: {
      kind: 'gradient',
      value: [{ colors: [token('colors.c'), token('colors.d')] }],
    },
  },
  conditions: {
    list: ':hover, :active',
    not: ':not(:disabled)',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
  },
  // Vocabulary that the base already approves.
  propertyDomains: {
    ...Object.fromEntries(
      [
        'Top',
        'Right',
        'Bottom',
        'Left',
        'BlockStart',
        'BlockEnd',
        'InlineStart',
        'InlineEnd',
      ].map((side) => [
        `border${side}Style`,
        { values: ['none', 'solid', 'dashed', 'dotted'] },
      ]),
    ),
    borderStyle: { values: ['solid', 'none', 'dashed'] },
    outlineColor: {
      values: ['transparent', 'Highlight'],
      tokens: ['colors'],
    },
  },
};
const system = compiler.buildDesignSystem(definition);

const c = token('colors.c');
const d = token('colors.d');
const w = token('borderWidths.w');
const r = token('radii.r');

// [property, values]: every value is admitted by the base.
const POOL = [
  ['borderColor', [c, d]],
  ['borderTopColor', [c, d]],
  ['borderLeftColor', [c]],
  ['borderInlineColor', [c, d]],
  ['borderBlockColor', [d]],
  ['borderInlineStartColor', [c]],
  ['borderStyle', ['solid', 'none', 'dashed']],
  ['borderTopStyle', ['none', 'solid', 'dashed']],
  ['borderInlineStartStyle', ['none', 'solid', 'dotted']],
  ['borderWidth', ['1px', w]],
  ['borderTopWidth', ['1px', w]],
  ['borderBlockEndWidth', ['1px', w]],
  ['borderRadius', [r, token('radii.s')]],
  ['borderTopLeftRadius', [r]],
  ['borderStartStartRadius', [r]],
  ['outlineColor', [c, 'transparent', 'Highlight']],
  ['outlineWidth', ['thin', 'medium', w]],
];
// Forms that only the default mode admits.
const COMPOSITES = [
  ['borderColor', [[c, d]]],
  ['borderWidth', [[w, '1px']]],
  ['borderBlockWidth', [[w]]],
  ['borderInlineStyle', [['solid', 'dashed']]],
  [
    'border',
    [
      [{ borderStyle: 'solid', borderColor: c }],
      [{ borderWidth: w, borderStyle: 'dashed' }],
    ],
  ],
  ['backgroundImage', [['$resource', 'fade']]],
  // The axis and side records, whose order among themselves is the one of #488.
  ...[
    'borderBlock',
    'borderInline',
    'borderBlockStart',
    'borderInlineEnd',
    'borderTop',
    'borderBottom',
  ].map((key) => [key, [[{ borderStyle: 'solid', borderColor: d }]]]),
];
const CONDITIONS = [null, null, null, 'list', 'not', 'before', 'grid', 'wide'];

function namespaces(mode) {
  const pool =
    mode === 'property-specificity' ? [...POOL, ...COMPOSITES] : POOL;
  let seed = 0x59;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  return Object.fromEntries(
    Array.from({ length: CASES }, (_, i) => {
      const style = {};
      for (let k = 1 + next(4); k > 0; k--) {
        const [property, values] = pool[next(pool.length)];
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

test.each([
  [
    'property-specificity',
    '0c4e35195b016ad026ce99c8b5485df0a16b82a59cb66234f0ccc3050ebe9e3b',
  ],
  [
    'application-order',
    '7d2d6b0f3bb3ed8fde2739faa0214c7acaa260f14e3deb2a2fa05e11252e4eef',
  ],
  [
    'legacy-expand-shorthands',
    'da30f99227fe9c4badb55815cc0e8c4ba7adec66b8bcbd7c53343641a694f5a7',
  ],
])('%s output is the one of main', (styleResolution, expected) => {
  const result = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: namespaces(styleResolution),
    options: { styleResolution },
  });
  const names = Object.keys(result.compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[name], 'ce051-differential')),
    ),
  );
  // Later references remove or join earlier ones.
  const merged = refs.map(
    (ref, i) =>
      props(ref, refs[(i * 7 + 3) % refs.length], refs[(i + 1) % refs.length])
        .className,
  );
  const sheet = compiler.processStylexRules(
    Object.entries(result.injected).map(([key, rule]) => [
      key,
      rule,
      rule.priority,
    ]),
    { useLayers: false },
  );
  const digest = createHash('sha256')
    .update(JSON.stringify([result.compiled, result.injected, merged, sheet]))
    .digest('hex');
  expect(names).toHaveLength(CASES);
  expect(Object.keys(result.injected).length).toBeGreaterThan(100);
  if (CASES === 400) expect(digest).toBe(expected);
  else process.stdout.write(`differential ${styleResolution} ${digest}\n`);
});
