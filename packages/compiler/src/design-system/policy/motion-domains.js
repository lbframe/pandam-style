/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - transitions, animations and transforms (CE-08.2).
 *
 * `MOTION_ROWS` are opt-in rows, as in `layout-domains.js`, approved through
 * `propertyDomains`. `MOTION_READERS` read the approved literals that are more
 * than one keyword or one number, each with one canonical spelling. A list of
 * transform functions is structured: `MOTION_RESOURCE_KINDS`, as the filters.
 *
 * Its only import has none, so the compat-data generator reads the same names.
 */

import { composeFunctions } from './effect-domains.js';

const LENGTH_PERCENTAGE = '<length-percentage>';
const PAIR = `${LENGTH_PERCENTAGE}{2}`;
const FACTORS = '<number>{2}';
const AXIS_ANGLE = '[ x | y ] <angle>';
const NAMES = '<single-transition-property>#';
const EASINGS = '<easing-function>#';
const FEATURES = '<animateable-feature>#';

const row = (key, grammar, family = 'transforms', extra = {}) => ({
  key,
  grammar,
  family,
  ...extra,
});

export const MOTION_ROWS = Object.freeze([
  row(
    'animationDirection',
    'normal | reverse | alternate | alternate-reverse',
    'animations',
  ),
  row('animationFillMode', 'none | forwards | backwards | both', 'animations'),
  row('animationPlayState', 'running | paused', 'animations'),
  row('animationComposition', 'replace | add | accumulate', 'animations'),
  row('transitionBehavior', 'normal | allow-discrete', 'transitions'),
  row('translate', `none | ${LENGTH_PERCENTAGE} | ${PAIR}`, 'transforms', {
    tokens: ['spacing'],
    scalar: [LENGTH_PERCENTAGE, 1, 1],
  }),
  row('rotate', `none | <angle> | ${AXIS_ANGLE}`),
  row('scale', `none | <number> | ${FACTORS}`),
  row('transformOrigin', '<position>'),
  row('transformStyle', 'flat | preserve-3d'),
  row('perspective', 'none | <length [0,\u221E]>'),
  row('perspectiveOrigin', '<position>'),
  row('backfaceVisibility', 'visible | hidden'),
  // #582.
  row(
    'transformBox',
    'content-box | border-box | fill-box | stroke-box | view-box',
  ),
  row(
    'willChange',
    `auto | scroll-position | contents | ${FEATURES}`,
    'transitions',
  ),
]);

// ---------------------------------------------------------------------------
// Readers of approved literals. A reader returns `{ canonical }` or `{ rule }`,
// a rule of `READER_NOTES` or of the grammar.
// `tools.numeric(type, word)` gives the canonical text of one numeric literal,
// or null; `tools.isProperty(key)` tells a standard property of the catalog.
// `tools.property` is the property that takes the value.

const words = (value) => String(value).trim().split(/\s+/);
const mismatch = { rule: 'grammar-mismatch' };
const joined = (parts, separator) =>
  parts.includes(null) ? mismatch : { canonical: parts.join(separator) };

const pairOf = (type) => (value, tools) => {
  const parts = words(value);
  return parts.length === 2
    ? joined(
        parts.map((part) => tools.numeric(type, part)),
        ' ',
      )
    : mismatch;
};

function readAxisAngle(value, tools) {
  const [axis, angle, ...others] = words(value);
  const name = axis.toLowerCase();
  return ['x', 'y'].includes(name) && angle != null && others.length === 0
    ? joined([name, tools.numeric('<angle>', angle)], ' ')
    : mismatch;
}

const MAX_NAMES = 32;

/** Names of properties as a style writes them: `opacity, backgroundColor`. */
function readPropertyNames(value, tools) {
  const names = String(value)
    .split(',')
    .map((name) =>
      name
        .trim()
        .replace(/(?<=[a-z])-([a-z])/g, (_, letter) => letter.toUpperCase()),
    );
  return names.length <= MAX_NAMES &&
    new Set(names).size === names.length &&
    names.every(tools.isProperty)
    ? { canonical: names.join(', ') }
    : { rule: 'property-names' };
}

const HINTS = ['scroll-position', 'contents'];

/** What `will-change` announces: two hints, and properties of the catalog. */
function readFeatures(value, tools) {
  const names = String(value)
    .split(',')
    .map((name) => name.trim());
  const hints = names.filter((name) => HINTS.includes(name));
  const others = names.filter((name) => !HINTS.includes(name));
  const { rule, canonical } =
    others.length === 0 ? {} : readPropertyNames(others.join(','), tools);
  return rule != null ||
    canonical?.split(', ').includes('willChange') ||
    new Set(hints).size !== hints.length
    ? { rule: 'announced-names' }
    : {
        canonical: [...hints, ...(canonical == null ? [] : [canonical])].join(
          ', ',
        ),
      };
}

