/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.2 (#69): what the patterns render in Chromium, and what the reference
 * says to write instead of the other upstream patterns.
 *
 * Each case is rendered twice, with the classes of the compiler and with plain
 * CSS written by hand, in four directions, two windows and two themes. Every
 * marked element must have the same box and the same computed values. A case
 * can also have `holds`: what must be true of the boxes, whatever the CSS says.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { loadCompiler } = require('./session-helpers');
const { PATTERNS, definitionOf, open } = require('./pattern-fixture.cjs');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';

const MODES = {
  ltr: 'writing-mode:horizontal-tb;direction:ltr',
  rtl: 'writing-mode:horizontal-tb;direction:rtl',
  'vertical-rl': 'writing-mode:vertical-rl;direction:ltr',
  'vertical-lr': 'writing-mode:vertical-lr;direction:ltr',
};
const WINDOWS = ['500,900', '1280,900'];
const WIDE = '@media (min-width: 48rem)';

const base = definitionOf(PATTERNS, {
  propertyDomains: {
    flexWrap: { values: ['wrap'] },
    aspectRatio: { values: ['auto'], tokens: ['ratios'] },
    objectFit: { values: ['cover', 'contain'] },
    gridColumn: { values: ['auto', 'span 2', '1 / -1'] },
    alignSelf: { values: ['flex-start', 'stretch'] },
    justifySelf: { values: ['stretch'] },
  },
});

// Two values of a pattern, or a pattern and nothing, as the variants of a
// responsive recipe (#68). One style of a static page could not hold both.
const inRecipe = (id, parameters) => compiler.patternStyles(id, parameters);
const PAIRS = {
  bleed: [{}, inRecipe('bleed', { inline: token('spacing.m') })],
  divider: [
    inRecipe('divider', { thickness: token('borderWidths.thick') }),
    inRecipe('divider', {
      orientation: 'vertical',
      color: token('colors.line'),
    }),
  ],
  visuallyHidden: [inRecipe('visuallyHidden'), {}],
  skipLink: [inRecipe('visuallyHidden', { when: 'unfocused' }), {}],
  float: [
    inRecipe('float'),
    inRecipe('float', {
      placement: 'bottom-start',
      offsetInline: token('spacing.s'),
    }),
  ],
  container: [
    inRecipe('container', { size: token('sizes.page') }),
    inRecipe('container', {
      size: token('sizes.wide'),
      gutter: token('spacing.m'),
    }),
  ],
  queryContainer: [{}, inRecipe('queryContainer', { name: 'card' })],
  linkOverlay: [{}, inRecipe('linkOverlay')],
};
const definition = {
  ...base,
  tokens: {
    ...base.tokens,
    ratios: { video: open('16 / 9') },
    radii: { round: open('9999px') },
    sizes: { ...base.tokens.sizes, dot: open('40px') },
  },
  resources: {
    ...base.resources,
    fit: {
      kind: 'tracks',
      value: [{ repeat: 'auto-fit', tracks: [{ min: '90px', max: '1fr' }] }],
    },
  },
  recipes: Object.fromEntries(
    Object.entries(PAIRS).map(([id, [narrow, wide]]) => [
      id,
      { responsive: ['wide'], variants: { kind: { narrow, wide } } },
    ]),
  ),
};
const system = compiler.buildDesignSystem(definition);
const s = token('spacing.s');
const m = token('spacing.m');
const n = token('spacing.n');
const dot = token('sizes.dot');

const pattern = (id, parameters) => ({ id, parameters });
/** The classes of patterns and styles, applied in this order. */
function classesOf(parts) {
  return props(
    parts.map((part) => {
      if (part.recipe != null)
        return system.recipes[part.recipe]({ kind: part.kind });
      const { compiled } = system.create({
        x:
          part.id == null
            ? part
            : compiler.createPatternIR(part.id, part.parameters, {
                registry: system.registry,
                refKind: 'author',
              }).declarations,
      });
      return toStyleRef(compiled.x, system.registry.systemId);
    }),
  ).className;
}

const WORDS = 'some longer words that have to wrap in a narrow box';
const CONTENTS = { short: 'a', long: `${WORDS}, ${WORDS}` };
const PARENTS = {
  block: 'inline-size:460px;block-size:200px',
  column:
    'display:flex;flex-direction:column;inline-size:460px;block-size:200px',
  row: 'display:flex;inline-size:460px;block-size:200px',
  grid: 'display:grid;inline-size:460px;block-size:200px',
  narrow: 'inline-size:160px',
};
const cases = [];
/** `styles`: by name, the parts of the compiler and the CSS written by hand. */
const add = (name, styles, html, holds = null) =>
  cases.push({ name, styles, html, holds });

for (const [parent, css] of Object.entries(PARENTS))
  for (const [size, text] of Object.entries(CONTENTS)) {
    add(
      `container ${parent} ${size}`,
      {
        a: [
          [pattern('container', { size: token('sizes.page'), gutter: m })],
          'box-sizing:border-box;inline-size:100%;max-inline-size:300px;margin-inline:auto;padding-inline:var(--m)',
        ],
      },
      ({ a }) =>
        `<div m p style="${css}"><div m x class="${a}">${text}</div></div>`,
      'centred',
    );
    add(
      `container responsive ${parent} ${size}`,
      {
        a: [
          [
            pattern('container', {
              size: { base: token('sizes.page'), wide: token('sizes.wide') },
              gutter: { wide: m },
            }),
          ],
          'box-sizing:border-box;inline-size:100%;max-inline-size:300px;margin-inline:auto',
          'max-inline-size:420px;padding-inline:var(--m)',
        ],
      },
      ({ a }) =>
        `<div m p style="${css}"><div m x class="${a}">${text}</div></div>`,
      'centred',
    );
  }

const HORIZONTAL =
  'margin:0;align-self:stretch;border:0 solid;border-block-start-width:1px';
for (const tag of ['hr', 'div role="separator"']) {
  const end = tag === 'hr' ? '' : '</div>';
  for (const [align, own] of [
    ['stretch', 'stretch'],
    ['center', 'center'],
  ])
    add(
      `divider in a column, ${align}, ${tag}`,
      {
        p: [
          [pattern('stack', { gap: s, align })],
          `display:flex;flex-direction:column;align-items:${own};justify-content:flex-start;gap:7px`,
        ],
        a: [[pattern('divider')], HORIZONTAL],
      },
      ({ p, a }) =>
        `<div m p class="${p}" style="inline-size:200px"><i m>one</i><${tag} m x class="${a}">${end}<i m>two</i></div>`,
      'fullInline',
    );
  add(
    `divider in a centred row, ${tag}`,
    {
      p: [
        [pattern('inline', { gap: s })],
        'display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:7px',
      ],
      a: [
        [
          pattern('divider', {
            orientation: 'vertical',
            thickness: token('borderWidths.thick'),
            color: token('colors.line'),
          }),
        ],
        'margin:0;align-self:stretch;border:0 solid rgb(200, 0, 0);border-inline-start-width:5px',
      ],
    },
    ({ p, a }) =>
      `<div m p class="${p}" style="inline-size:200px"><i m style="block-size:50px">one</i><${tag} m x class="${a}">${end}<i m>two</i></div>`,
    'fullBlock',
  );
  add(
    `divider that turns, ${tag}`,
    {
      p: [
        [pattern('inline')],
        'display:flex;flex-direction:row;align-items:center;justify-content:flex-start',
      ],
      a: [
        [
          pattern('divider', {
            orientation: { base: 'horizontal', wide: 'vertical' },
          }),
        ],
        HORIZONTAL,
        'border-block-start-width:0;border-inline-start-width:1px',
      ],
    },
    ({ p, a }) =>
      `<div m p class="${p}"><i m>one</i><${tag} m x class="${a}">${end}</div>`,
  );
}

// The place, then the point of the parent in shares of its two axes.
const POINTS = {
  top: 0,
  start: 0,
  middle: 0.5,
  center: 0.5,
  bottom: 1,
  end: 1,
};
const FLOAT =
  'position:absolute;display:grid;justify-content:center;align-content:center;inline-size:0;block-size:0;white-space:nowrap';
const BADGES = {
  text: '<b m x>two words</b>',
  sized: '<b m x style="inline-size:50px;block-size:30px">x</b>',
  image: '<img m x width="24" height="30" alt="">',
  button: '<button m x>9</button>',
};
for (const block of ['top', 'middle', 'bottom'])
  for (const inline of ['start', 'center', 'end'])
    for (const [offset, [reference, pixels]] of Object.entries({
      none: [null, 0],
      inside: [s, 7],
      outside: [n, -11],
    })) {
      const side = (axis, value) =>
        POINTS[value] === 0.5
          ? `inset-${axis}-start:50%`
          : `inset-${axis}-${POINTS[value] === 0 ? 'start' : 'end'}:${pixels}px`;
      const badges = offset === 'none' ? Object.keys(BADGES) : ['text'];
      for (const badge of badges)
        add(
          `float ${block}-${inline} ${offset} ${badge}`,
          {
            a: [
              [
                pattern('float', {
                  placement: `${block}-${inline}`,
                  ...(reference == null
                    ? {}
                    : { offsetBlock: reference, offsetInline: reference }),
                }),
              ],
              `${FLOAT};${side('block', block)};${side('inline', inline)}`,
            ],
          },
          ({ a }) =>
            `<div m p style="position:relative;inline-size:180px;block-size:90px;margin:40px"><span m class="${a}">${BADGES[badge]}</span></div>`,
          ['onPoint', POINTS[block], POINTS[inline], pixels],
        );
    }
add(
  'float that moves',
  {
    a: [
      [
        pattern('float', {
          placement: { base: 'top-end', wide: 'bottom-start' },
          offsetInline: s,
        }),
      ],
      `${FLOAT};inset-block-start:0;inset-inline-end:7px`,
      'inset-block:auto 0;inset-inline:7px auto',
    ],
  },
  ({ a }) =>
    `<div m style="position:relative;inline-size:180px;block-size:90px;margin:40px"><span m class="${a}">${BADGES.text}</span></div>`,
);

for (const [parent, css] of Object.entries({
  block: '',
  column: 'display:flex;flex-direction:column;',
  grid: 'display:grid;',
}))
  for (const [size, text] of Object.entries(CONTENTS)) {
    add(
      `bleed ${parent} ${size}`,
      {
        p: [
          [pattern('box', { paddingInline: m, paddingBlock: s })],
          'box-sizing:border-box;padding-inline:var(--m);padding-block:7px',
        ],
        a: [
          [pattern('bleed', { inline: m, block: s })],
          'margin-inline:calc(var(--m) * -1);margin-block:-7px',
        ],
      },
      ({ p, a }) =>
        `<div m p class="${p}" style="${css}inline-size:240px;overflow:hidden"><div m x class="${a}">${text}</div></div>`,
      'fullInline',
    );
    add(
      `bleed responsive ${parent} ${size}`,
      {
        a: [
          [pattern('bleed', { inline: { wide: m } })],
          '',
          'margin-inline:calc(var(--m) * -1)',
        ],
      },
      ({ a }) =>
        `<div m style="${css}inline-size:240px;padding-inline:40px"><div m class="${a}">${text}</div></div>`,
    );
  }

const HIDDEN =
  'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
for (const [what, html] of Object.entries({
  text: (a) => `<span m x class="${a}">${WORDS}</span>`,
  heading: (a) => `<h2 m x class="${a}">Title</h2>`,
  checkbox: (a) => `<input m x type="checkbox" class="${a}">`,
  file: (a) => `<input m x type="file" class="${a}">`,
  button: (a) => `<button m x class="${a}">Save</button>`,
  nested: (a) => `<div m x class="${a}"><a href="#n">link</a><p>text</p></div>`,
})) {
  add(
    `visuallyHidden ${what}`,
    { a: [[pattern('visuallyHidden')], HIDDEN] },
    ({ a }) =>
      `<div m p style="position:relative;inline-size:200px"><i m>before</i>${html(a)}<i m>after</i></div>`,
    'hidden',
  );
  add(
    `visuallyHidden in a wide window, ${what}`,
    { a: [[pattern('visuallyHidden', { when: 'wide' })], '', HIDDEN] },
    ({ a }) =>
      `<div m style="position:relative;inline-size:200px"><i m>before</i>${html(a)}<i m>after</i></div>`,
  );
}
add(
  'visuallyHidden until the focus',
  {
    a: [
      [pattern('visuallyHidden', { when: 'unfocused' }), { padding: s }],
      'padding:7px',
      null,
      `:not(:focus-within){${HIDDEN}}`,
    ],
  },
  ({ a }) =>
    `<div m p style="position:relative;inline-size:200px"><a m x href="#main" class="${a}">Skip to the content</a><i m>after</i></div>`,
  'skipLink',
);

for (const width of [200, 249, 250, 420])
  add(
    `queryContainer ${width}`,
    {
      a: [
        [pattern('queryContainer', { name: 'card' })],
        'container-type:inline-size;container-name:card',
      ],
      b: [
        [{ display: { base: 'block', cardWide: 'none' } }],
        'display:block',
        null,
        '@container card (min-inline-size: 250px){&{display:none}}',
      ],
    },
    // The nearest container has another name: the condition passes it.
    ({ a, b }) =>
      `<div m p class="${a}" style="inline-size:${width}px"><div style="container-type:inline-size"><i m x class="${b}">text</i></div></div>`,
    ['query', width >= 250],
  );

const CARD = '<div m style="padding:10px;margin:0">';
add(
  'linkOverlay',
  {
    root: [
      [pattern('linkOverlay', { part: 'root' })],
      'position:relative;isolation:isolate',
    ],
    link: [
      [pattern('linkOverlay')],
      '',
      null,
      '::before{content:"";position:absolute;inset:0}',
    ],
    above: [
      [pattern('linkOverlay', { part: 'above' })],
      'position:relative;z-index:1',
    ],
  },
  ({ root, link, above }) =>
    `<div style="position:relative"><div m p class="${root}" style="inline-size:260px;block-size:150px">${CARD}<a m id="early" href="#early" class="${above}">early</a> <h3 m><a m x id="main" href="#main" class="${link}">Main</a></h3><p m>text</p><button m id="late" class="${above}">late</button></div></div><div id="cover" style="position:absolute;inset-block-start:0;inset-inline-start:0;inline-size:30px;block-size:34px;z-index:0"></div></div>`,
  'overlay',
);

// A text with `above` is over the link, so a pointer reaches its characters.
add(
  'linkOverlay with a text to copy',
  {
    root: [
      [pattern('linkOverlay', { part: 'root' })],
      'position:relative;isolation:isolate',
    ],
    link: [
      [pattern('linkOverlay')],
      '',
      null,
      '::before{content:"";position:absolute;inset:0}',
    ],
    above: [
      [pattern('linkOverlay', { part: 'above' })],
      'position:relative;z-index:1',
    ],
  },
  ({ root, link, above }) =>
    `<div m p class="${root}" style="inline-size:260px"><a m x href="#copy" class="${link}">Main</a><p m>covered</p><p m class="${above}">to copy</p></div>`,
  'copied',
);

// --- A container or a line that a centred parent leaves without a width ----
const QUERY = 'container-type:inline-size;container-name:card';
const query = pattern('queryContainer', { name: 'card' });
const IN_ROW = 'display:flex;flex-direction:row;justify-content:flex-start';
const IN_COLUMN =
  'display:flex;flex-direction:column;justify-content:flex-start';
for (const [name, parent, own, ownCss, holds] of [
  [
    'inline',
    [[pattern('inline')], `${IN_ROW};align-items:center`],
    {},
    '',
    ['inline', 0],
  ],
  [
    'inline, flex: 1',
    [[pattern('inline')], `${IN_ROW};align-items:center`],
    { flex: 1 },
    ';flex:1',
    'fullInline',
  ],
  [
    'inline, a width',
    [[pattern('inline')], `${IN_ROW};align-items:center`],
    { inlineSize: '100%' },
    ';inline-size:100%',
    'fullInline',
  ],
  [
    'centred stack',
    [
      [pattern('stack', { align: 'center' })],
      `${IN_COLUMN};align-items:center`,
    ],
    {},
    '',
    ['inline', 0],
  ],
  [
    'centred stack, flex: 1',
    [
      [pattern('stack', { align: 'center' })],
      `${IN_COLUMN};align-items:center`,
    ],
    { flex: 1 },
    ';flex:1',
    ['inline', 0],
  ],
  [
    'centred stack, a width',
    [
      [pattern('stack', { align: 'center' })],
      `${IN_COLUMN};align-items:center`,
    ],
    { inlineSize: '100%' },
    ';inline-size:100%',
    'fullInline',
  ],
  [
    'stack',
    [[pattern('stack')], `${IN_COLUMN};align-items:stretch`],
    {},
    '',
    'fullInline',
  ],
  [
    'grid cell',
    [
      [pattern('grid', { columns: 1 })],
      'display:grid;align-items:stretch;grid-template-columns:repeat(1, minmax(0, 1fr))',
    ],
    {},
    '',
    'fullInline',
  ],
  ['block', [[pattern('box')], 'box-sizing:border-box'], {}, '', 'fullInline'],
])
  add(
    `queryContainer in ${name}`,
    { p: parent, a: [[query, own], `${QUERY}${ownCss}`] },
    ({ p, a }) =>
      `<div m p class="${p}" style="inline-size:240px"><div m x class="${a}">${WORDS}</div></div>`,
    holds,
  );
for (const tag of ['hr', 'div role="separator"'])
  for (const [name, own, css, holds] of [
    ['', {}, '', ['inline', 0]],
    [
      ', stretched',
      { justifySelf: 'stretch' },
      ';justify-self:stretch',
      'fullInline',
    ],
  ])
    add(
      `divider in a centred grid${name}, ${tag}`,
      { a: [[pattern('divider'), own], `${HORIZONTAL}${css}`] },
      ({ a }) =>
        `<div m p style="display:grid;justify-items:center;inline-size:200px"><i m>one</i><${tag} m x class="${a}">${tag === 'hr' ? '' : '</div>'}<i m>two</i></div>`,
      holds,
    );

// --- Patterns in a responsive recipe ---------------------------------------
const LINE = 'margin:0;align-self:stretch;border:0 solid';
const SELECTED = {
  bleed: ['', 'margin-inline:calc(var(--m) * -1)'],
  divider: [
    `${LINE};border-block-start-width:5px`,
    `${LINE} rgb(200, 0, 0);border-inline-start-width:1px`,
  ],
  visuallyHidden: [HIDDEN, ''],
  skipLink: [`&:not(:focus-within){${HIDDEN}}`, ''],
  float: [
    `${FLOAT};inset-block-start:0;inset-inline-end:0`,
    `${FLOAT};inset-block-end:0;inset-inline-start:7px`,
  ],
  container: [
    'box-sizing:border-box;inline-size:100%;max-inline-size:300px;margin-inline:auto',
    'box-sizing:border-box;inline-size:100%;max-inline-size:420px;margin-inline:auto;padding-inline:var(--m)',
  ],
  queryContainer: ['', QUERY],
  linkOverlay: ['', '&::before{content:"";position:absolute;inset:0}'],
};
// Both orders: a rule of the wide window must also leave when it is the base.
for (const [id, [narrow, wide]] of Object.entries(SELECTED))
  for (const [order, kind, below, from] of [
    ['', { base: 'narrow', wide: 'wide' }, narrow, wide],
    [' turned', { base: 'wide', wide: 'narrow' }, wide, narrow],
    [' in the wide window', { wide: 'wide' }, '', wide],
  ])
    add(
      `recipe of ${id}${order}`,
      {
        a: [
          [{ recipe: id, kind }],
          '',
          null,
          `@media not all and (min-width: 48rem){&{${below}}}${WIDE}{&{${from}}}`,
        ],
      },
      ({ a }) =>
        `<div m style="position:relative;display:flex;inline-size:460px;block-size:90px;padding-inline:40px"><i m>before</i><a m href="#r" class="${a}">${WORDS}</a><i m>after</i></div>`,
    );

// --- What the reference says to write -------------------------------------
const ITEMS = '<i m>one</i><i m>two words</i><i m>3</i>';
const FLEX = 'display:flex;justify-content:flex-start';
for (const [name, parts, css] of [
  [
    'flex',
    [pattern('inline', { gap: s, align: 'start', justify: 'between' })],
    'display:flex;align-items:flex-start;justify-content:space-between;gap:7px',
  ],
  [
    'vstack',
    [pattern('stack', { gap: s, align: 'center' })],
    `${FLEX};flex-direction:column;align-items:center;gap:7px`,
  ],
  [
    'hstack',
    [pattern('inline', { gap: s })],
    `${FLEX};flex-direction:row;align-items:center;gap:7px`,
  ],
])
  add(
    name,
    { a: [parts, css] },
    ({ a }) => `<div m class="${a}">${ITEMS}</div>`,
  );
for (const count of [2, 9])
  add(
    `wrap ${count}`,
    {
      a: [
        [pattern('inline', { gap: s }), { flexWrap: 'wrap' }],
        `${FLEX};flex-wrap:wrap;align-items:center;gap:7px`,
      ],
    },
    ({ a }) =>
      `<div m class="${a}" style="inline-size:200px">${'<i m>two words</i>'.repeat(count)}</div>`,
  );
add(
  'spacer',
  {
    a: [[pattern('inline')], `${FLEX};align-items:center`],
    b: [[{ flex: 1 }], 'flex:1'],
  },
  ({ a, b }) =>
    `<div m p class="${a}" style="inline-size:240px"><i m>one</i><i m class="${b}"></i><i m x>two</i></div>`,
  'atEnd',
);
for (const [name, more, css] of [
  ['square', {}, ''],
  ['circle', { borderRadius: token('radii.round') }, ';border-radius:9999px'],
])
  add(
    name,
    {
      p: [[pattern('inline')], `${FLEX};align-items:center`],
      a: [
        [
          pattern('center'),
          { width: dot, height: dot, flexShrink: 0, ...more },
        ],
        `display:flex;align-items:center;justify-content:center;flex:0 0 auto;width:40px;height:40px${css}`,
      ],
    },
    ({ p, a }) =>
      `<div m class="${p}" style="inline-size:120px"><i m>${WORDS}</i><div m x class="${a}"><i m>A</i></div></div>`,
    ['size', 40, 40],
  );
for (const [size, text] of Object.entries(CONTENTS)) {
  add(
    `ratio that clips, ${size}`,
    {
      a: [
        [{ aspectRatio: token('ratios.video'), overflow: 'hidden' }],
        'aspect-ratio:16 / 9;overflow:hidden',
      ],
    },
    ({ a }) =>
      `<div style="inline-size:160px"><div m x class="${a}">${text} ${text}</div></div>`,
    'ratio',
  );
  add(
    `ratio that grows, ${size}`,
    { a: [[{ aspectRatio: token('ratios.video') }], 'aspect-ratio:16 / 9'] },
    ({ a }) =>
      `<div style="inline-size:160px"><div m class="${a}">${text} ${text}</div></div>`,
  );
}
add(
  'ratio of an image with attributes',
  {
    a: [
      [
        {
          aspectRatio: token('ratios.video'),
          width: '100%',
          blockSize: 'auto',
          objectFit: 'cover',
        },
      ],
      'aspect-ratio:16 / 9;width:100%;height:auto;object-fit:cover',
    ],
  },
  ({ a }) =>
    `<div style="writing-mode:horizontal-tb;inline-size:160px"><img m x width="800" height="800" alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='800'/%3E" class="${a}"></div>`,
  'ratio',
);
add(
  'an image whose ratio and fit follow the width',
  {
    a: [
      [
        {
          aspectRatio: { base: token('ratios.video'), wide: 'auto' },
          objectFit: { base: 'cover', wide: 'contain' },
          width: '100%',
          blockSize: { base: 'auto', wide: dot },
        },
      ],
      'aspect-ratio:16 / 9;width:100%;height:auto;object-fit:cover',
      'aspect-ratio:auto;height:40px;object-fit:contain',
    ],
  },
  ({ a }) =>
    `<div style="writing-mode:horizontal-tb;inline-size:160px"><img m width="800" height="800" alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='800'/%3E" class="${a}"></div>`,
);
add(
  'grid by child width',
  {
    a: [
      [
        {
          display: 'grid',
          gridTemplateColumns: ['$resource', 'fit'],
          gap: s,
        },
      ],
      'display:grid;grid-template-columns:repeat(auto-fit, minmax(90px, 1fr));gap:7px',
    ],
  },
  ({ a }) => `<div m class="${a}" style="inline-size:320px">${ITEMS}</div>`,
);
for (const [name, value, css, wide] of [
  [
    'span',
    { base: 'auto', wide: 'span 2' },
    'grid-column:auto',
    'grid-column:span 2',
  ],
  ['line', '1 / -1', 'grid-column:1 / -1'],
])
  add(
    `grid item, ${name}`,
    {
      a: [
        [pattern('grid', { columns: { base: 1, wide: 3 } })],
        'display:grid;align-items:stretch;grid-template-columns:repeat(1, minmax(0, 1fr))',
        'grid-template-columns:repeat(3, minmax(0, 1fr))',
      ],
      b: [[{ gridColumn: value }], css, wide],
    },
    ({ a, b }) =>
      `<div m p class="${a}" style="inline-size:300px"><i m x class="${b}">one</i><i m>two</i><i m>3</i></div>`,
    name === 'line' ? 'fullInline' : null,
  );

// --------------------------------------------------------------- the page ---
const VALUES =
  'display position float width height margin padding border-radius clip-path overflow z-index isolation white-space align-self justify-content align-content align-items inset container-name container-type flex-grow flex-shrink flex-basis gap object-fit aspect-ratio box-sizing max-inline-size';

/** In the page: compares each pair, and checks what must hold. */
function inPage(VALUES_, HOLDS) {
  const results = { compared: 0, held: 0, failures: [] };
  const fail = (name, text) => results.failures.push(`${name}: ${text}`);
  const near = (a, b) => Math.abs(a - b) < 0.6;
  // A box on the logical axes of its parent, from its start corner.
  const logical = (node, parent, mode) => {
    const a = node.getBoundingClientRect();
    const b = parent.getBoundingClientRect();
    const inline = mode.startsWith('vertical')
      ? [a.top - b.top, a.height, b.height]
      : mode === 'rtl'
        ? [b.right - a.right, a.width, b.width]
        : [a.left - b.left, a.width, b.width];
    const block = !mode.startsWith('vertical')
      ? [a.top - b.top, a.height, b.height]
      : mode === 'vertical-rl'
        ? [b.right - a.right, a.width, b.width]
        : [a.left - b.left, a.width, b.width];
    const of = ([start, size, outer]) => ({
      start,
      size,
      outer,
      end: outer - start - size,
      middle: start + size / 2,
    });
    return { inline: of(inline), block: of(block) };
  };
  const hit = (node, x, y) => {
    const found = document.elementFromPoint(x, y);
    return found === node || node.contains(found);
  };
  const checks = {
    centred: ({ inline }) =>
      near(inline.start, inline.end) &&
      (inline.size >= 299 || near(inline.size, inline.outer)),
    fullInline: ({ inline }) => near(inline.start, 0) && near(inline.end, 0),
    inline: ({ inline }, _node, _parent, size) => near(inline.size, size),
    fullBlock: ({ block }) =>
      near(block.start, 0) && near(block.end, 0) && block.size >= 50,
    atEnd: ({ inline }) => near(inline.end, 0) && inline.start > 50,
    onPoint: ({ inline, block }, _node, _parent, byBlock, byInline, offset) =>
      [
        [block, byBlock],
        [inline, byInline],
      ].every(([axis, share]) =>
        near(
          axis.middle,
          axis.outer * share +
            (share === 0 ? offset : share === 1 ? -offset : 0),
        ),
      ),
    size: (_box, node, _parent, width, height) => {
      const own = node.getBoundingClientRect();
      return near(own.width, width) && near(own.height, height);
    },
    ratio: (_box, node) => {
      const own = node.getBoundingClientRect();
      return Math.abs(own.width / own.height - 16 / 9) < 0.02;
    },
    query: (_box, node, _parent, wide) =>
      (getComputedStyle(node).display === 'none') === wide,
    hidden(_box, node, parent) {
      const box = node.getBoundingClientRect();
      const [before, after] = [parent.firstChild, parent.lastChild];
      const kept = after.getBoundingClientRect().left;
      const height = parent.getBoundingClientRect().height;
      node.style.display = 'none';
      const same =
        after.getBoundingClientRect().left === kept &&
        parent.getBoundingClientRect().height === height;
      node.style.display = '';
      const target = node.matches('input,button')
        ? node
        : node.querySelector('a');
      target?.focus();
      return (
        // A block in the middle of a line breaks it with `display: none` only.
        (same || !before.matches('i') || node.matches('h2,div')) &&
        !hit(node, box.left + 0.5, box.top + 0.5) &&
        getComputedStyle(node).visibility === 'visible' &&
        (target == null || document.activeElement === target)
      );
    },
    skipLink(_box, node, parent) {
      const before = node.getBoundingClientRect();
      const hidden = !hit(node, before.left + 0.5, before.top + 0.5);
      node.focus();
      const box = node.getBoundingClientRect();
      const shown =
        document.activeElement === node &&
        box.width > 20 &&
        getComputedStyle(node).position === 'static' &&
        hit(node, box.left + box.width / 2, box.top + box.height / 2);
      node.blur();
      return (
        hidden &&
        shown &&
        near(node.getBoundingClientRect().width, before.width) &&
        parent != null
      );
    },
    overlay(_box, node, parent) {
      const at = (part) => {
        const own = part.getBoundingClientRect();
        return [own.left + own.width / 2, own.top + own.height / 2];
      };
      const outer = parent.getBoundingClientRect();
      const find = (id) => parent.parentNode.querySelector(`#${id}`);
      const clicked = [];
      parent.parentNode.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          clicked.push(event.target.id);
        },
        true,
      );
      document
        .elementFromPoint(outer.left + outer.width / 2, outer.bottom - 3)
        ?.click();
      document.elementFromPoint(...at(find('early')))?.click();
      document.elementFromPoint(...at(find('late')))?.click();
      const cover = at(find('cover'));
      node.focus();
      return (
        clicked.join() === 'main,early,late' &&
        document.elementFromPoint(...at(parent.querySelector('p'))) === node &&
        // Nothing of the card leaves its layer.
        document.elementFromPoint(...cover) === find('cover') &&
        document.activeElement === node &&
        getComputedStyle(node).outlineStyle !== 'none'
      );
    },
  };
  checks.copied = (_box, node, parent) => {
    const at = (text) => {
      const range = document.createRange();
      range.selectNodeContents(text);
      const box = range.getBoundingClientRect();
      const point = [box.left + box.width / 2, box.top + box.height / 2];
      const caret = document.caretRangeFromPoint(...point);
      return [document.elementFromPoint(...point), caret.startContainer];
    };
    const [covered, above] = parent.querySelectorAll('p');
    const [hitAbove, caretAbove] = at(above);
    return (
      at(covered)[0] === node &&
      hitAbove === above &&
      caretAbove === above.firstChild
    );
  };
  for (const scene of document.querySelectorAll('.scene')) {
    const { name, mode } = scene.dataset;
    const at = `${name} [${mode}${scene.dataset.theme === '' ? '' : ' theme'}]`;
    const [ours, plain] = scene.children;
    const read = (root) => {
      const origin = root.getBoundingClientRect();
      return [...root.querySelectorAll('[m]')].flatMap((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        const pseudo = getComputedStyle(node, '::before');
        return [
          style.display === 'none'
            ? 'no box'
            : [
                box.left - origin.left,
                box.top - origin.top,
                box.width,
                box.height,
              ]
                .map((size) => size.toFixed(2))
                .join(' '),
          ...VALUES_.map((key) => `${key}:${style.getPropertyValue(key)}`),
          // A side without a width draws nothing, whatever its style.
          ...['top', 'right', 'bottom', 'left'].map((side) => {
            const part = (key) =>
              style.getPropertyValue(`border-${side}-${key}`);
            return part('width') === '0px'
              ? `${side}: no border`
              : `${side}: ${part('width')} ${part('style')} ${part('color')}`;
          }),
          `${pseudo.content} ${pseudo.position} ${pseudo.inset}`,
        ];
      });
    };
    const [a, b] = [read(ours), read(plain)];
    results.compared += a.length;
    a.forEach((value, index) => {
      if (value !== b[index]) fail(at, `${value} <> ${b[index]}`);
    });
    if (a.length === 0 || a.length !== b.length) fail(at, 'not the same nodes');
    const holds = HOLDS[name];
    if (holds == null) continue;
    for (const root of [ours, plain]) {
      root.scrollIntoView({ block: 'center' });
      const node = root.querySelector('[x]');
      const parent = root.querySelector('[p]') ?? node.parentNode;
      const [check, ...values] = [holds].flat();
      results.held += 1;
      if (!checks[check](logical(node, parent, mode), node, parent, ...values))
        fail(at, `${check} (${root === ours ? 'compiler' : 'plain CSS'})`);
    }
  }
  return results;
}

