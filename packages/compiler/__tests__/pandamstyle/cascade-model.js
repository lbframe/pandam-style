/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-07.3 (#62): a second, small reading of a list of styles, as plain CSS. It
 * shares no code with the compiler. The order is that of the documents:
 * `docs/reference/property-values.md`, "Order of conditions".
 */

'use strict';

// From light to heavy inside one weight. Every media condition here holds in a
// headless browser with no option.
const CONDITIONS = [
  { name: 'flex', css: '@supports (display: flex)', weight: 30 },
  { name: 'grid', css: '@supports (display: grid)', weight: 30 },
  { name: 'required', css: ':required', weight: 93 },
  { name: 'checked', css: ':checked', weight: 101 },
  { name: 'mixed', css: ':indeterminate', weight: 101 },
  { name: 'disabled', css: ':disabled', weight: 175 },
  { name: 'short', css: '@media (min-height: 50px)', weight: 200 },
  { name: 'tall', css: '@media (min-height: 100px)', weight: 200 },
  { name: 'gamut', css: '@media (color-gamut: srgb)', weight: 200 },
  {
    name: 'light',
    css: '@media (prefers-color-scheme: light)',
    weight: 200,
  },
  {
    name: 'motion',
    css: '@media (prefers-reduced-motion: no-preference)',
    weight: 200,
  },
  {
    name: 'contrast',
    css: '@media (prefers-contrast: no-preference)',
    weight: 200,
  },
  { name: 'forced', css: '@media (forced-colors: none)', weight: 200 },
  { name: 'narrowBox', css: '@container (min-width: 50px)', weight: 300 },
  { name: 'wideBox', css: '@container (min-width: 100px)', weight: 300 },
  { name: 'busy', css: '[aria-busy="true"]', weight: 3000 },
  { name: 'off', css: '[aria-disabled="true"]', weight: 3000 },
];
const PLACES = new Map(CONDITIONS.map(({ name }, index) => [name, index]));

// A shorthand below its longhands, a logical longhand below a physical one.
const PROPERTIES = {
  margin: ['margin', 1000],
  marginInline: ['margin-inline', 2000],
  color: ['color', 3000],
  marginInlineStart: ['margin-inline-start', 3000],
  marginTop: ['margin-top', 4000],
  marginLeft: ['margin-left', 4000],
};

/** What is left of `styles`, the last one first to decide, for each condition. */
function declarationsOf(styles) {
  const left = new Map();
  for (const style of styles)
    for (const [property, arms] of Object.entries(style))
      for (const [condition, value] of Object.entries(arms)) {
        const key = `${property} ${condition}`;
        left.delete(key);
        if (value !== null) left.set(key, { property, condition, value });
      }
  return [...left.values()];
}

function plainCss(selector, styles, textOf) {
  return declarationsOf(styles)
    .map(({ property, condition, value }) => {
      const [css, base] = PROPERTIES[property];
      const known = CONDITIONS[PLACES.get(condition)];
      return {
        css,
        weight: base + (known?.weight ?? 0),
        place: PLACES.get(condition) ?? -1,
        known,
        value,
      };
    })
    .sort(
      (a, b) =>
        a.weight - b.weight ||
        // A shorthand under an attribute weighs as much as a bare physical
        // longhand. The selector with the attribute is then the more specific.
        Number(a.known != null) - Number(b.known != null) ||
        (a.css < b.css ? -1 : a.css > b.css ? 1 : 0) ||
        a.place - b.place,
    )
    .map(({ css, known, value }) => {
      const body = textOf(value)
        .map((text) => `${css}:${text};`)
        .join('');
      if (known == null) return `${selector}{${body}}`;
      return known.css.startsWith('@')
        ? `${known.css}{${selector}{${body}}}`
        : `${selector}:where(${known.css}){${body}}`;
    })
    .join('\n');
}

module.exports = { CONDITIONS, declarationsOf, plainCss, PROPERTIES };
