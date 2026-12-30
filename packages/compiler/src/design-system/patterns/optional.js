/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the patterns that a definition asks for by name (CE-10.2).
 *
 * `patterns: ['divider']` gives `patterns.divider()` to the pages. A project
 * without the list has none of them, and its output does not change. Each one
 * holds a rule that is easy to get wrong by hand. What needs no pattern is in
 * `INSTEAD`.
 *
 * A parameter is its own entry of the catalog, except `names`: the values are
 * then names of the definition. `declare` gives ordinary declarations: the
 * property policy checks them, and `parameterOf` says which parameter a
 * refused property comes from.
 */

// The first member of a negated token. No import here: this module is in the
// `config` entry, which every definition loads.
const NEGATIVE_MARKER = '$negative';

const tokens = (category, responsive = true) => ({
  responsive,
  category,
  token: true,
});
const choice = (values, responsive = true) => ({ responsive, values });
const names = (kind) => ({ responsive: false, names: kind });

const isMap = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.getOwnPropertySymbols(value).length === 0;

/** `value`, or each value of a condition map, through `change`. */
export function eachValue(value, change) {
  if (!isMap(value)) return change(value);
  return Object.fromEntries(
    Object.entries(value).map(([name, own]) => [name, eachValue(own, change)]),
  );
}

// Trusted by identity, so a page that writes the form has the usual refusal.
const NEGATIVES = new WeakSet();
function negated(ref) {
  const value = Object.freeze([NEGATIVE_MARKER, ref]);
  NEGATIVES.add(value);
  return value;
}

/** The token that a value negates, or null. */
export function negatedToken(value, refKind) {
  return Array.isArray(value) &&
    value.length === 2 &&
    value[0] === NEGATIVE_MARKER &&
    (refKind === 'author' || NEGATIVES.has(value))
    ? value[1]
    : null;
}

const HIDDEN = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
};

const PLACES = ['top', 'middle', 'bottom'].flatMap((block) =>
  ['start', 'center', 'end'].map((inline) => `${block}-${inline}`),
);

const CENTRED = ['middle', 'center'];

/** The two insets of one axis. `part` is 0 for the block axis, 1 for the other. */
function insets(placement, part, offset) {
  const at = (sides) =>
    eachValue(placement, (place) => {
      const side = place.split('-')[part];
      if (sides.includes(side)) return offset ?? '0';
      return sides.includes('top') && CENTRED.includes(side) ? '50%' : 'auto';
    });
  return [at(['top', 'start']), at(['bottom', 'end'])];
}

const usesSide = (placement, part) => {
  let used = false;
  eachValue(placement, (place) => {
    used ||= !CENTRED.includes(place.split('-')[part]);
  });
  return used;
};

