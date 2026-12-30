/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The order of two width conditions that match together (#504, #508). */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const {
  compiler,
  emptyMutation,
  openAgentProject,
} = require('./agent-helpers');
const { differential, measure, openProject } = require('./session-helpers');

const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];
const CODE = 'PMS_MIXED_WIDTH_UNITS';

// Lengths are not admitted by default.
const propertyDomains = {
  width: {
    values: [1, 2, 3, 10, 20, 21, 22, 24].map((size) => `${size}px`),
    tokens: ['sizes'],
  },
};
const tokens = { sizes: { any: { value: '1px' } } };
const media = (query) => `@media ${query}`;
const conditionsOf = (queries) =>
  Object.fromEntries(queries.map((query, i) => [`c${i}`, media(query)]));

/** Every order of a short list. */
const permutations = (list) =>
  list.length < 2
    ? [list]
    : list.flatMap((item, i) =>
        permutations([...list.slice(0, i), ...list.slice(i + 1)]).map(
          (rest) => [item, ...rest],
        ),
      );

const tuplesOf = (injected) =>
  Object.entries(injected).map(([key, { priority, ...rule }]) => [
    key,
    rule,
    priority,
  ]);

/** The place of each query in a stylesheet, as an order of indexes. */
const orderIn = (css, queries) => {
  const at = queries.map((query) => css.lastIndexOf(`${media(query)}{`));
  if (at.includes(-1)) throw new Error(`a query is missing in ${css}`);
  return queries.map((_, i) => i).sort((a, b) => at[a] - at[b]);
};

/** The orders that every path gives, for each value order and written order. */
function ordersOf(queries) {
  const seen = new Set();
  const names = queries.map((_, i) => `c${i}`);
  const conditions = conditionsOf(queries);
  for (const styleResolution of MODES) {
    const design = compiler.buildDesignSystem(
      { systemId: 'width-order', tokens, conditions, propertyDomains },
      { styleResolution },
    );
    for (const written of [names, [...names].reverse()])
      for (const values of permutations(names.map((_, i) => `${i + 1}px`))) {
        const { injected } = compiler.compileStyles({
          registry: design.registry,
          varsByToken: design.varsByToken,
          namespaces: {
            n: {
              width: Object.fromEntries(
                written.map((name) => [name, values[names.indexOf(name)]]),
              ),
            },
          },
          options: { styleResolution },
        });
        const rules = tuplesOf(injected);
        for (const css of [
          compiler.processStylexRules(rules, { useLayers: false }),
          compiler.processStylexRules(rules, { useLayers: true }),
          [...rules]
            .sort(compiler.createRuleComparator())
            .map(([, { ltr }]) => ltr)
            .join('\n'),
          compiler.renderCss(injected),
        ])
          seen.add(orderIn(css, queries).join());
      }
  }
  return [...seen];
}

// Each list is written from the query that loses to the query that wins.
const ORDERED = {
  'min-width in rem': ['(min-width: 30rem)', '(min-width: 48rem)'],
  'min-width in em and rem': [
    '(min-width: 9em)',
    '(min-width: 30rem)',
    '(min-width: 48em)',
  ],
  'max-width in rem': ['(max-width: 48rem)', '(max-width: 9rem)'],
  'px against rem': ['(min-width: 30rem)', '(min-width: 768px)'],
  'rem against px': ['(min-width: 320px)', '(min-width: 30rem)'],
  'one width in three units': [
    '(min-width: 480px)',
    '(min-width: 30rem)',
    '(min-width: 30em)',
  ],
  'range syntax': ['(width >= 30rem)', '(48rem <= width)'],
  'range syntax, upper': ['(48rem >= width)', '(width <= 30rem)'],
  'a strict lower bound': ['(width >= 30rem)', '(width > 30rem)'],
  'a strict upper bound': ['(width <= 30rem)', '(30rem > width)'],
  'a bound with another feature': [
    '(min-width: 9rem) and (orientation: landscape)',
    '(min-width: 30rem) and (orientation: landscape)',
  ],
  'capital letters': ['(MIN-WIDTH: 9REM)', '(min-width: 30Rem)'],
  'a range inside a range': [
    '(20rem <= width <= 60rem)',
    '(min-width: 30rem) and (max-width: 50rem)',
    '(30rem <= width <= 40rem)',
  ],
  'a range against one bound': [
    '(min-width: 48rem)',
    '(max-width: 60rem)',
    '(9rem <= width <= 30rem)',
  ],
  'not, lower': ['not (max-width: 9rem)', 'not (max-width: 30rem)'],
  'not, upper': ['not (min-width: 30rem)', '(not (min-width: 9rem))'],
  // The complement of an inclusive bound is a strict one.
  'not against its inclusive bound': [
    '(min-width: 30rem)',
    'not (max-width: 30rem)',
  ],
  'not against its inclusive upper bound': [
    '(max-width: 30rem)',
    'not (min-width: 30rem)',
  ],
  'px only': ['(min-width: 480px)', '(min-width: 768px)'],
  'px only, strict': ['(width >= 480px)', '(width > 480px)'],
  'a range in px': [
    '(300px <= width <= 900px)',
    '(400px <= width <= 800px)',
    '(1000px <= width <= 1200px)',
  ],
  'a not in px': ['not (max-width: 9px)', 'not (max-width: 30px)'],
  // Without a size that can be read, the text decides.
  'a list': ['(min-width: 30rem), print', '(min-width: 9rem), print'],
  'another unit': ['(min-width: 30cm)', '(min-width: 9cm)'],
};

