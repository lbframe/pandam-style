/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-05.2 (#60): for each background, mask, blending, shadow, opacity and
// filter property that the issue names, what the compiler accepts, what CSS
// gives it, and what the pinned browser data records.
//
//   node tools/policy/effect-domain-report.mjs [--bundle <file>]
//
// Run after `yarn build`. `--bundle` reads another build's test bundle, such as
// the one of the base branch. The CSS syntax is the one of the pinned
// `@webref/css`, the support statements the ones of the pinned
// `@mdn/browser-compat-data`. It reports, it does not judge: a CSS value that
// is missing here can be left out on purpose (design note ce-05.2).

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
const bcd = require('@mdn/browser-compat-data').css.properties;

// A list of names: no domain lives here.
export const PROPERTIES = [
  'backgroundColor',
  'backgroundImage',
  'backgroundPosition',
  'backgroundPositionX',
  'backgroundPositionY',
  'backgroundSize',
  'backgroundRepeat',
  'backgroundAttachment',
  'backgroundOrigin',
  'backgroundClip',
  'background',
  'maskImage',
  'maskMode',
  'maskPosition',
  'maskSize',
  'maskRepeat',
  'maskOrigin',
  'maskClip',
  'maskComposite',
  'mask',
  'maskBorder',
  'mixBlendMode',
  'backgroundBlendMode',
  'isolation',
  'boxShadow',
  'textShadow',
  'opacity',
  'filter',
  'backdropFilter',
];

const syntax = new Map();
for (const p of webref.properties) {
  if (p.syntax && !syntax.has(p.name)) syntax.set(p.name, p.syntax);
}
const tokens = { colors: { a: { value: '#123' } } };
const effective = compiler.buildDesignSystem({
  systemId: 'effect-report',
  tokens,
}).snapshot.properties.descriptors;

const color = compiler.token('colors.a');
const SAMPLES = {
  shadow: [{ x: 0, y: 0, color }],
  gradient: [{ colors: [color, color] }],
  background: [{ image: { colors: [color, color] }, color }],
  mask: [{ image: { colors: [color, color] } }],
  filter: [{ blur: '4px' }],
};

const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

// CSS name -> the resource kinds that set it, read from what each kind compiles
// to: `kind`, or `kind on property` where a reference is written elsewhere.
const suppliers = new Map();
for (const [kind, value] of Object.entries(SAMPLES)) {
  let system;
  try {
    system = compiler.buildDesignSystem({
      systemId: 'effect-report',
      tokens,
      resources: { r: { kind, value } },
    });
  } catch (error) {
    if (error.diagnostics == null) throw error;
    continue; // This build has no such kind.
  }
  for (const key of system.snapshot.vocabulary.resources.r.properties) {
    const { injected } = system.create({ n: { [key]: ['$resource', 'r'] } });
    const css = Object.values(injected)
      .map((rule) => rule.ltr)
      .join('');
    const set = [...css.matchAll(/[{;]([a-z-]+):/g)].map(([, name]) => name);
    // A shorthand is where the reference is written; it sets its longhands.
    for (const name of new Set([kebab(key), ...set])) {
      if (!suppliers.has(name)) suppliers.set(name, []);
      suppliers
        .get(name)
        .push(name === kebab(key) ? kind : `${kind} on ${key}`);
    }
  }
}

const since = (statements) => {
  const list = [].concat(statements ?? []);
  const plain = list.find((s) => !s.prefix && !s.alternative_name && !s.flags);
  const chosen = plain ?? list.find((s) => !s.flags) ?? list[0];
  if (chosen == null || chosen.version_added === false) return 'no';
  return `${chosen.prefix ?? ''}${chosen.version_added}`;
};

function rowOf(key) {
  const css = kebab(key);
  const standard = compiler.descriptorOf(key)?.standard ?? null;
  const domain = effective[key]?.domain ?? null;
  const resources = suppliers.get(css) ?? [];
  const list = (d) =>
    d == null
      ? ''
      : [...d.values, ...d.tokens.map((t) => `token:${t}`)].join(' ');
  const numeric = (standard?.numeric ?? []).map(
    (c) => `${c.type}[${c.min ?? '-∞'},${c.max ?? '∞'}]`,
  );
  const today = [
    domain == null ? null : 'by default',
    domain == null && standard != null ? 'when approved' : null,
    effective[key]?.composite == null ? null : 'record',
    resources.length === 0 ? null : `resource ${resources.join(', ')}`,
  ].filter(Boolean);
  return [
    key,
    today.join(', ') || 'no',
    // The grid of 21 numbers of `opacity` says no more than its ends.
    list(domain).replace(/0 0\.05 .* 0\.95 1/, '0 to 1 by 0.05'),
    [list(standard).replace(/0 0\.05 .* 0\.95 1/, '0 to 1 by 0.05'), ...numeric]
      .filter(Boolean)
      .join(' '),
    syntax.get(css) ?? '',
    bcd[css] == null
      ? 'no record'
      : ['chrome', 'firefox', 'safari']
          .map((engine) => since(bcd[css].__compat.support[engine]))
          .join('/'),
  ];
}

const line = (cells) =>
  `| ${cells.map((text) => String(text).replace(/\|/g, '\\|') || '-').join(' | ')} |`;
console.log(
  [
    line([
      'property',
      'accepted',
      'default domain',
      'approvable',
      'CSS syntax',
      'chrome/firefox/safari',
    ]),
    '|---|---|---|---|---|---|',
    ...PROPERTIES.map((key) => line(rowOf(key))),
  ].join('\n'),
);
