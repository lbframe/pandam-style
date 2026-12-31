/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Compares the CSS of a design with the CSS that the compiler emits (CE-15.0).
//
// Everything here comes from the CSS specifications. Nothing is read from the
// compiler, so that a fault of its expansion cannot hide itself. A value that
// `longhandsOf` cannot read throws: it never counts as equal.

import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

const NUMBER = /^([+-]?)(\d*\.?\d+)(e[+-]?\d+)?([a-z]+|%)?$/i;

// `.50` is `0.5`, and a zero length is `0`. A zero percentage keeps its unit.
function numberText(word, finish) {
  const match = NUMBER.exec(word);
  if (match == null || match[3] != null) return word;
  const [, sign, digits, , unit = ''] = match;
  let number = Number(digits);
  let suffix = unit;
  if (finish && unit.toLowerCase() === 's') {
    number = Math.round(number * 1e6) / 1e3;
    suffix = 'ms';
  }
  if (number === 0 && /^(?:px|r?em|ch|v[hw])$/i.test(suffix)) suffix = '';
  return `${sign === '-' && number !== 0 ? '-' : ''}${number}${suffix}`;
}

function print(nodes, finish) {
  return nodes
    .map((node) => {
      if (node.type === 'word') {
        const text = numberText(node.value, finish);
        return finish ? text.toLowerCase() : text;
      }
      if (node.type === 'space') return ' ';
      if (node.type === 'div') return node.value;
      // Both quotes write one string, where the other one is not in it.
      if (finish && node.type === 'string' && !/["'\\]/.test(node.value))
        return `"${node.value}"`;
      if (node.type === 'function')
        return `${finish ? node.value.toLowerCase() : node.value}(${print(node.nodes, finish)})`;
      return valueParser.stringify(node);
    })
    .join('');
}

/** One spelling of a value: numbers and spaces only. Case and units stay. */
export const spelling = (value) =>
  print(valueParser(value.trim()).nodes, false);

/** The spelling used for comparison: also lower case, and times in `ms`. */
export const canonicalValue = (value) =>
  print(valueParser(value.trim()).nodes, true);

/** Splits at the top-level spaces, or at the top-level commas. */
export function splitValue(value, separator = ' ') {
  const parts = [[]];
  for (const node of valueParser(value.trim()).nodes) {
    const cut =
      separator === ' '
        ? node.type === 'space'
        : node.type === 'div' && node.value === separator;
    if (cut) parts.push([]);
    else parts[parts.length - 1].push(node);
  }
  return parts.map((nodes) => print(nodes, false));
}

const SIDES = ['top', 'right', 'bottom', 'left'];
const PARTS = ['width', 'style', 'color'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const LINE_STYLES = new Set(
  'none hidden dotted dashed solid double groove ridge inset outset'.split(' '),
);
const IMAGE = ['source', 'slice', 'width', 'outset', 'repeat'].map(
  (part) => `border-image-${part}`,
);
const FONT_RESETS = [
  'font-stretch',
  'font-kerning',
  'font-feature-settings',
  'font-variation-settings',
  'font-optical-sizing',
  'font-language-override',
  'font-size-adjust',
  ...'alternates caps east-asian emoji ligatures numeric position'
    .split(' ')
    .map((part) => `font-variant-${part}`),
];
const BACKGROUND_RESETS = [
  'image',
  'position-x',
  'position-y',
  'size',
  'repeat',
  'attachment',
  'origin',
  'clip',
].map((part) => `background-${part}`);

// The initial value of each longhand that a shorthand here can omit.
const INITIAL = {
  'background-color': 'transparent',
  'background-image': 'none',
  'outline-width': 'medium',
  'outline-style': 'none',
  'font-style': 'normal',
  'font-weight': 'normal',
  'line-height': 'normal',
  'animation-name': 'none',
  'animation-duration': '0ms',
  'animation-delay': '0ms',
  'animation-timing-function': 'ease',
  'animation-iteration-count': '1',
  'transition-property': 'all',
  'transition-duration': '0ms',
  'transition-delay': '0ms',
  'transition-timing-function': 'ease',
  'transition-behavior': 'normal',
  'text-decoration-line': 'none',
  'text-decoration-style': 'solid',
  'text-decoration-color': 'currentcolor',
  'text-decoration-thickness': 'auto',
  'list-style-type': 'disc',
  'list-style-position': 'outside',
  'list-style-image': 'none',
};
const initialOf = (longhand) =>
  INITIAL[longhand] ??
  (/^border-.*-width$/.test(longhand)
    ? 'medium'
    : /^border-.*-style$/.test(longhand)
      ? 'none'
      : /^border-.*-color$/.test(longhand)
        ? 'currentcolor'
        : 'initial');

const boxOf = (names) => (value) => {
  const v = splitValue(value);
  if (v.length > names.length) throw new Error(`too many values: ${value}`);
  const at = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
  return names.map((name, i) => [name, at[i]]);
};
const pairOf = (names) => (value) => {
  const v = splitValue(value);
  if (v.length > 2) throw new Error(`too many values: ${value}`);
  return [
    [names[0], v[0]],
    [names[1], v[1] ?? v[0]],
  ];
};

/** `1px solid red` as `{ width, style, color }`, with only what is written. */
export function lineParts(value) {
  const out = {};
  for (const word of splitValue(value)) {
    const part = LINE_STYLES.has(word)
      ? 'style'
      : /^[\d.]/.test(word)
        ? 'width'
        : 'color';
    if (out[part] != null) throw new Error(`two ${part} values: ${value}`);
    out[part] = word;
  }
  return out;
}

const TIME = /^-?[\d.]+m?s$/i;
const EASING =
  /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|(?:cubic-bezier|steps|linear)\(.*\))$/;

/** One animation or transition, with only the components that are written. */
export function motionParts(value, name) {
  const out = {};
  const put = (part, word) => {
    if (out[part] != null) throw new Error(`two ${part} values: ${value}`);
    out[part] = word;
  };
  for (const word of splitValue(value)) {
    if (TIME.test(word)) put(out.duration == null ? 'duration' : 'delay', word);
    else if (EASING.test(word)) put('timing-function', word);
    else if (name === 'name' && /^(?:infinite|[\d.]+)$/.test(word))
      put('iteration-count', word);
    else put(name, word);
  }
  return out;
}

const MOTION_INITIAL = {
  duration: '0s',
  delay: '0s',
  'timing-function': 'ease',
};

/**
 * One or several transitions as one list for each component. CSS repeats a
 * shorter list, so a component that is equal everywhere is written once.
 */
export function transitionParts(value) {
  const layers = splitValue(value, ',').map((layer) =>
    motionParts(layer, 'property'),
  );
  const out = { property: layers.map((l) => l.property ?? 'all').join(',') };
  for (const [part, initial] of Object.entries(MOTION_INITIAL)) {
    if (layers.every((layer) => layer[part] == null)) continue;
    const list = layers.map((layer) => layer[part] ?? initial);
    out[part] = new Set(list).size === 1 ? list[0] : list.join(',');
  }
  return out;
}

/** `15px/1.5 family`, with only the components that are written. */
export function fontParts(value) {
  const match = /^(\S+?)(?:\/(\S+))? (.+)$/.exec(spelling(value));
  if (match == null || !/^[\d.]/.test(match[1]))
    throw new Error(`unread font: ${value}`);
  const [, size, height, family] = match;
  return {
    'font-size': size,
    ...(height == null ? {} : { 'line-height': height }),
    'font-family': family,
  };
}

const lineOf = (sides, resets) => (value) => {
  const parts = lineParts(value);
  return [
    ...sides.flatMap((side) =>
      PARTS.map((part) => [`border-${side}-${part}`, parts[part]]),
    ),
    ...resets.map((name) => [name]),
  ];
};

const SHORTHANDS = {
  margin: boxOf(SIDES.map((s) => `margin-${s}`)),
  padding: boxOf(SIDES.map((s) => `padding-${s}`)),
  inset: boxOf(SIDES),
  'border-radius': boxOf(CORNERS.map((c) => `border-${c}-radius`)),
  gap: pairOf(['row-gap', 'column-gap']),
  'place-items': pairOf(['align-items', 'justify-items']),
  border: lineOf(SIDES, IMAGE),
  'border-block': lineOf(['block-start', 'block-end'], []),
  'border-inline': lineOf(['inline-start', 'inline-end'], []),
  ...Object.fromEntries(
    SIDES.map((side) => [`border-${side}`, lineOf([side], [])]),
  ),
  ...Object.fromEntries(
    PARTS.map((part) => [
      `border-${part}`,
      boxOf(SIDES.map((side) => `border-${side}-${part}`)),
    ]),
  ),
  ...Object.fromEntries(
    ['margin', 'padding'].flatMap((name) =>
      ['block', 'inline'].map((axis) => [
        `${name}-${axis}`,
        pairOf([`${name}-${axis}-start`, `${name}-${axis}-end`]),
      ]),
    ),
  ),
  outline: (value) => {
    const parts = lineParts(value);
    return PARTS.map((part) => [`outline-${part}`, parts[part]]);
  },
  flex: (value) => {
    const v = splitValue(value);
    const [grow, shrink, basis] =
      v[0] === 'none'
        ? ['0', '0', 'auto']
        : v.length === 1
          ? [v[0], '1', '0%']
          : v;
    if (basis == null) throw new Error(`unread flex: ${value}`);
    return [
      ['flex-grow', grow],
      ['flex-shrink', shrink],
      ['flex-basis', basis],
    ];
  },
  background: (value) => {
    const v = splitValue(value);
    if (v.length > 1 || /url\(|gradient\(/.test(value))
      throw new Error(`unread background: ${value}`);
    return [
      ['background-color', v[0] === 'none' ? undefined : v[0]],
      ...BACKGROUND_RESETS.map((name) => [name]),
    ];
  },
  font: (value) => {
    const parts = fontParts(value);
    return [
      ...Object.entries(parts),
      ...['font-style', 'font-weight', 'line-height', ...FONT_RESETS]
        .filter((name) => parts[name] == null)
        .map((name) => [name]),
    ];
  },
  animation: (value) => {
    const parts = value === 'none' ? {} : motionParts(value, 'name');
    return [
      'name',
      'duration',
      'delay',
      'timing-function',
      'iteration-count',
      'direction',
      'fill-mode',
      'play-state',
      'timeline',
      'range-start',
      'range-end',
    ].map((part) => [`animation-${part}`, parts[part]]);
  },
  transition: (value) => {
    const parts = transitionParts(value);
    return ['property', 'duration', 'delay', 'timing-function', 'behavior'].map(
      (part) => [`transition-${part}`, parts[part]],
    );
  },
  'list-style': (value) => {
    if (splitValue(value).length > 1)
      throw new Error(`unread list-style: ${value}`);
    return [
      ['list-style-type', value],
      ['list-style-position'],
      ['list-style-image'],
    ];
  },
  'text-decoration': (value) => {
    const parts = {};
    for (const word of splitValue(value))
      parts[
        /^(?:none|underline|overline|line-through)$/.test(word)
          ? 'line'
          : /^(?:solid|double|dotted|dashed|wavy)$/.test(word)
            ? 'style'
            : 'color'
      ] = word;
    return ['line', 'style', 'color', 'thickness'].map((part) => [
      `text-decoration-${part}`,
      parts[part],
    ]);
  },
};

const WIDE = /^(?:inherit|initial|unset|revert|revert-layer)$/;

/** The longhands that a declaration sets, by name. What it omits is initial. */
export function longhandsOf(property, value) {
  const shorthand = SHORTHANDS[property];
  // `font: inherit` is the keyword on each longhand of a written font.
  if (property === 'font' && WIDE.test(value))
    return new Map(shorthand('1px x').map(([name]) => [name, value]));
  if (shorthand != null && WIDE.test(value) && value !== 'initial')
    throw new Error(`unread ${property}: ${value}`);
  const pairs = shorthand == null ? [[property, value]] : shorthand(value);
  return new Map(
    pairs.map(([name, text]) => {
      const canon = text == null ? 'initial' : canonicalValue(text);
      return [name, canon === initialOf(name) ? 'initial' : canon];
    }),
  );
}

/** The declarations of the rules of a stylesheet, with `var()` replaced. */
export function emittedDeclarations(css, variables) {
  const out = [];
  postcss.parse(css).walkDecls(({ prop, value }) => {
    let text = value;
    for (let i = 0; i < 8 && text.includes('var('); i += 1)
      text = text.replace(/var\((--[\w-]+)\)/g, (_, name) => {
        if (!variables.has(name)) throw new Error(`no variable ${name}`);
        return variables.get(name);
      });
    out.push([prop, text]);
  });
  return out;
}

/** The custom properties that a stylesheet declares. */
export function customProperties(css) {
  const out = new Map();
  postcss.parse(css).walkDecls(/^--/, ({ prop, value }) => {
    if (!out.has(prop)) out.set(prop, value);
  });
  return out;
}

/**
 * Differences between one declaration of the design and what was emitted.
 * `missing` and `different` break equality. `added` holds the longhands that
 * only the output sets: the caller decides whether a documented rule adds them.
 */
export function compareCss(design, emitted) {
  const wanted = longhandsOf(design.property, design.value);
  const found = new Map();
  for (const [property, value] of emitted)
    for (const [name, text] of longhandsOf(property, value))
      found.set(name, text);
  const missing = [...wanted.keys()].filter((name) => !found.has(name));
  const different = [...wanted.keys()].filter(
    (name) => found.has(name) && found.get(name) !== wanted.get(name),
  );
  const added = [...found.keys()].filter((name) => !wanted.has(name));
  return { missing, different, added };
}
