/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-05.4 (#53): for each media, shape and SVG paint property that the issue
// names, what the compiler accepts and what CSS gives it.
//
//   node tools/policy/media-domain-report.mjs [--bundle <file>]
//
// Run after `yarn build`. `--bundle` reads another build's test bundle, such as
// the one of the base branch. The CSS syntax is the one of the pinned
// `@webref/css`. It reports, it does not judge: a CSS value that is missing
// here can be left out on purpose (design note ce-05.4).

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

const NAMES = [
  'objectFit',
  'objectPosition',
  'clipPath',
  'clipRule',
  'shapeOutside',
  'shapeMargin',
  'shapeImageThreshold',
  'fill',
  'fillOpacity',
  'fillRule',
  'stroke',
  'strokeOpacity',
  'strokeWidth',
  'strokeDasharray',
  'strokeDashoffset',
  'strokeLinecap',
  'strokeLinejoin',
  'strokeMiterlimit',
  'vectorEffect',
  'paintOrder',
];

const system = compiler.buildDesignSystem({
  systemId: 'media-report',
  tokens: { colors: { c: { value: '#000', visibility: 'public' } } },
});
const effective = system.snapshot.properties.descriptors;
// The kinds of named resources this build lowers into a property.
const kindsOf = (key) =>
  Object.entries(compiler.resourceKinds ?? {})
    .filter(([, kind]) => kind.properties.includes(key))
    .map(([name]) => name);

const cell = (text) => String(text).replace(/\|/g, '\\|') || '-';
const header = [
  'property',
  'accepted',
  'by default',
  'approvable values and numbers',
  'resource kind',
  'CSS syntax',
  'keywords missing',
];
console.log(`| ${header.join(' | ')} |`);
console.log(`|${header.map(() => '---').join('|')}|`);
for (const key of NAMES) {
  const css = key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  const syntax =
    webref.properties.find((p) => p.name === css && p.syntax)?.syntax ?? '';
  const descriptor = compiler.descriptorOf(key);
  const standard = descriptor?.standard ?? null;
  const domain = effective[key]?.domain ?? null;
  const defaults =
    domain == null
      ? []
      : [...domain.values, ...domain.tokens.map((t) => `token:${t}`)];
  const grammar = standard == null ? null : compiler.grammarOf(key);
  const values =
    standard == null
      ? []
      : [...new Set([...standard.values.map(String), ...grammar.keywords])];
  const kinds = kindsOf(key);
  const approvable =
    standard == null
      ? []
      : [
          ...values,
          ...standard.tokens.map((t) => `token:${t}`),
          ...grammar.numeric.map(
            (c) => `${c.type}[${c.min ?? '-∞'},${c.max ?? '∞'}]`,
          ),
          ...grammar.opaque.filter((t) => t === '<position>'),
        ];
  const accepted =
    defaults.length > 0
      ? 'yes'
      : standard != null
        ? 'when approved'
        : kinds.length > 0
          ? 'resource'
          : 'no';
  const missing = (
    syntax
      .replace(/<[^>]*>/g, ' ')
      .match(/(?<![\w-])[a-z][a-z0-9-]*(?![\w-(])/gi) ?? []
  ).filter((k) => !values.some((v) => v.split(' ').includes(k)));
  console.log(
    `| ${[
      key,
      accepted,
      defaults.join(' '),
      approvable.join(', '),
      kinds.join(' '),
      syntax,
      [...new Set(missing)].join(' '),
    ]
      .map(cell)
      .join(' | ')} |`,
  );
}
