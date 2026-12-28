/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-07.2: the table of the states, pseudo-elements, attributes and
// relationships of issue #58, observed on a built compiler: accepted or not,
// the CSS, and the features that are not native on two target profiles.
//
//   yarn build && node tools/policy/selector-inventory.mjs [--root <repo>]
//
// `--root` reads the build of another checkout, such as the base commit.

import { createRequire } from 'node:module';
import path from 'node:path';

const at = process.argv.indexOf('--root');
const root = path.resolve(at < 0 ? '.' : process.argv[at + 1]);
const compiler = createRequire(path.join(root, 'x.js'))(
  path.join(root, '.pms-test-support/compiler-inspection.cjs'),
);
const { targets } = compiler;

const relation = (name, selector = ':hover') => ({
  marker: 'card',
  relation: name,
  selector,
});
const ROWS = [
  ['placeholder', '::placeholder'],
  ['placeholder shown', ':placeholder-shown'],
  ['selection', '::selection'],
  ['file button', '::file-selector-button'],
  ['backdrop', '::backdrop'],
  ['before and after', '::before, ::after'],
  ['focus-visible', ':focus-visible'],
  ['structural', ':nth-child(2n+1)'],
  ['ARIA', '[aria-expanded="true"]'],
  ['data', '[data-state="open"]'],
  ['ancestor attribute', '[data-open] &'],
  [':has()', ':has(:focus-visible)'],
  ['group (ancestor state)', relation('ancestor')],
  ['peer (sibling state)', relation('sibling-before', ':checked')],
  ['parent', relation('parent')],
  ['previous sibling', relation('previous-sibling')],
  ['descendant', relation('descendant', ':focus-visible')],
  ['child', relation('child')],
  ['sibling after', relation('sibling-after')],
  ['next sibling', relation('next-sibling', '[data-on]')],
  ['typed class relation', '.group:hover &'],
  ['list, arms of two priorities', ':open, [data-open]'],
  ['list, arms of one priority', ':open, :where([data-open])'],
  ['list of pseudo-elements', '::before, ::selection'],
  ['nested :has()', ':has(:has(a))'],
  ['relative arm outside :has()', ':not(> a)'],
  ['list in selector()', '@supports selector(:hover, :focus)'],
];

const PROFILES = [
  ['default', { profiles: [targets.DEFAULT_PROFILE_REF] }],
  [
    'firefox 115',
    { profiles: ['project:old'], define: { old: { query: 'firefox 115' } } },
  ],
];
const resolutions = PROFILES.map(([name, config]) => [
  name,
  targets.resolveTargets(config).record,
]);

function facts(injected) {
  return resolutions
    .map(([name, resolution]) => {
      const { errors } = targets.evaluateTargets({
        resolution,
        sources: targets.pageTargetSources('p.js', Object.entries(injected)),
      });
      const keys = [
        ...new Set(
          errors.map((e) => `${e.context.feature} ${e.context.state}`),
        ),
      ].sort();
      return `${name}: ${keys.length === 0 ? 'native' : keys.join(', ')}`;
    })
    .join('; ');
}

const code = (text) => '`' + String(text).replaceAll('|', '\\|') + '`';

console.log('| Item | Condition | Accepted | CSS | Targets |');
console.log('| --- | --- | --- | --- | --- |');
for (const [item, condition] of ROWS) {
  const shown =
    typeof condition === 'string'
      ? condition
      : `${condition.relation} ${condition.selector}`;
  let cells;
  try {
    const design = compiler.buildDesignSystem({
      systemId: 'inventory',
      markers: ['card'],
      conditions: { probe: condition },
    });
    const { injected } = design.create({ n: { _probe: { opacity: 0.5 } } });
    const css = compiler
      .renderCss(injected)
      .replace(/\.x[a-z0-9]+/g, '.x')
      .replace(/pms-[a-z0-9]+/g, 'm')
      .replaceAll('{opacity:.5}', '{}')
      .replaceAll('\n', ' ');
    cells = ['yes', code(css), facts(injected)];
  } catch (error) {
    const reason = error.diagnostics?.[0]?.context?.reason ?? error.message;
    cells = [`no (${reason})`, '', ''];
  }
  console.log(`| ${item} | ${code(shown)} | ${cells.join(' | ')} |`);
}