function pageOf() {
  const css = [];
  const scenes = [];
  const holds = {};
  const themed = system.props(system.themes.roomy).className;
  cases.forEach(({ name, styles, html, holds: own }, index) => {
    if (own != null) holds[name] = own;
    const ours = {};
    const plain = {};
    for (const [key, [parts, text, wide, extra]] of Object.entries(styles)) {
      const name_ = `p${index}${key}`;
      ours[key] = classesOf(parts);
      plain[key] = name_;
      css.push(`.${name_}{${text}}`);
      if (wide != null) css.push(`${WIDE}{.${name_}{${wide}}}`);
      if (extra != null)
        css.push(
          extra.startsWith('@')
            ? // A nested `&` stays: the browser reads it.
              extra.replaceAll('&{', `.${name_}{`)
            : `.${name_}${extra}`,
        );
    }
    for (const [mode, direction] of Object.entries(MODES))
      for (const roomy of mode === 'ltr' ? ['', themed] : [''])
        scenes.push(
          `<section class="scene" data-name="${name}" data-mode="${mode}" data-theme="${roomy}" style="--m:${roomy === '' ? '19px' : '31px'};"><div class="root ${roomy}" style="${direction}">${html(ours)}</div><div class="root" style="${direction}">${html(plain)}</div></section>`,
        );
  });
  return `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px/20px monospace}i{font-style:normal}.root{margin:12px 60px;min-block-size:20px}
${css.join('\n')}</style><style>${system.renderCss()}</style>
${scenes.join('\n')}<pre id="out"></pre><script>
const out = (${inPage})(${JSON.stringify(VALUES.split(' '))}, ${JSON.stringify(holds)});
document.getElementById('out').textContent = 'RESULT' + JSON.stringify(out) + 'END';
</script>`;
}

