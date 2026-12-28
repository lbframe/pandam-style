/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-04.1 (#51): for each layout property that the issue names, what the
// compiler accepts and what CSS gives it.
//
//   node tools/policy/layout-domain-report.mjs [--set scroll] [--summary]
//     [--group <name>] [--bundle <file>]
//
// `--set scroll` reports the properties of CE-04.3 (#56) instead.
//
// Run after `yarn build`. `--bundle` reads another build's test bundle, such as
// the one of the base branch. The CSS syntax is the one of the pinned
// `@webref/css`. It reports, it does not judge: a CSS keyword that is missing
// here can be left out on purpose (design note ce-04.1). `--group grid` is the
// table of CE-04.2 (#52).

import path from 'node:path';
import { createRequire } from 'node:module';

const REPO = path.resolve(new URL('../..', import.meta.url).pathname);
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const bundle = args.includes('--bundle')
  ? path.resolve(args[args.indexOf('--bundle') + 1])
  : path.join(REPO, '.pms-test-support/compiler-inspection.cjs');
const compiler = require(bundle);
const webref = require('@webref/css/css.json');

const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const LOGICAL = [
  'Block',
  'BlockStart',
  'BlockEnd',
  'Inline',
  'InlineStart',
  'InlineEnd',
];
const family = (key) => [key, ...[...SIDES, ...LOGICAL].map((s) => key + s)];

// Pairs, not an object keyed by property names: this is a list of names, and
// no domain lives here.
export const GROUPS = [
  ['display', ['display']],
  [
    'sizes',
    [
      'width',
      'height',
      'minWidth',
      'minHeight',
      'maxWidth',
      'maxHeight',
      'inlineSize',
      'blockSize',
      'minInlineSize',
      'minBlockSize',
      'maxInlineSize',
      'maxBlockSize',
    ],
  ],
  [
    'box, ratio, visibility, containment',
    [
      'boxSizing',
      'aspectRatio',
      'visibility',
      'contentVisibility',
      'contain',
      'isolation',
    ],
  ],
  [
    'position, inset',
    [
      'position',
      'inset',
      ...SIDES.map((s) => s.toLowerCase()),
      ...LOGICAL.map((s) => 'inset' + s),
    ],
  ],
  ['margins', family('margin')],
  ['paddings', family('padding')],
  [
    'flexbox',
    [
      'flex',
      'flexDirection',
      'flexWrap',
      'flexFlow',
      'flexGrow',
      'flexShrink',
      'flexBasis',
      'order',
    ],
  ],
  [
    'alignment, place',
    [
      'alignItems',
      'alignSelf',
      'alignContent',
      'justifyContent',
      'justifyItems',
      'justifySelf',
      'placeItems',
      'placeContent',
      'placeSelf',
    ],
  ],
  [
    'grid',
    [
      'grid',
      'gridTemplate',
      'gridTemplateColumns',
      'gridTemplateRows',
      'gridTemplateAreas',
      'gridAutoColumns',
      'gridAutoRows',
      'gridAutoFlow',
      'gap',
      'rowGap',
      'columnGap',
      'gridArea',
      'gridRow',
      'gridRowStart',
      'gridRowEnd',
      'gridColumn',
      'gridColumnStart',
      'gridColumnEnd',
    ],
  ],
];
const only = args.includes('--group')
  ? args[args.indexOf('--group') + 1]
  : null;

const syntax = new Map();
const types = new Map();
for (const p of webref.properties) {
  if (p.syntax && !syntax.has(p.name)) syntax.set(p.name, p.syntax);
}
for (const t of webref.types) {
  if (t.syntax && !types.has(t.name)) types.set(t.name, t.syntax);
}
const LEAVES = new Set([
  'length',
  'percentage',
  'length-percentage',
  'number',
  'integer',
  'ratio',
  'custom-ident',
]);

function expand(text, depth = 0, seen = new Set()) {
  if (depth > 8) return text;
  return text.replace(
    /<'([a-z-]+)'>|<([a-z-]+(?:\(\))?)(?:\s*\[[^\]]*\])?>/g,
    (whole, property, type) => {
      const key = property ? `p:${property}` : `t:${type}`;
      if (seen.has(key)) return whole;
      const inner = property
        ? syntax.get(property)
        : LEAVES.has(type)
          ? null
          : types.get(type);
      return inner == null
        ? whole
        : `[ ${expand(inner, depth + 1, new Set([...seen, key]))} ]`;
    },
  );
}

