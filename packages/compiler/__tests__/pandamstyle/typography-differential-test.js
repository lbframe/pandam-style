/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.2 (#66): a project that uses none of the new vocabulary has the same
 * classes, rules, priorities, sheet and `props` results as before, in the three
 * style resolution modes, and the same module, types and manifest.
 *
 * The digests were computed by this file on `main` at 1976ac34, and once
 * more on the branch of #67 at 8b57adc2, without CE-06.2, which it runs
 * on unchanged. The styles are seeded combinations of what `main` admits, with
 * the text properties, the font shorthand, a font, a counter style and a content
 * reset of a bundle among them. The version and the digests of the catalog are
 * left out: they name the compiler.
 *
 * `PMS_DIFFERENTIAL_CASES` widens the run; the digests hold for 400 only.
 */

'use strict';

const { createHash } = require('crypto');
const { loadCompiler } = require('./session-helpers');
const { withUncheckedFields } = require('./pms-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const CASES = Number(process.env.PMS_DIFFERENTIAL_CASES ?? 400);
const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];

const system = compiler.buildDesignSystem({
  systemId: 'ce062-differential',
  tokens: {
    spacing: { a: open('4px'), n: open('-4px') },
    colors: { c: open('#123456') },
    fontSizes: { f: open('14px') },
    lineHeights: { l: open('20px') },
    fontFamilies: { m: open('monospace'), own: open(ref('own')) },
    fontWeights: { b: open('700') },
  },
  resources: {
    own: {
      kind: 'fontFace',
      value: {
        family: 'Own',
        faces: [
          { src: [{ local: 'A' }], weight: [100, 500] },
          { src: [{ local: 'B' }], weight: 700, style: 'oblique' },
        ],
      },
    },
    stars: {
      kind: 'counterStyle',
      value: { system: 'cyclic', symbols: ['*', '\u2192'], suffix: ' ' },
    },
    lists: {
      kind: 'global',
      value: { elements: ['ul'], style: { listStyleType: ref('stars') } },
    },
    dim: { kind: 'keyframes', value: { to: { opacity: 0.5 } } },
    soft: {
      kind: 'shadow',
      value: [{ x: 0, y: token('spacing.a'), color: token('colors.c') }],
    },
  },
  recipes: {
    box: { base: { fontStyle: 'italic', listStyleType: ref('stars') } },
  },
  conditions: {
    hover: ':hover',
    before: '::before',
    wide: '@media (min-width: 40rem)',
    grid: '@supports (display: grid)',
  },
  propertyDomains: {
    textDecorationLine: { values: ['none', 'underline', 'line-through'] },
    whiteSpace: { values: ['nowrap', 'normal', 'pre'] },
    textAlign: { values: ['start', 'end'] },
    textWrapStyle: { values: ['auto', 'balance'] },
    fontStyle: { values: ['normal', 'italic'] },
  },
});

const a = token('spacing.a');
const POOL = [
  ['fontStyle', ['normal', 'italic']],
  ['textDecorationLine', ['none', 'underline', 'line-through']],
  ['textUnderlineOffset', [a, token('spacing.n')]],
  ['fontSize', [token('fontSizes.f')]],
  ['fontFamily', [token('fontFamilies.m'), token('fontFamilies.own')]],
  ['fontWeight', [token('fontWeights.b')]],
  ['lineHeight', [token('lineHeights.l')]],
  ['whiteSpace', ['nowrap', 'normal', 'pre']],
  ['textAlign', ['start', 'end']],
  ['textWrapStyle', ['auto', 'balance']],
  ['listStyleType', [ref('stars')]],
  ['animationName', [ref('dim')]],
  ['boxShadow', [ref('soft')]],
  ['color', [token('colors.c')]],
  ['display', ['flex', 'block', 'none']],
  ['marginTop', [a, token('spacing.n')]],
  ['padding', [a]],
  ['opacity', [0, 0.5, 1]],
];
// Forms that only the default mode admits.
const COMPOSITES = [
  ['padding', [[a, a]]],
  ['flex', ['none', [1, 1, '0%']]],
  [
    'font',
    [
      [
        {
          fontStyle: 'italic',
          fontSize: token('fontSizes.f'),
          fontFamily: token('fontFamilies.m'),
        },
      ],
    ],
  ],
];
const CONDITIONS = [null, null, null, 'hover', 'before', 'wide', 'grid'];

function namespaces(mode) {
  const pool =
    mode === 'property-specificity' ? [...POOL, ...COMPOSITES] : POOL;
  let seed = 0x66;
  const pick = (list) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return list[(seed >>> 8) % list.length];
  };
  return Object.fromEntries(
    Array.from({ length: CASES }, (_, i) => {
      const style = {};
      for (let k = pick([1, 2, 3, 4]); k > 0; k--) {
        const [property, values] = pick(pool);
        const value = pick(values);
        const condition = pick(CONDITIONS);
        style[property] =
          condition == null ? value : { base: value, [condition]: value };
      }
      return [`n${i}`, style];
    }),
  );
}

const digestOf = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const expectDigest = (name, value, expected) => {
  if (CASES === 400) expect([name, digestOf(value)]).toEqual([name, expected]);
  else process.stdout.write(`differential ${name} ${digestOf(value)}\n`);
};

// The `application-order` digest was taken again for #595: only the entries that
// remove a longhand changed. The rules and the stylesheet are the earlier ones.
test.each([
  [
    'property-specificity',
    '069d0175ca5df72e52063e8dd298fee762e82b2826f51a4a7f0bff229d41945a',
  ],
  [
    'application-order',
    'f2aff7b1b9b197f8b01760d82e64d7fb29553aa03d14389962b0178425f31707',
  ],
  [
    'legacy-expand-shorthands',
    '8b72bd4fa3a152d905366ec23b0a0e5203dbca7c978d6c0e28e8722323d5de20',
  ],
])('%s output is the one of main', (styleResolution, expected) => {
  const { compiled, injected } = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: namespaces(styleResolution),
    options: { styleResolution },
  });
  const refs = Object.values(compiled).map((own) =>
    JSON.parse(JSON.stringify(toStyleRef(own, 'ce062-differential'))),
  );
  // Later references remove or join earlier ones.
  const merged = refs.map(
    (own, i) => props(own, refs[(i * 7 + 3) % refs.length]).className,
  );
  const sheet = compiler.processStylexRules(
    Object.entries(injected).map(([key, rule]) => [key, rule, rule.priority]),
    { useLayers: false },
  );
  expect(refs).toHaveLength(CASES);
  expect(Object.keys(injected).length).toBeGreaterThan(80);
  expectDigest(styleResolution, [compiled, injected, merged, sheet], expected);
});

test('the module, the types, the manifest and the sheet are those of main', () => {
  const { manifest } = system.snapshot.tooling;
  const text = withUncheckedFields(
    JSON.stringify([
      compiler.generateDesignSystemModule({ designSystem: system }),
      compiler.generateDesignSystemDeclarations(system.snapshot),
      manifest,
      system.renderCss(),
    ]),
  )
    .replace(/sha256:[0-9a-f]{64}/g, 'digest')
    .replace(/(catalogVersion\\*"?:) ?\d+/g, '$1');
  expect(text).not.toContain('writingMode');
  expectDigest(
    'artifacts',
    text,
    '5e5c353724efef7d6a107ed0358e8ae36caf9046d4db940849be4910f51ca915',
  );
});
