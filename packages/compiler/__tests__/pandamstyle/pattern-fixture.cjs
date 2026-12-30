/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** CE-10.2 (#69): a definition with every pattern and what they need. */

'use strict';

const open = (value) => ({ value, visibility: 'public' });

const PATTERNS = [
  'linkOverlay',
  'container',
  'queryContainer',
  'divider',
  'float',
  'bleed',
  'visuallyHidden',
];

/** The entries that the reference gives for each pattern. */
const APPROVALS = {
  linkOverlay: { isolation: { values: ['isolate'] } },
  container: {
    inlineSize: { values: ['auto', '100%'], tokens: ['sizes'] },
  },
  queryContainer: {
    containerType: { values: ['inline-size'] },
    containerName: { values: ['card'] },
  },
  divider: {
    margin: { values: ['0'], tokens: ['spacing'] },
    alignSelf: { values: ['flex-start', 'stretch'] },
  },
  float: {
    alignContent: { values: ['center'] },
    inlineSize: { values: ['auto', '0'], tokens: ['sizes'] },
    blockSize: { values: ['auto', '0'], tokens: ['sizes'] },
    insetBlockStart: { values: ['auto', '0', '50%'], tokens: ['spacing'] },
    insetBlockEnd: { values: ['auto', '0'], tokens: ['spacing'] },
    insetInlineStart: { values: ['auto', '0', '50%'], tokens: ['spacing'] },
    insetInlineEnd: { values: ['auto', '0'], tokens: ['spacing'] },
  },
  bleed: { marginInline: { values: ['auto'], tokens: ['spacing'] } },
  visuallyHidden: {},
};

function approvalsOf(patterns) {
  const out = {};
  for (const id of patterns)
    for (const [property, { values, tokens }] of Object.entries(APPROVALS[id]))
      out[property] = {
        values: [...new Set([...(out[property]?.values ?? []), ...values])],
        ...(tokens == null ? {} : { tokens }),
      };
  return out;
}

const definitionOf = (patterns = PATTERNS, more = {}) => ({
  systemId: 'layout-patterns',
  ...(patterns == null ? {} : { patterns }),
  tokens: {
    spacing: { s: open('7px'), m: open('19px'), n: open('-11px') },
    sizes: { page: open('300px'), wide: open('420px') },
    colors: { line: open('rgb(200, 0, 0)') },
    borderWidths: { thick: open('5px') },
    zIndices: { above: open(1) },
    ...more.tokens,
  },
  themes: { roomy: { tokens: { spacing: { m: { value: '31px' } } } } },
  conditions: {
    before: '::before',
    wide: '@media (min-width: 48rem)',
    narrow: '@media (max-width: 47.99rem)',
    unfocused: ':not(:focus-within)',
    cardWide: '@container card (min-inline-size: 250px)',
  },
  resources: { empty: { kind: 'content', value: [''] } },
  propertyDomains: { ...approvalsOf(patterns ?? []), ...more.propertyDomains },
});

module.exports = { APPROVALS, PATTERNS, approvalsOf, definitionOf, open };