test.each(Object.entries(ORDERED))(
  '%s: one order for every value, written order, mode and path',
  (_name, queries) => {
    expect(ordersOf(queries)).toEqual([queries.map((_, i) => i).join()]);
  },
);

test('surrounding conditions keep the width order inside them', () => {
  const design = compiler.buildDesignSystem({
    systemId: 'width-order',
    tokens,
    propertyDomains,
    conditions: {
      ...conditionsOf(['(min-width: 9rem)', '(min-width: 30rem)']),
      grid: '@supports (display: grid)',
      hover: ':hover',
    },
  });
  for (const outer of ['grid', 'hover'])
    for (const [one, two] of [
      ['1px', '2px'],
      ['2px', '1px'],
    ]) {
      const { injected } = design.create({
        n: { [`_${outer}`]: { width: { c1: two, c0: one } } },
      });
      const css = compiler.processStylexRules(tuplesOf(injected), {});
      expect(css.indexOf('9rem')).toBeLessThan(css.indexOf('30rem'));
    }
});

test.each([
  [
    'media',
    '@media (prefers-color-scheme: dark)',
    ['(min-width: 30rem)', '(min-width: 48rem)'],
  ],
  [
    'container',
    '@container (min-width: 1px)',
    ['(min-width: 30rem)', '(min-width: 768px)'],
  ],
  [
    'supports',
    '@supports (display: grid)',
    ['(400px <= width <= 900px)', '(500px <= width <= 800px)'],
  ],
  [
    'state',
    ':empty',
    ['(400px <= width <= 900px)', '(500px <= width <= 800px)'],
  ],
  [
    'equal lower ends',
    '@media (prefers-color-scheme: dark)',
    ['(30em <= width <= 48em)', '(30rem <= width <= 40rem)'],
  ],
  [
    'condition without a width',
    '@media (prefers-color-scheme: dark)',
    ['(min-width: 48rem)', '(prefers-reduced-motion: reduce)'],
  ],
  [
    'condition without a width beside a shared width',
    '@media (min-width: 30rem)',
    ['(min-width: 48rem)', '(prefers-reduced-motion: reduce)'],
  ],
  [
    'condition without a width beside a shared maximum',
    '@media (max-width: 90rem)',
    ['(max-width: 768px)', '(orientation: portrait)'],
  ],
])(
  'nested %s rules retain both queries in width order',
  (_name, outer, queries) => {
    const design = compiler.buildDesignSystem({
      systemId: 'nested-width-order',
      tokens,
      propertyDomains,
      conditions: { outer, ...conditionsOf(queries) },
    });
    const { injected } = design.create({
      n: { width: { outer: { c1: '20px', c0: '24px' } } },
    });
    const rules = tuplesOf(injected);
    for (const css of [
      compiler.processStylexRules(rules, { useLayers: false }),
      compiler.processStylexRules(rules, { useLayers: true }),
      compiler.renderCss(injected),
    ]) {
      expect(orderIn(css, queries)).toEqual([0, 1]);
    }
  },
);