const STEP_POSITIONS = [
  'jump-start',
  'jump-end',
  'jump-none',
  'jump-both',
  'start',
  'end',
];

const EASING_KEYWORDS = [
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
];

const badEasing = { rule: 'easing' };

function readEasing(value, tools) {
  const [, name, text] =
    /^(cubic-bezier|steps)\(([^()]*)\)$/i.exec(String(value).trim()) ?? [];
  if (name == null) return badEasing;
  const args = text.split(',').map((part) => part.trim());
  const fn = name.toLowerCase();
  let parts;
  if (fn === 'cubic-bezier') {
    if (args.length !== 4) return badEasing;
    parts = args.map((part, index) =>
      tools.numeric(index % 2 === 0 ? '<number [0,1]>' : '<number>', part),
    );
  } else {
    if (args.length > 2) return badEasing;
    const position = args[1]?.toLowerCase();
    if (position !== undefined && !STEP_POSITIONS.includes(position))
      return badEasing;
    // One step without a jump at an end would have no jump at all.
    const least = position === 'jump-none' ? 2 : 1;
    parts = [
      tools.numeric(`<integer [${least},\u221E]>`, args[0]),
      ...(position === undefined ? [] : [position]),
    ];
  }
  return parts.includes(null)
    ? badEasing
    : { canonical: `${fn}(${parts.join(', ')})` };
}

/**
 * One easing, or for a transition one for each name of `transitionProperty`
 * (CE-14.1). A style writes one animation, so an animation takes one easing.
 */
function readEasings(value, tools) {
  const parts = String(value).split(/,(?![^()]*\))/);
  if (parts.length === 1) return readEasing(value, tools);
  if (!tools.property.startsWith('transition') || parts.length > MAX_NAMES)
    return badEasing;
  const list = parts.map((part) => {
    const keyword = part.trim().toLowerCase();
    return EASING_KEYWORDS.includes(keyword)
      ? keyword
      : (readEasing(part, tools).canonical ?? null);
  });
  return list.includes(null) ? badEasing : { canonical: list.join(', ') };
}

/** What a refused literal of these branches had to be, for its message. */
export const READER_NOTES = Object.freeze({
  'property-names':
    'it takes all, none, or different properties of the catalog as a style writes them, such as "opacity, backgroundColor"',
  'announced-names':
    'it takes auto, or scroll-position, contents and different properties of the catalog as a style writes them, such as "scroll-position, opacity"',
  easing:
    'it takes an easing keyword, cubic-bezier() with x from 0 to 1, or steps(), and for a transition a list of them. Declare a linear() easing as a token in tokens.easings',
});

/** Grammar branch -> its reader. */
export const MOTION_READERS = new Map([
  [NAMES, readPropertyNames],
  [FEATURES, readFeatures],
  [EASINGS, readEasings],
  [PAIR, pairOf(LENGTH_PERCENTAGE)],
  [FACTORS, pairOf('<number>')],
  [AXIS_ANGLE, readAxisAngle],
]);

// ---------------------------------------------------------------------------
// Transform functions, in the order in which CSS applies them. A `max` of 2
// takes one argument or a list of two.

const move = { types: [LENGTH_PERCENTAGE], spacing: true };
const depth = { types: ['<length>'], spacing: true };
const factor = { types: ['<number>'] };
const angle = { types: ['<angle>'] };
const TRANSFORM_FIELDS = new Map(
  Object.entries({
    translate: { ...move, max: 2 },
    translateX: move,
    translateY: move,
    translateZ: depth,
    scale: { ...factor, max: 2 },
    scaleX: factor,
    scaleY: factor,
    scaleZ: factor,
    rotate: angle,
    rotateX: angle,
    rotateY: angle,
    rotateZ: angle,
    skewX: angle,
    skewY: angle,
    perspective: { types: ['<length [0,\u221E]>'], spacing: true },
  }).map(([name, fn]) => [name, { name, ...fn }]),
);

export const MOTION_RESOURCE_KINDS = Object.freeze({
  transform: {
    properties: ['transform'],
    // The kind stays a source of the property where a definition also approves
    // literals of it, and `none` undoes it.
    approved: ['transform'],
    undo: 'none',
    compose: (value, tools) =>
      composeFunctions(TRANSFORM_FIELDS, 'transform', value, tools),
  },
});

/**
 * Whether CSS ignores a property in a frame: CSS Animations keeps only the
 * timing function and the composition, and no transition can be animated.
 */
export const ignoredInFrames = (property) =>
  /^(?:animation(?!TimingFunction$|Composition$)|transition)(?![a-z])/.test(
    property,
  );

/** The CSS names of the rows. */
export function motionPropertyNames() {
  return MOTION_ROWS.map(({ key }) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