const keywordsOf = (text) => [
  ...new Set(
    text
      .replace(/<[^>]*>/g, ' ')
      .replace(/[a-z-]+\(/g, ' ')
      .match(/(?<![\w-])[a-z][a-z0-9-]*(?![\w-(])/gi) ?? [],
  ),
];

const system = compiler.buildDesignSystem({
  systemId: 'layout-report',
  tokens: {
    spacing: { a: { value: '4px', visibility: 'public' } },
    sizes: { s: { value: '10rem', visibility: 'public' } },
  },
});
const effective = system.snapshot.properties.descriptors;
const domainText = (domain) =>
  [...domain.values, ...domain.tokens.map((t) => `token:${t}`)].join(' ');

function rowOf(group, key) {
  const descriptor = compiler.descriptorOf(key);
  const css = key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  const full = syntax.has(css) ? expand(syntax.get(css)) : null;
  const standard = descriptor?.standard ?? null;
  const grammar = standard == null ? null : compiler.grammarOf(key);
  const values =
    standard == null
      ? []
      : [...new Set([...standard.values.map(String), ...grammar.keywords])];
  const numeric = (grammar?.numeric ?? []).map(
    (c) => `${c.type}[${c.min ?? '-∞'},${c.max ?? '∞'}]`,
  );
  const domain = effective[key]?.domain ?? null;
  // A build before CE-04.2 does not export its resource kinds.
  const kind = Object.entries(compiler.resourceKinds ?? {}).find(
    ([, { properties }]) => properties.includes(key),
  )?.[0];
  const today =
    kind != null && domain == null
      ? `resource ${kind}`
      : domain != null
        ? 'yes'
        : standard != null
          ? 'when approved'
          : descriptor?.composite != null
            ? 'composite form only'
            : 'no';
  return {
    group,
    key,
    today,
    default: domain == null ? '' : domainText(domain),
    approvable: [
      ...values,
      ...(standard?.tokens ?? []).map((t) => `token:${t}`),
      ...numeric,
      ...(grammar?.lines == null ? [] : [descriptor.grammar]),
      ...(kind == null ? [] : [`resource:${kind}`]),
    ]
      .join(' ')
      .trim(),
    css: syntax.get(css) ?? '',
    missing:
      full == null
        ? []
        : keywordsOf(full).filter(
            (k) => !values.some((v) => v.split(/[ ,()]/).includes(k)),
          ),
  };
}

const AXES = ['X', 'Y', 'Block', 'Inline'];
const SCROLL_GROUPS = [
  [
    'overflow',
    ['overflow', ...AXES.map((a) => 'overflow' + a), 'overflowClipMargin'],
  ],
  [
    'overscroll',
    ['overscrollBehavior', ...AXES.map((a) => 'overscrollBehavior' + a)],
  ],
  [
    'snap, gutter, behavior',
    [
      'scrollSnapType',
      'scrollSnapAlign',
      'scrollSnapStop',
      'scrollbarGutter',
      'scrollBehavior',
    ],
  ],
  ['scroll margins', family('scrollMargin')],
  ['scroll paddings', family('scrollPadding')],
  [
    'tables',
    [
      'display',
      'tableLayout',
      'captionSide',
      'emptyCells',
      'borderCollapse',
      'borderSpacing',
    ],
  ],
  [
    'multi-column',
    [
      'columns',
      'columnCount',
      'columnWidth',
      'columnGap',
      'columnFill',
      'columnSpan',
      'columnRule',
      'breakBefore',
      'breakAfter',
      'breakInside',
      'orphans',
      'widows',
    ],
  ],
  [
    'containers, replaced elements',
    [
      'containerName',
      'containerType',
      'container',
      'aspectRatio',
      'objectFit',
      'objectPosition',
    ],
  ],
];
const groups = (
  args.includes('--set') && args[args.indexOf('--set') + 1] === 'scroll'
    ? SCROLL_GROUPS
    : GROUPS
).filter(([group]) => only == null || group === only);

const rows = groups.flatMap(([group, keys]) =>
  keys.map((key) => rowOf(group, key)),
);
const cell = (text) => String(text).replace(/\|/g, '\\|') || '-';
const table = (header, body) =>
  [
    `| ${header.join(' | ')} |`,
    `|${header.map(() => '---').join('|')}|`,
    ...body.map((line) => `| ${line.map(cell).join(' | ')} |`),
  ].join('\n');

if (args.includes('--summary')) {
  console.log(
    table(
      [
        'group',
        'properties',
        'by default',
        'when approved',
        'composite only',
        'absent',
        'with a CSS keyword missing',
      ],
      groups.map(([group]) => {
        const own = rows.filter((row) => row.group === group);
        const count = (today) =>
          own.filter((row) => row.today === today).length;
        return [
          group,
          own.length,
          count('yes'),
          count('when approved'),
          count('composite form only'),
          own
            .filter((row) => row.today === 'no')
            .map((row) => row.key)
            .join(' '),
          own.filter((row) => row.missing.length > 0 && row.today !== 'no')
            .length,
        ];
      }),
    ),
  );
} else {
  console.log(
    table(
      [
        'property',
        'accepted',
        'default domain',
        'approvable',
        'CSS syntax',
        'CSS keywords missing',
      ],
      rows.map((row) => [
        row.key,
        row.today,
        row.default,
        row.approvable,
        row.css,
        row.missing.join(' '),
      ]),
    ),
  );
}