test('each pattern renders as the CSS written by hand, and keeps its rule', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-pattern-geometry-'));
  try {
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, pageOf());
    const totals = { compared: 0, held: 0 };
    const run = promisify(execFile);
    const outputs = await Promise.all(
      WINDOWS.map((size, index) =>
        run(
          BROWSER,
          [
            '--headless',
            '--disable-gpu',
            '--no-first-run',
            `--user-data-dir=${path.join(dir, `profile${index}`)}`,
            `--window-size=${size}`,
            '--virtual-time-budget=5000',
            '--dump-dom',
            `file://${file}`,
          ],
          { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000 },
        ),
      ),
    );
    for (const [index, { stdout, stderr }] of outputs.entries()) {
      const size = WINDOWS[index];
      const text = /RESULT(\{.*\})END<\/pre>/s.exec(stdout)?.[1];
      if (text == null) throw new Error(`no result: ${stderr.slice(-800)}`);
      const { compared, held, failures } = JSON.parse(
        text
          .replaceAll('&lt;', '<')
          .replaceAll('&gt;', '>')
          .replaceAll('&amp;', '&'),
      );
      expect({ size, failures: failures.slice(0, 12) }).toEqual({
        size,
        failures: [],
      });
      totals.compared += compared;
      totals.held += held;
    }
    if (process.env.PMS_PATTERN_COUNTS != null)
      process.stderr.write(
        `${JSON.stringify({ cases: cases.length, ...totals })}\n`,
      );
    expect(totals.compared).toBeGreaterThan(50000);
    expect(totals.held).toBeGreaterThan(1500);
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
}, 120000);
