/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-05.1 (#59): for each border, outline and table property that the issue
// names, what the compiler accepts, what CSS gives it, and what the pinned
// browser data records.
//
//   node tools/policy/border-domain-report.mjs [--bundle <file>] [--summary]
//
// Run after `yarn build`. `--bundle` reads another build's test bundle, such as
// the one of the base branch. The CSS syntax is the one of the pinned
// `@webref/css`, the support statements the ones of the pinned
// `@mdn/browser-compat-data`. It reports, it does not judge: a CSS keyword that
// is missing here can be left out on purpose (design note ce-05.1).

import fs from 'node:fs';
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
const bcd = JSON.parse(
  fs.readFileSync(
    path.join(REPO, 'node_modules/@mdn/browser-compat-data/data.json'),
    'utf8',
  ),
).css.properties;

const SIDES = [
  '',
  'Top',
  'Right',
  'Bottom',
  'Left',
  'BlockStart',
  'BlockEnd',
  'InlineStart',
  'InlineEnd',
  'Block',
  'Inline',
];
const parts = (part) => SIDES.map((side) => `border${side}${part}`);

// [group, authoring keys]. A list of names: no domain lives here.
export const GROUPS = [
  ['border shorthand', parts('')],
  ['border width', parts('Width')],
  ['border style', parts('Style')],
  ['border color', parts('Color')],
  [
    'radius',
    [
      '',
      'TopLeft',
      'TopRight',
      'BottomRight',
      'BottomLeft',
      'StartStart',
      'StartEnd',
      'EndStart',
      'EndEnd',
    ].map((corner) => `border${corner}Radius`),
  ],
  [
    'outline',
    ['', 'Width', 'Style', 'Color', 'Offset'].map((part) => `outline${part}`),
  ],
  ['table', ['borderCollapse', 'borderSpacing']],
  [
    'border image',
    ['', 'Source', 'Slice', 'Width', 'Outset', 'Repeat'].map(
      (part) => `borderImage${part}`,
    ),
  ],
];

const syntax = new Map();
for (const p of webref.properties) {
  if (p.syntax && !syntax.has(p.name)) syntax.set(p.name, p.syntax);
}

const types = new Map();
for (const t of webref.types) {
  if (t.syntax && !types.has(t.name)) types.set(t.name, t.syntax);
}

// The CSS syntax with its property and type references written out.
function expand(text, depth = 0, seen = new Set()) {
  if (depth > 6) return text;
  return text.replace(
    /<'([a-z-]+)'>|<([a-z-]+)(?:\s*\[[^\]]*\])?>/g,
    (whole, property, type) => {
      const key = property ? `p:${property}` : `t:${type}`;
      const inner = property ? syntax.get(property) : types.get(type);
      return inner == null || seen.has(key)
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

const kebab = (key) =>
  key
    .replace(/^Webkit/, '-webkit')
    .replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

const system = compiler.buildDesignSystem({
  systemId: 'border-report',
  tokens: { spacing: { a: { value: '4px', visibility: 'public' } } },
});
const effective = system.snapshot.properties.descriptors;

const since = (statements) => {
  const list = [].concat(statements ?? []);
  const plain = list.find((s) => !s.prefix && !s.alternative_name && !s.flags);
  const chosen = plain ?? list.find((s) => !s.flags) ?? list[0];
  if (chosen == null || chosen.version_added === false) return 'no';
  return `${chosen.prefix ?? ''}${chosen.version_added}`;
};

// What the pinned data says of the property and of each keyword it records on
// its own, in the order Chrome, Firefox, Safari.
function facts(css) {
  const prefixed = css.startsWith('-webkit-');
  const node = bcd[css] ?? (prefixed ? bcd[css.slice(8)] : undefined);
  if (node == null) return 'no record';
  const line = (compat) =>
    ['chrome', 'firefox', 'safari']
      .map((engine) => since(compat.support[engine]))
      .join('/');
  const out = [line(node.__compat)];
  for (const [name, child] of Object.entries(node)) {
    // Support by text language or by element type is not a value of CSS.
    if (name === '__compat' || /^language_|_elements?$|_support$/.test(name)) {
      continue;
    }
    if (child.__compat != null) {
      const own = line(child.__compat);
      if (own !== out[0]) out.push(`${name} ${own}`);
    }
  }
  return out.join('; ');
}

function rowOf(group, key) {
  const css = kebab(key);
  const descriptor = compiler.descriptorOf(key);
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
  const admitted =
    domain != null && domain.values.length + domain.tokens.length > 0;
  const today = admitted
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
    default: admitted
      ? [...domain.values, ...domain.tokens.map((t) => `token:${t}`)].join(' ')
      : '',
    standard: standard != null,
    approvable: standard == null ? '' : [...values, ...numeric].join(' '),
    css: syntax.get(css) ?? '',
    facts: facts(css),
    missing:
      standard == null
        ? today === 'no'
          ? 'the property'
          : ''
        : keywordsOf(expand(syntax.get(css) ?? ''))
            .filter((k) => !values.includes(k))
            .join(' '),
  };
}

const rows = GROUPS.flatMap(([group, keys]) =>
  keys.map((key) => rowOf(group, key)),
);
const cell = (text) => String(text).replace(/\|/g, '\\|') || '-';
const table = (header, lines) =>
  console.log(
    [
      `| ${header.join(' | ')} |`,
      `|${header.map(() => '---').join('|')}|`,
      ...lines.map((line) => `| ${line.map(cell).join(' | ')} |`),
    ].join('\n'),
  );

if (args.includes('--summary')) {
  const of = (list, today) => list.filter((r) => r.today === today);
  const names = (list) => list.map((r) => r.key).join(' ');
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
    GROUPS.map(([group]) => {
      const list = rows.filter((r) => r.group === group);
      return [
        group,
        list.length,
        of(list, 'yes').length,
        of(list, 'when approved').length,
        of(list, 'composite form only').length,
        names(of(list, 'no')),
        list.filter((r) => r.standard && r.missing !== '').length,
      ];
    }),
  );
} else {
  table(
    [
      'group',
      'property',
      'accepted',
      'default domain',
      'approvable',
      'CSS syntax',
      'support chrome/firefox/safari',
      'missing',
    ],
    rows.map((r) => [
      r.group,
      r.key,
      r.today,
      r.default,
      r.approvable,
      r.css,
      r.facts,
      r.missing,
    ]),
  );
}