export const OPTIONAL_PATTERNS = Object.freeze({
  linkOverlay: {
    parameters: { part: choice(['root', 'link', 'above'], false) },
    // Fixed names: a recipe writes the same thing before the definition exists.
    conditions: { before: '::before' },
    resources: { empty: { kind: 'content', value: [''] } },
    // A stacking level is always a token.
    tokens: { 'zIndices.above': '1' },
    declare({ part = 'link' }, ref) {
      // `isolation` keeps the layer of `above` in the root.
      if (part === 'root')
        return { position: 'relative', isolation: 'isolate' };
      if (part === 'above')
        return { position: 'relative', zIndex: ref('zIndices.above') };
      return {
        content: { before: ['$resource', 'empty'] },
        position: { before: 'absolute' },
        inset: { before: '0' },
      };
    },
  },
  container: {
    parameters: { size: tokens('sizes'), gutter: tokens('spacing') },
    parameterOf: { maxInlineSize: 'size', paddingInline: 'gutter' },
    // The full size first: automatic margins make a flex or grid item shrink.
    declare: ({ size, gutter }) => ({
      boxSizing: 'border-box',
      inlineSize: '100%',
      marginInline: 'auto',
      ...(size == null ? {} : { maxInlineSize: size }),
      ...(gutter == null ? {} : { paddingInline: gutter }),
    }),
  },
  queryContainer: {
    parameters: { name: names('containers') },
    parameterOf: { containerName: 'name' },
    declare: ({ name }) => ({
      containerType: 'inline-size',
      ...(name == null ? {} : { containerName: name }),
    }),
  },
  divider: {
    parameters: {
      orientation: choice(['horizontal', 'vertical']),
      thickness: tokens('borderWidths'),
      color: tokens('colors'),
    },
    defaults: { orientation: 'horizontal', thickness: '1px' },
    parameterOf: { borderWidth: 'thickness', borderColor: 'color' },
    // A border without a style has no width, so only the style changes sides.
    declare({ orientation, thickness, color }) {
      const drawn = (own) =>
        eachValue(orientation, (value) => (value === own ? 'solid' : 'none'));
      return {
        // An `hr` has automatic margins, a centred row gives no height.
        margin: '0',
        alignSelf: 'stretch',
        borderWidth: thickness,
        borderBlockStartStyle: drawn('horizontal'),
        borderBlockEndStyle: 'none',
        borderInlineStartStyle: drawn('vertical'),
        borderInlineEndStyle: 'none',
        ...(color == null ? {} : { borderColor: color }),
      };
    },
  },
  float: {
    parameters: {
      placement: choice(PLACES),
      offsetBlock: tokens('spacing', false),
      offsetInline: tokens('spacing', false),
    },
    defaults: { placement: 'top-end' },
    parameterOf: {
      insetBlockStart: 'offsetBlock',
      insetBlockEnd: 'offsetBlock',
      insetInlineStart: 'offsetInline',
      insetInlineEnd: 'offsetInline',
    },
    // A box without a size that centres its content: no translation, which
    // does not follow the direction.
    declare({ placement, offsetBlock, offsetInline }) {
      const [insetBlockStart, insetBlockEnd] = insets(
        placement,
        0,
        offsetBlock,
      );
      const [insetInlineStart, insetInlineEnd] = insets(
        placement,
        1,
        offsetInline,
      );
      return {
        position: 'absolute',
        display: 'grid',
        justifyContent: 'center',
        alignContent: 'center',
        inlineSize: '0',
        blockSize: '0',
        whiteSpace: 'nowrap',
        insetBlockStart,
        insetBlockEnd,
        insetInlineStart,
        insetInlineEnd,
      };
    },
    // An offset that no place uses is in no declaration: checked all the same.
    unused: ({ placement, offsetBlock, offsetInline }) => ({
      ...(offsetBlock == null || usesSide(placement, 0)
        ? {}
        : { insetBlockStart: offsetBlock }),
      ...(offsetInline == null || usesSide(placement, 1)
        ? {}
        : { insetInlineStart: offsetInline }),
    }),
  },
  bleed: {
    parameters: { inline: tokens('spacing'), block: tokens('spacing') },
    parameterOf: { marginInline: 'inline', marginBlock: 'block' },
    declare({ inline, block }) {
      return {
        ...(inline == null ? {} : { marginInline: eachValue(inline, negated) }),
        ...(block == null ? {} : { marginBlock: eachValue(block, negated) }),
      };
    },
  },
  visuallyHidden: {
    parameters: { when: names('conditions') },
    declare: ({ when }) => (when == null ? { ...HIDDEN } : under(when, HIDDEN)),
  },
});

function under(condition, declarations) {
  return Object.fromEntries(
    Object.entries(declarations).map(([property, value]) => [
      property,
      { [condition]: value },
    ]),
  );
}

export const OPTIONAL_PATTERN_IDS = Object.freeze(
  Object.keys(OPTIONAL_PATTERNS),
);

// The names of Panda that need no pattern here, with what to write.
const INSTEAD = {
  flex: 'Use patterns.inline() for a row or patterns.stack() for a column',
  vstack: "Use patterns.stack({ align: 'center' })",
  hstack: 'Use patterns.inline()',
  spacer: 'Write flex: 1 in create()',
  square: 'Write width and height with one token in create()',
  circle: 'Write width, height and borderRadius in create()',
  aspectRatio: 'Write aspectRatio with a ratios token in create()',
  gridItem: 'Write gridColumn or gridRow in create()',
  wrap: "Use patterns.inline() and write flexWrap: 'wrap' in create()",
  cq: 'Use patterns.queryContainer()',
};

/** What to write for a name that is no pattern of the project, or ''. */
export function patternHint(patternId, inDefinition = false) {
  if (typeof patternId !== 'string') return '';
  if (Object.hasOwn(INSTEAD, patternId)) return ` ${INSTEAD[patternId]}.`;
  return !inDefinition && Object.hasOwn(OPTIONAL_PATTERNS, patternId)
    ? ` The definition adds it with patterns: ['${patternId}'].`
    : '';
}