// One block of a normalized style holds every property under its condition.
test.each([
  ['container', '@container (min-width: 1px)'],
  ['media', '@media print'],
])(
  'a condition nested in a %s does not change with another property',
  (_name, outer) => {
    const one = '@media (prefers-color-scheme: dark)';
    const queries = [
      '@media (prefers-contrast: more)',
      '@media (min-width: 480px)',
      '@media (400px <= width <= 900px)',
    ];
    for (const styleResolution of MODES)
      for (const other of queries) {
        const design = compiler.buildDesignSystem(
          {
            systemId: 'nested-properties',
            tokens,
            propertyDomains: {
              ...propertyDomains,
              height: propertyDomains.width,
            },
            conditions: { outer, one, other },
          },
          { styleResolution },
        );
        const { injected } = design.create({
          n: {
            width: { outer: { one: '20px' } },
            height: { outer: { other: '24px' } },
          },
        });
        const preludes = Object.values(injected)
          .map(({ ltr }) => ltr)
          .filter((ltr) => /\{(?:width|height):/.test(ltr))
          .map((ltr) => ltr.match(/@media [^{]+|@container [^{]+/g).sort());
        expect(preludes).toHaveLength(2);
        expect(preludes).toContainEqual([outer, one].sort());
        expect(preludes).toContainEqual([outer, other].sort());
      }
  },
);

test('the comparator is a total order over mixed keys', () => {
  const bounds = ['0', '29px', '480px', '481px', '30rem', '30em', '9rem'];
  const preludes = [
    ...bounds.flatMap((size) => [
      `(min-width: ${size})`,
      `(max-width: ${size})`,
      `not (min-width: ${size})`,
      ...(size === '0'
        ? []
        : [`(width > ${size})`, `(${size} >= width)`, `(${size} > width)`]),
    ]),
    '(9rem <= width <= 30rem)',
    '(100px <= width <= 30rem)',
    '(100px <= width <= 480px)',
    '(9rem < width < 480px)',
    '(min-width: 30rem), print',
    '(min-width: 30cm)',
    '(orientation: landscape)',
    '(prefers-contrast: more)',
    'screen',
    '(min-width: 30rem) and (orientation: landscape)',
  ].map(media);
  const rules = preludes.flatMap((prelude, i) =>
    ['1px', '2px'].flatMap((value) => [
      [`a${i}${value}`, { ltr: `${prelude}{.a{width:${value}}}` }, 4200],
      [
        `b${i}${value}`,
        { ltr: `@supports (x:y){${prelude}{.a{width:${value}}}}` },
        4200,
      ],
    ]),
  );
  const nested = preludes.slice(-12).flatMap((prelude, i) =>
    ['1px', '2px'].flatMap((value) => [
      [
        `c${i}${value}`,
        { ltr: `@media (min-height: 1px){${prelude}{.a{width:${value}}}}` },
        4200,
      ],
      [
        `d${i}${value}`,
        { ltr: `${prelude}{@media (max-width: 1000px){.a{width:${value}}}}` },
        4200,
      ],
      [
        `e${i}${value}`,
        { ltr: `${prelude}{.a.a:empty{width:${value}}}` },
        4200,
      ],
    ]),
  );
  rules.push(...nested);
  rules.push(
    ['plain', { ltr: '.a{width:1px}' }, 4200],
    ['other', { ltr: '@media (min-width: 9rem){.a{height:1px}}' }, 4200],
    ['light', { ltr: '@media (min-width: 9rem){.a{width:1px}}' }, 4000],
  );
  // Distinct context text can compare equal under locale collation.
  for (const [family, size, value] of [
    ['K', '9rem', '30px'],
    ['K', '48rem', '10px'],
    ['K', '30rem', '20px'],
  ]) {
    rules.push([
      `font-${family}-${size}`,
      {
        ltr: `@supports (font-family: ${family}){@media (min-width: ${size}){.a{width:${value}}}}`,
      },
      4200,
    ]);
  }
  const compare = compiler.createRuleComparator();
  const table = rules.map((a) => rules.map((b) => Math.sign(compare(a, b))));
  const count = rules.length;
  const faults = [];
  for (let a = 0; a < count; a += 1)
    for (let b = 0; b < count; b += 1) {
      if (table[a][b] !== -table[b][a] || (table[a][b] === 0) !== (a === b))
        faults.push(['antisymmetric', a, b]);
      if (table[a][b] > 0) continue;
      for (let c = 0; c < count; c += 1)
        if (table[b][c] <= 0 && table[a][c] > 0)
          faults.push(['transitive', a, b, c]);
    }
  expect(faults).toEqual([]);

  // The same stylesheet for each input order. A fixed seed gives a fixed run.
  let seed = 504;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const expected = compiler.processStylexRules(rules, {});
  for (let run = 0; run < 20; run += 1) {
    const shuffled = [...rules];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    expect(compiler.processStylexRules(shuffled, {})).toBe(expected);
  }
});

// ------------------------------------------------------------- the work ---

test('the number of parsed queries does not grow with the declarations', () => {
  const parsed = (units, size, outer) => {
    const queries = units.map((unit) => `(min-width: ${unit})`);
    const map = (i) => {
      const arms = Object.fromEntries(
        queries.map((_, k) => [`c${k}`, (((i + k) % 20) * 5) / 100]),
      );
      return outer == null ? arms : { outer: arms };
    };
    const list = Array.from({ length: size }, (_, i) => i);
    const { counters } = measure(() => {
      const design = compiler.buildDesignSystem({
        systemId: 'width-work',
        conditions: {
          ...conditionsOf(queries),
          ...(outer == null ? {} : { outer }),
        },
        tokens: {
          opacities: Object.fromEntries(
            list.map((i) => [`t${i}`, { value: { default: '1', ...map(i) } }]),
          ),
        },
        recipes: Object.fromEntries(
          list.map((i) => [`r${i}`, { base: { opacity: map(i) } }]),
        ),
      });
      // One call for each declaration, as in many files.
      for (const i of list) design.create({ n: { opacity: map(i) } });
      compiler.processStylexRules(tuplesOf(design.injected), {});
      return design;
    });
    return counters.width_queries_parsed;
  };
  for (const units of [
    ['480px', '768px'],
    ['30rem', '48rem'],
    ['30rem', '48rem', '900px'],
  ]) {
    // Once for the design system and once for the sort of the stylesheet, which
    // the next sorts of the process keep.
    for (const outer of [null, '@media (min-height: 1px)']) {
      const queries = units.length + (outer == null ? 0 : 1);
      expect(parsed(units, 2, outer)).toBeLessThanOrEqual(2 * queries);
      const count = parsed(units, 2, outer);
      expect(count).toBeLessThanOrEqual(queries);
      expect(parsed(units, 40, outer)).toBe(count);
    }
  }
});

// ------------------------------------------------------------- the browser ---

test('Chromium computes the value of the expected width', () => {
  const units = {
    px: ['200px', '480px', '768px'],
    rem: ['9rem', '30rem', '48rem'],
    em: ['9em', '30em', '48em'],
    mixed: ['200px', '30rem', '768px'],
    'mixed em': ['9em', '480px', '48rem'],
  };
  const pixels = (size) => parseFloat(size) * (/r?em$/.test(size) ? 16 : 1);
  const forms = {
    min: (size) => `(min-width: ${size})`,
    max: (size) => `(max-width: ${size})`,
    'range from': (size) => `(width >= ${size})`,
    'range to': (size) => `(${size} >= width)`,
  };
  const frames = [];
  const cases = [];
  for (const [unit, all] of Object.entries(units))
    for (const [form, query] of Object.entries(forms))
      for (const sizes of [all.slice(1), all])
        for (const reverse of [false, true]) {
          const upper = form === 'max' || form === 'range to';
          // The values 20, 21, 22 from the small width to the large one, or the
          // other way round. The map is written from the large width.
          const valueAt = (i) => 20 + (reverse ? sizes.length - 1 - i : i);
          const map = (base, value) =>
            Object.fromEntries([
              [base, value(10)],
              ...sizes.map((_, i) => [`c${i}`, value(valueAt(i))]).reverse(),
            ]);
          const pixel = (value) => `${value}px`;
          const design = compiler.buildDesignSystem({
            systemId: 'width-order',
            propertyDomains,
            conditions: conditionsOf(sizes.map(query)),
            tokens: { sizes: { fluid: { value: map('default', pixel) } } },
            recipes: { box: { base: { width: map('base', pixel) } } },
          });
          const { compiled } = design.create({
            style: { width: map('base', pixel) },
            token: { width: compiler.token('sizes.fluid') },
          });
          const classes = [
            design.props(compiled.style).className,
            design.props(design.recipes.box()).className,
            design.props(compiled.token).className,
          ];
          const rules = tuplesOf(design.injected);
          for (const useLayers of [false, true]) {
            const css = compiler.processStylexRules(rules, { useLayers });
            frames.push(
              `<!doctype html><style>${css}</style>${classes
                .map((name) => `<div class="${name}"></div>`)
                .join('')}`,
            );
            cases.push({ unit, form, sizes, reverse, upper, valueAt });
          }
        }
  const widths = [100, 300, 600, 900];
  const report = chromiumWidths(frames, widths);
  const wrong = [];
  report.forEach((actual, position) => {
    const width = widths[Math.floor(position / cases.length)];
    const { valueAt, sizes, upper, ...rest } = cases[position % cases.length];
    const matching = sizes
      .map((size, i) => [pixels(size), i])
      .filter(([size]) => (upper ? width <= size : width >= size));
    const winner = upper ? matching[0] : matching.at(-1);
    const expected = `${winner == null ? 10 : valueAt(winner[1])}px`;
    if (actual.length !== 3 || actual.some((value) => value !== expected))
      wrong.push({ ...rest, sizes, width, expected, actual });
  });
  expect(wrong).toEqual([]);
  // 5 units, 4 forms, 2 or 3 bounds, 2 value orders, 2 layer modes, 4 widths.
  expect(report).toHaveLength(5 * 4 * 2 * 2 * 2 * 4);
}, 90000);

function chromiumWidths(frames, widths) {
  const html = `<!doctype html><title></title><body><script>
const frames=${JSON.stringify(frames).replaceAll('<', '\\u003c')};
const out=[];
for(const width of ${JSON.stringify(widths)}){
  const frame=document.createElement('iframe');
      frame.style.cssText='width:'+width+'px;height:300px;border:0;color-scheme:dark';
  document.body.append(frame);
  for(const text of frames){
    const inner=frame.contentDocument;
    inner.open();inner.write(text);inner.close();
    out.push([...inner.querySelectorAll('div')].map(el=>frame.contentWindow.getComputedStyle(el).width));
  }
  frame.remove();
}
document.title=JSON.stringify(out);
</script>`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-width-browser-'));
  try {
    const file = path.join(profile, 'cases.html');
    fs.writeFileSync(file, html);
    const child = spawnSync(
      process.env.PMS_CHROMIUM ?? 'chromium',
      [
        '--headless',
        '--disable-gpu',
        '--dump-dom',
        `--user-data-dir=${profile}`,
        pathToFileURL(file).href,
      ],
      { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(child.stderr || String(child.error));
    return JSON.parse(child.stdout.match(/<title>(.*?)<\/title>/s)[1]);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

test('Chromium computes the expected value of nested width conditions', () => {
  const surrounding = {
    dark: media('(prefers-color-scheme: dark)'),
    tall: media('(min-height: 1px)'),
    viewport: media('(max-width: 1000px)'),
    box: '@container (min-width: 1px)',
    grid: '@supports (display: grid)',
    empty: ':empty',
  };
  const paths = [
    ['dark'],
    ['tall'],
    ['viewport'],
    ['box'],
    ['grid'],
    ['empty'],
    ['empty', 'grid', 'box', 'tall', 'dark'],
    ['grid', 'tall', 'dark'],
  ];
  // Expected arm at 400, 550, 690 and 900 pixels. Index 0 is the base.
  const widths = [400, 550, 690, 900];
  const pairs = [
    ['(min-width: 30rem)', '(min-width: 48rem)', [0, 1, 1, 2]],
    ['(min-width: 480px)', '(min-width: 48em)', [0, 1, 1, 2]],
    ['(max-width: 768px)', '(max-width: 30em)', [2, 1, 1, 0]],
    ['(480px <= width <= 1000px)', '(768px <= width <= 950px)', [0, 1, 1, 2]],
    ['(30em <= width <= 48em)', '(30rem <= width <= 40rem)', [0, 2, 1, 0]],
    ['not (max-width: 480px)', 'not (max-width: 768px)', [0, 1, 1, 2]],
  ];
  const cases = [];
  const frames = [];
  for (const outer of paths)
    for (const [first, second, winners] of pairs)
      for (const styleResolution of MODES)
        for (const reverseWritten of [false, true])
          for (const values of [
            [10, 20, 24],
            [10, 24, 20],
          ]) {
            const wrap = (inner) =>
              outer.reduceRight((value, key) => ({ [key]: value }), inner);
            const map = (base) => {
              const [fallback, a, b] = values.map((n) => `${n}px`);
              return reverseWritten
                ? { [base]: fallback, c1: wrap(b), c0: wrap(a) }
                : { [base]: fallback, ...wrap({ c0: a, c1: b }) };
            };
            const usesToken =
              !outer.includes('box') && !outer.includes('empty');
            const design = compiler.buildDesignSystem(
              {
                systemId: 'nested-width-order',
                propertyDomains,
                conditions: {
                  ...surrounding,
                  ...conditionsOf([first, second]),
                },
                tokens: usesToken
                  ? { sizes: { fluid: { value: map('default') } } }
                  : tokens,
                recipes: { box: { base: { width: map('base') } } },
              },
              { styleResolution },
            );
            const { compiled } = design.create({
              style: { width: map('base') },
              ...(usesToken
                ? { token: { width: compiler.token('sizes.fluid') } }
                : {}),
            });
            const classes = [
              design.props(compiled.style).className,
              design.props(design.recipes.box()).className,
              ...(usesToken ? [design.props(compiled.token).className] : []),
            ];
            const rules = tuplesOf(design.injected);
            const sheets = {
              plain: compiler.processStylexRules(rules, { useLayers: false }),
              layers: compiler.processStylexRules(rules, { useLayers: true }),
              render: compiler.renderCss(design.injected),
            };
            for (const [emitter, css] of Object.entries(sheets)) {
              frames.push(
                `<!doctype html><style>:root{color-scheme:dark}${css}</style>` +
                  '<section style="container-type:inline-size">' +
                  classes
                    .map((name) => `<div class="${name}"></div>`)
                    .join('') +
                  '</section>',
              );
              cases.push({
                outer: outer.join('/'),
                first,
                second,
                winners,
                values,
                styleResolution,
                reverseWritten,
                emitter,
                elements: classes.length,
              });
            }
          }
  const report = chromiumWidths(frames, widths);
  expect(report).toHaveLength(
    paths.length * pairs.length * 3 * 2 * 2 * 3 * widths.length,
  );
  const failures = new Map();
  report.forEach((actual, index) => {
    const { winners, values, elements, ...scenario } =
      cases[index % cases.length];
    const viewport = Math.floor(index / cases.length);
    const expected = `${values[winners[viewport]]}px`;
    if (
      actual.length !== elements ||
      actual.some((value) => value !== expected)
    ) {
      const { outer } = scenario;
      if (!failures.has(outer))
        failures.set(outer, {
          ...scenario,
          expected,
          actual,
          width: widths[viewport],
        });
    }
  });
  expect([...failures.values()]).toEqual([]);
}, 120000);

// ------------------------------------------------------------- the session ---

const PAGE_HEAD =
  "import { create, props, token } from '../generated/design.pandamstyle';\n";
const WIDTHS = {
  medium: media('(min-width: 30rem)'),
  wide: media('(min-width: 768px)'),
  larger: media('(min-width: 60rem)'),
};

const mixed = (records) => records.filter(({ code }) => code === CODE);

async function check(edit, pages = {}) {
  const project = await openAgentProject();
  try {
    for (const [file, body] of Object.entries(pages))
      fs.writeFileSync(project.fixture.src(file), PAGE_HEAD + body);
    const definition = project.definition();
    Object.assign(definition.conditions, WIDTHS);
    edit(definition);
    const revision = await project.revision();
    await project.session.applyChanges({
      ...emptyMutation(revision),
      definition,
    });
    const response = await project.dispatch(
      'check',
      { rev: await project.revision() },
      { view: 'detail' },
    );
    return response.result.document;
  } finally {
    await project.close();
  }
}

test('one located warning for a pair of units, and none for one unit', async () => {
  const page = (map) =>
    `export const s = create({\n  box: { display: ${map} },\n});\n`;
  const document = await check(() => {}, {
    'src/z.tsx': page("{ medium: 'flex', wide: 'grid' }"),
    'src/b.tsx': page("{ medium: 'flex', larger: 'grid' }"),
    'src/a.tsx': page("{ wide: 'grid', medium: 'flex' }"),
  });
  expect(document.ok).toBe(true);
  const records = mixed(document.diagnostics);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    severity: 'warning',
    rule: 'conditions.mixed-width-units',
    source: { file: 'src/a.tsx', line: 3 },
    context: {
      property: 'display',
      conditionPaths: [['medium'], ['wide']],
      winner: ['wide'],
    },
  });
}, 60000);

test.each([
  ['larger', ['medium', 'wide'], 'wide'],
  ['medium', ['wide', 'larger'], 'larger'],
])(
  'a shared width around a pair of units (%s) keeps the warning',
  async (outer, arms, winner) => {
    const map = Object.fromEntries(
      arms.map((arm, i) => [arm, ['flex', 'grid'][i]]),
    );
    const document = await check((definition) => {
      definition.recipes.shared = { base: { display: { [outer]: map } } };
    });
    expect(document.ok).toBe(true);
    const records = mixed(document.diagnostics);
    expect(records).toHaveLength(1);
    expect(records[0].context.winner.toSorted()).toEqual(
      [outer, winner].sort(),
    );
  },
  60000,
);

test('a private recipe or token names no condition in its warning', async () => {
  const map = { medium: 'flex', wide: 'grid' };
  const sizes = { medium: '20px', wide: '24px' };
  const cases = [
    [
      'public',
      (definition) => {
        definition.recipes.sentinel = { base: { display: map } };
      },
      'recipes',
    ],
    [
      'private',
      (definition) => {
        definition.recipes.sentinel = {
          visibility: 'private',
          base: { display: map },
        };
      },
    ],
    [
      'public',
      (definition) => {
        definition.tokens.sizes = {
          ...definition.tokens.sizes,
          sentinel: { value: { default: '1px', ...sizes } },
        };
      },
    ],
    [
      'private',
      (definition) => {
        definition.tokens.sizes = {
          ...definition.tokens.sizes,
          sentinel: {
            visibility: 'private',
            value: { default: '1px', ...sizes },
          },
        };
      },
    ],
  ];
  for (const [visibility, edit] of cases) {
    const document = await check(edit);
    expect(document.ok).toBe(true);
    const records = mixed(document.diagnostics);
    expect(records).toHaveLength(1);
    const text = JSON.stringify(records[0]);
    if (visibility === 'public') {
      expect(records[0].context.winner).toEqual(['wide']);
      expect(text).toContain('sentinel');
    } else {
      expect(text).not.toMatch(/sentinel|medium|wide/);
    }
  }
}, 120000);

test('the warning goes when an edit removes an arm, and comes back with it', () => {
  const project = openProject('valid');
  const source = fs.readFileSync(project.sharedDefinitionPath, 'utf8');
  fs.writeFileSync(
    project.sharedDefinitionPath,
    source.replace(
      'conditions: {',
      `conditions: { ...${JSON.stringify(WIDTHS)},`,
    ),
  );
  const definition = project.reloadDefinition();
  const step = (map, changes = {}) => {
    fs.writeFileSync(
      project.src('src/width-order.tsx'),
      `${PAGE_HEAD}export const s = create({ box: { display: ${map} } });\n`,
    );
    const { findings, validation } = differential(project, map, changes);
    expect(findings).toEqual([]);
    expect(validation.ok).toBe(true);
    return mixed(validation.diagnostics).length;
  };
  const both = "{ medium: 'flex', wide: 'grid' }";
  expect(step(both, { definition })).toBe(1);
  expect(step("{ medium: 'flex' }")).toBe(0);
  expect(step("{ medium: 'flex', larger: 'grid' }")).toBe(0);
  expect(step(both)).toBe(1);
}, 60000);

test('the session and the full build agree, also after an edit', () => {
  for (const useCSSLayers of [false, true]) {
    const project = openProject('valid', { useCSSLayers });
    project.setBuildOption('useCSSLayers', useCSSLayers);
    const page = (medium, wide) =>
      fs.writeFileSync(
        project.src('src/width-order.tsx'),
        `${PAGE_HEAD}export const s = create({ box: { display: { medium: '${medium}', wide: '${wide}' } } });\n`,
      );
    // The full build reads the definition from its file.
    const source = fs.readFileSync(project.sharedDefinitionPath, 'utf8');
    expect(source).toContain('conditions: {');
    fs.writeFileSync(
      project.sharedDefinitionPath,
      source.replace(
        'conditions: {',
        `conditions: { ...${JSON.stringify(WIDTHS)},`,
      ),
    );
    const definition = project.reloadDefinition();
    page('flex', 'grid');
    const steps = [
      ['start', { definition }],
      ['the values in the other order', {}],
    ];
    for (const [label, changes] of steps) {
      if (label !== 'start') page('grid', 'flex');
      const { findings, validation } = differential(project, label, changes);
      expect(findings).toEqual([]);
      expect(validation.ok).toBe(true);
      expect(mixed(validation.diagnostics)).toHaveLength(1);
      const css = fs.readFileSync(
        path.join(project.outDir, 'styles.css'),
        'utf8',
      );
      const at = (value, query) =>
        css.search(new RegExp(`${query}[^{]*\\{[^{]*\\{display:${value}`));
      const [medium, wide] =
        label === 'start' ? ['flex', 'grid'] : ['grid', 'flex'];
      expect(at(medium, '30rem')).toBeGreaterThan(-1);
      expect(at(medium, '30rem')).toBeLessThan(at(wide, '768px'));
    }
  }
}, 120000);

test.each(MODES)(
  'nested styles, recipes and tokens publish in width order in %s',
  (styleResolution) => {
    for (const useCSSLayers of [false, true]) {
      const engineOptions = { styleResolution };
      const project = openProject('valid', { useCSSLayers, engineOptions });
      project.setBuildOption('useCSSLayers', useCSSLayers);
      project.setBuildOption('engineOptions', engineOptions);
      const source = fs.readFileSync(project.sharedDefinitionPath, 'utf8');
      fs.writeFileSync(
        project.sharedDefinitionPath,
        source
          .replace(
            'conditions: {',
            `conditions: {
            ...${JSON.stringify(WIDTHS)},
            dim: '@media (prefers-color-scheme: dark)',
            box: '@container (min-width: 1px)',`,
          )
          .replace(
            'recipes: {',
            `recipes: {
            reordered: { base: { display: { dim: { wide: 'flex', medium: 'grid' } } } },`,
          )
          .replace(
            'spacing: {',
            `spacing: {
            fluid: { value: { default: '2px', dim: { wide: '12px', medium: '28px' } } },`,
          ),
      );
      const definition = project.reloadDefinition();
      const file = project.src('src/nested-width-order.tsx');
      const live = (arms) =>
        fs.writeFileSync(
          file,
          PAGE_HEAD +
            `export const s = create({
          box: { opacity: { box: ${arms} }, padding: token('spacing.fluid') },
        });`,
        );
      const css = () =>
        fs.readFileSync(path.join(project.outDir, 'styles.css'), 'utf8');
      const ordered = (text, context, [first, second]) => {
        const lines = text.split('\n').filter((line) => line.includes(context));
        const pos = (query, value) =>
          lines.findIndex(
            (line) => line.includes(query) && line.includes(value),
          );
        expect(pos('30rem', first)).toBeGreaterThanOrEqual(0);
        expect(pos('768px', second)).toBeGreaterThan(pos('30rem', first));
      };
      for (const [label, arms, values, changes] of [
        ['start', '{ wide: 0.2, medium: 0.6 }', ['0.6', '0.2'], { definition }],
        ['edit', '{ medium: 0.2, wide: 0.6 }', ['0.2', '0.6'], {}],
      ]) {
        live(arms);
        const { findings, validation } = differential(project, label, changes);
        expect(findings).toEqual([]);
        expect(validation.ok).toBe(true);
        expect(
          mixed(validation.diagnostics).map(({ context }) => context.winner),
        ).toEqual([
          ['box', 'wide'],
          ['dim', 'wide'],
        ]);
        const text = css().replaceAll('opacity:.', 'opacity:0.');
        ordered(
          text,
          '@container',
          values.map((value) => `opacity:${value}`),
        );
        ordered(text, 'color-scheme', ['display:grid', 'display:flex']);
        ordered(text, 'color-scheme', [':28px;', ':12px;']);
      }
      fs.unlinkSync(file);
      const { findings, validation } = differential(project, 'remove page');
      expect(findings).toEqual([]);
      expect(validation.ok).toBe(true);
      expect(css()).not.toContain('@container');
      expect(mixed(validation.diagnostics)).toHaveLength(1);
    }
  },
  120000,
);
