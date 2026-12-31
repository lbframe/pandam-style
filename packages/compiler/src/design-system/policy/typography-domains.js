/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - fonts, decorations, lists, counters, generated content and
 * writing modes (CE-06.2).
 *
 * `TYPOGRAPHY_ROWS` are opt-in rows, as in `text-domains.js`, approved through
 * `propertyDomains`. `TYPOGRAPHY_READERS` read the approved literals of several
 * keywords, each with one canonical spelling. A structure is a kind of named
 * resources (`TYPOGRAPHY_RESOURCE_KINDS`), written by the definition only.
 *
 * The text of an author reaches the stylesheet through `cssString` alone.
 *
 * Its only import has none, so the compat-data generator reads the same names.
 */

import { checked, integerOf, recordOf } from './global-domains.js';

// Counter styles that the pinned browser data records as standard keywords.
const COUNTER_STYLES = (
  'disc circle square disclosure-open disclosure-closed decimal ' +
  'decimal-leading-zero lower-alpha upper-alpha lower-latin upper-latin ' +
  'lower-roman upper-roman lower-greek arabic-indic armenian lower-armenian ' +
  'upper-armenian bengali cambodian cjk-decimal cjk-earthly-branch ' +
  'cjk-heavenly-stem cjk-ideographic devanagari ethiopic-numeric georgian ' +
  'gujarati gurmukhi hebrew hiragana hiragana-iroha japanese-formal ' +
  'japanese-informal kannada katakana katakana-iroha khmer ' +
  'korean-hangul-formal korean-hanja-formal korean-hanja-informal lao ' +
  'malayalam mongolian myanmar oriya persian simp-chinese-formal ' +
  'simp-chinese-informal tamil telugu thai tibetan trad-chinese-formal ' +
  'trad-chinese-informal'
).split(' ');

const NUMERIC =
  '[ <numeric-figure-values> || <numeric-spacing-values> || <numeric-fraction-values> || ordinal || slashed-zero ]';
const LIGATURES =
  '[ <common-lig-values> || <discretionary-lig-values> || <historical-lig-values> || <contextual-alt-values> ]';
const EAST_ASIAN =
  '[ <east-asian-variant-values> || <east-asian-width-values> || ruby ]';
const LINES = '[ underline || overline || line-through || blink ]';
const UNDER = '[ under || [ left | right ] ]';
const MARKS =
  '[ [ filled | open ] || [ dot | circle | double-circle | triangle | sesame ] ]';
const MARK_PLACE = '[ over | under ] && [ right | left ]?';
const THICKNESS = '<length-percentage [0,\u221E]>';

// #582: the metrics of the over side and of the under side. No engine that the
// default targets have takes an ideographic one.
const TEXT_EDGES = [
  'text alphabetic',
  'cap text',
  'cap alphabetic',
  'ex text',
  'ex alphabetic',
];
const TRIMS = ['trim-start', 'trim-end', 'trim-both'];
// #601: the letters of a word that breaks, then before and after the break.
const LIMIT = '<integer [0,\u221E]>';
const LIMITS = `[ auto | ${LIMIT} ]{2,3}`;
const LINE_WIDTH = '<length [0,\u221E]>';
const strokeWidth = {
  grammar: `${LINE_WIDTH} | thin | medium | thick`,
  tokens: ['borderWidths'],
  scalar: [LINE_WIDTH, 1, 1],
};
const FONT_VARIANTS = [
  'ligatures',
  'caps',
  'alternates',
  'numeric',
  'east-asian',
  'position',
  'emoji',
];

const rows = (family, entries) =>
  Object.entries(entries).map(([key, entry]) => ({
    key,
    family,
    ...(typeof entry === 'string' ? { grammar: entry } : entry),
  }));

export const TYPOGRAPHY_ROWS = Object.freeze([
  ...rows('text-basic', {
    fontFeatureSettings: 'normal',
    fontVariantNumeric: `normal | ${NUMERIC}`,
    lineBreak: 'auto | loose | normal | strict | anywhere',
    tabSize: '<number [0,\u221E]> | <length [0,\u221E]>',
    textDecorationStyle: 'solid | double | dotted | dashed | wavy',
    textDecorationThickness: {
      grammar: `auto | from-font | ${THICKNESS}`,
      tokens: ['spacing'],
      scalar: [THICKNESS, 1, 1],
    },
    textRendering:
      'auto | optimizeSpeed | optimizeLegibility | geometricPrecision',
    textTransform:
      'none | capitalize | uppercase | lowercase | full-width | full-size-kana',
    textUnderlinePosition: `auto | from-font | ${UNDER}`,
    // A percentage is later than the default targets, and no statement of a
    // length would tell it.
    wordSpacing: 'normal | <length>',
  }),
  ...rows('text-advanced', {
    fontStretch:
      'normal | ultra-condensed | extra-condensed | condensed | semi-condensed | semi-expanded | expanded | extra-expanded | ultra-expanded | <percentage [0,\u221E]>',
    fontVariantCaps:
      'normal | small-caps | all-small-caps | petite-caps | all-petite-caps | unicase | titling-caps',
    fontVariantLigatures: `normal | none | ${LIGATURES}`,
    fontVariantEastAsian: `normal | ${EAST_ASIAN}`,
    fontVariantPosition: 'normal | sub | super',
    fontVariantAlternates: 'normal | historical-forms',
    fontVariationSettings: 'normal',
    fontKerning: 'auto | normal | none',
    fontOpticalSizing: 'auto | none',
    fontSynthesisWeight: 'auto | none',
    fontSynthesisStyle: 'auto | none',
    fontSynthesisSmallCaps: 'auto | none',
    textAlignLast: 'auto | start | end | left | right | center | justify',
    textDecorationSkipInk: 'auto | none | all',
    textEmphasisStyle: `none | ${MARKS}`,
    textEmphasisColor: { grammar: '<color>', colors: true },
    textEmphasisPosition: MARK_PLACE,
    // #582. A declared palette has a name that no rule of the compiler gives,
    // and a metric of `font-size-adjust` is later than its number.
    fontPalette: 'normal | light | dark',
    fontSizeAdjust: 'none | from-font | <number [0,\u221E]>',
    fontVariant: {
      grammar: 'normal | none',
      longhands: FONT_VARIANTS.map((part) => `font-variant-${part}`),
    },
    // A `hyphen` resource is the character.
    hyphenateCharacter: 'auto',
    hyphenateLimitChars: `auto | ${LIMIT} | ${LIMITS}`,
    // No Chromium has the values that name a pair of scripts, nor `auto`.
    textAutospace: 'normal | no-autospace | <autospace>',
    textBoxTrim: `none | ${TRIMS.join(' | ')}`,
    textBoxEdge: {
      grammar: 'auto | text | <text-edge>',
      opaqueValues: TEXT_EDGES,
    },
    // One spelling: the trim, then the edge if it is not `auto`.
    textBox: {
      grammar: `normal | ${TRIMS.join(' | ')} | [ <'text-box-trim'> || <'text-box-edge'> ]`,
      opaqueValues: TRIMS.flatMap((trim) =>
        ['text', ...TEXT_EDGES].map((edge) => `${trim} ${edge}`),
      ),
      longhands: ['text-box-trim', 'text-box-edge'],
    },
    WebkitTextFillColor: { grammar: '<color>', colors: true },
    WebkitTextStroke: {
      ...strokeWidth,
      longhands: ['-webkit-text-stroke-width', '-webkit-text-stroke-color'],
    },
    WebkitTextStrokeWidth: strokeWidth,
    WebkitTextStrokeColor: { grammar: '<color>', colors: true },
  }),
  ...rows('lists-generated-content', {
    listStyleType: ['none', ...COUNTER_STYLES].join(' | '),
    listStylePosition: 'inside | outside',
    // An `asset` resource is the image (CE-09.2).
    listStyleImage: 'none',
    content: 'normal | none',
  }),
  ...rows('counters-quotes', {
    counterReset: 'none',
    counterIncrement: 'none',
    counterSet: 'none',
    quotes: 'auto | none',
  }),
  ...rows('writing-modes', {
    writingMode:
      'horizontal-tb | vertical-rl | vertical-lr | sideways-rl | sideways-lr',
    textOrientation: 'mixed | upright | sideways',
    textCombineUpright: 'none | all',
    direction: 'ltr | rtl',
    unicodeBidi:
      'normal | embed | isolate | bidi-override | isolate-override | plaintext',
    rubyPosition: 'over | under',
    rubyAlign: 'start | center | space-between | space-around',
  }),
]);

// ---------------------------------------------------------------------------
// Readers of approved literals: `{ canonical }`, or `{ rule }`.

/**
 * Keywords in any order, at most one of each group, written in the order of the
 * groups. `isFirstNeeded` asks for a word of the first group.
 */
const wordsOf =
  (groups, isFirstNeeded = false) =>
  (value) => {
    const words = String(value).trim().toLowerCase().split(/\s+/);
    const found = groups.map((group) =>
      words.filter((word) => group.includes(word)),
    );
    const isValid =
      found.every((own) => own.length <= 1) &&
      found.flat().length === words.length &&
      !(isFirstNeeded && found[0].length === 0);
    return isValid
      ? { canonical: found.flat().join(' ') }
      : { rule: 'grammar-mismatch' };
  };

/** Grammar branch -> its reader. */
export const TYPOGRAPHY_READERS = new Map([
  [
    NUMERIC,
    wordsOf([
      ['lining-nums', 'oldstyle-nums'],
      ['proportional-nums', 'tabular-nums'],
      ['diagonal-fractions', 'stacked-fractions'],
      ['ordinal'],
      ['slashed-zero'],
    ]),
  ],
  [
    LIGATURES,
    wordsOf([
      ['common-ligatures', 'no-common-ligatures'],
      ['discretionary-ligatures', 'no-discretionary-ligatures'],
      ['historical-ligatures', 'no-historical-ligatures'],
      ['contextual', 'no-contextual'],
    ]),
  ],
  [
    EAST_ASIAN,
    wordsOf([
      ['jis78', 'jis83', 'jis90', 'jis04', 'simplified', 'traditional'],
      ['full-width', 'proportional-width'],
      ['ruby'],
    ]),
  ],
  // `blink` is deprecated, and no engine blinks.
  [LINES, wordsOf([['underline'], ['overline'], ['line-through']])],
  [UNDER, wordsOf([['under'], ['left', 'right']])],
  [
    MARKS,
    wordsOf([
      ['filled', 'open'],
      ['dot', 'circle', 'double-circle', 'triangle', 'sesame'],
    ]),
  ],
  [
    MARK_PLACE,
    wordsOf(
      [
        ['over', 'under'],
        ['right', 'left'],
      ],
      true,
    ),
  ],
  // One spelling, the shortest: a third limit that is the second is not written,
  // nor a second one that is `auto` alone. A number alone is a number.
  [
    LIMITS,
    (value, { numeric }) => {
      const limits = String(value)
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .map((word) => (word === 'auto' ? word : numeric(LIMIT, word)));
      if (limits.length > 3 || limits.includes(null))
        return { rule: 'grammar-mismatch' };
      if (limits.length === 3 && limits[2] === limits[1]) limits.pop();
      if (limits.length === 2 && limits[1] === 'auto') limits.pop();
      const canonical = limits.join(' ');
      return {
        canonical: /^\d+$/.test(canonical) ? Number(canonical) : canonical,
      };
    },
  ],
]);

// ---------------------------------------------------------------------------
// Strings.

const MAX_TEXT = 512;
// Control characters but the newline, half of a character, and what opens or
// closes a direction: it would reorder the text of the page around it.
const NO_TEXT = /[^\P{Cc}\n]|\p{Cs}|[\u202a-\u202e\u2066-\u2069]/u;
// A minifier can write an escaped character back, inside a `<style>` element.
const MARKUP = /<[/!]/;
// What a string shows as it is. The rest is written as an escape: what means
// something in CSS or HTML, and what an editor does not show.
const READABLE =
  /^(?!["'\\<>{}()[\];@/*]|\p{Default_Ignorable_Code_Point})[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u;

/** The CSS string of a text, or null for a text that no string may hold. */
export function cssString(text) {
  if (typeof text !== 'string' || NO_TEXT.test(text) || MARKUP.test(text))
    return null;
  const characters = [...text];
  if (characters.length > MAX_TEXT) return null;
  return `"${characters
    .map((own) =>
      READABLE.test(own) ? own : `\\${own.codePointAt(0).toString(16)} `,
    )
    .join('')}"`;
}

function textOf(value, path, tools) {
  const text = cssString(value);
  if (text == null) tools.refuse(path, 'text');
  return text;
}

// ---------------------------------------------------------------------------
// Resources. `tools` are those of `effect-domains.js`, with `property`, the
// property that the reference is written on, and `resource(value, kind, path)`,
// the resource of that kind that a reference names.

const isRecord = (value) =>
  value != null && typeof value === 'object' && !Array.isArray(value);

/** Whether the list has 1 to `max` entries. */
function isCounted(value, max, tools, reason) {
  if (value.length > 0 && value.length <= max) return true;
  tools.refuse([], reason);
  return false;
}

const MAX_TAGS = 32;
const TAG = /^[ -~]{4}$/;

/** `[tag, number]` pairs: `"ss01" 1,"cv05" 2`. */
const composeTags = (type) => (value, tools) => {
  if (!isCounted(value, MAX_TAGS, tools, 'tag-count')) return null;
  const seen = new Set();
  return Array.from(value, (entry, index) => {
    const path = [String(index)];
    if (!Array.isArray(entry) || entry.length !== 2) {
      tools.refuse(path, 'tag-pair');
      return null;
    }
    const [tag, setting] = entry;
    const text = TAG.test(tag) ? cssString(tag) : null;
    if (text == null || seen.has(tag)) {
      tools.refuse([...path, '0'], text == null ? 'tag' : 'tag-duplicate');
      return null;
    }
    seen.add(tag);
    // A text such as `'1'` is no number of a font.
    if (typeof setting !== 'number') {
      tools.refuse([...path, '1'], 'expected-number');
      return null;
    }
    return `${text} ${tools.numeric(setting, [type], [...path, '1'])}`;
  }).join(',');
};

const MAX_PAIRS = 16;

function composeQuotes(value, tools) {
  if (!isCounted(value, MAX_PAIRS, tools, 'quote-count')) return null;
  return Array.from(value, (pair, index) => {
    if (!Array.isArray(pair) || pair.length !== 2) {
      tools.refuse([String(index)], 'quote-pair');
      return null;
    }
    return Array.from(pair, (text, side) =>
      textOf(text, [String(index), String(side)], tools),
    ).join(' ');
  }).join(' ');
}

const MAX_COUNT = 1_000_000;
const COUNT = `<integer [-${MAX_COUNT},${MAX_COUNT}]>`;
const COUNTER_PROPERTIES = Object.freeze([
  'counterReset',
  'counterIncrement',
  'counterSet',
]);

/** What each property declares for a counter named `name` in CSS. */
const readCounter = (value, name) =>
  checked(() => {
    recordOf(value, [], ['start', 'step'], []);
    const integer = (key, initial) =>
      value[key] === undefined
        ? initial
        : integerOf(value[key], [key], -MAX_COUNT, MAX_COUNT);
    const start = `${name} ${integer('start', 0)}`;
    return {
      declares: {
        counterReset: start,
        counterIncrement: `${name} ${integer('step', 1)}`,
        counterSet: start,
      },
    };
  })();

/** Several counters on one element, each with its own integer or another one. */
function composeCounters(value, tools) {
  if (!isCounted(value, MAX_PAIRS, tools, 'counter-count')) return null;
  const seen = new Set();
  return Array.from(value, (entry, index) => {
    const path = [String(index)];
    const isPlain = Array.isArray(entry);
    if (
      !isPlain &&
      !(
        isRecord(entry) &&
        entry.counter !== undefined &&
        entry.value !== undefined &&
        Reflect.ownKeys(entry).length === 2
      )
    ) {
      tools.refuse(path, 'counter-entry');
      return null;
    }
    const at = isPlain ? path : [...path, 'counter'];
    const node = tools.resource(isPlain ? entry : entry.counter, 'counter', at);
    if (node == null) return null;
    if (seen.has(node.cssName)) {
      tools.refuse(at, 'counter-duplicate');
      return null;
    }
    seen.add(node.cssName);
    if (isPlain) return node.declares[tools.property];
    if (typeof entry.value !== 'number') {
      tools.refuse([...path, 'value'], 'expected-number');
      return null;
    }
    return `${node.cssName} ${tools.numeric(entry.value, [COUNT], [...path, 'value'])}`;
  }).join(' ');
}

function counterStyleOf(style, path, tools) {
  if (style === undefined) return '';
  if (COUNTER_STYLES.includes(style)) return `,${style}`;
  if (Array.isArray(style)) {
    const node = tools.resource(style, 'counterStyle', path);
    return node == null ? null : `,${node.cssName}`;
  }
  tools.refuse(path, 'counter-style');
  return null;
}

const QUOTES = ['open', 'close', 'no-open', 'no-close'];
// Text that the author of a page writes, never what its user types (`value`).
const ATTRIBUTE =
  /^(?:data-[a-z][a-z0-9-]{0,63}|aria-label|cite|datetime|href|lang|title)$/;

/**
 * The parts of `content` besides a string, by the field that names one, with the
 * other fields that each takes.
 */
const CONTENT_PARTS = {
  counter: {
    fields: ['style'],
    read({ counter, style }, path, tools) {
      const node = tools.resource(counter, 'counter', [...path, 'counter']);
      return `counter(${node?.cssName}${counterStyleOf(style, [...path, 'style'], tools)})`;
    },
  },
  counters: {
    fields: ['separator', 'style'],
    read({ counters, separator, style }, path, tools) {
      const node = tools.resource(counters, 'counter', [...path, 'counters']);
      const between = textOf(separator, [...path, 'separator'], tools);
      return `counters(${node?.cssName},${between}${counterStyleOf(style, [...path, 'style'], tools)})`;
    },
  },
  quote: {
    fields: [],
    read({ quote }, path, tools) {
      if (!QUOTES.includes(quote)) tools.refuse([...path, 'quote'], 'keyword');
      return `${quote}-quote`;
    },
  },
  attr: {
    fields: [],
    read({ attr }, path, tools) {
      if (typeof attr !== 'string' || !ATTRIBUTE.test(attr))
        tools.refuse([...path, 'attr'], 'attribute-name');
      return `attr(${String(attr)})`;
    },
  },
  image: {
    fields: [],
    read: ({ image }, path, tools) =>
      tools.resource(image, 'asset', [...path, 'image'])?.cssName,
  },
};
const MAX_PARTS = 32;

const isAlt = (part) =>
  isRecord(part) &&
  Object.hasOwn(part, 'alt') &&
  Reflect.ownKeys(part).length === 1;

function composeContent(value, tools) {
  if (!isCounted(value, MAX_PARTS, tools, 'content-count')) return null;
  const list = Array.from(value);
  const last = list.length - 1;
  // The alternative text ends the list, after what it stands for.
  const alt = last > 0 && isAlt(list[last]) ? list.pop() : null;
  const parts = list.map((part, index) => {
    const path = [String(index)];
    if (typeof part === 'string') return textOf(part, path, tools);
    const keys = isRecord(part) ? Reflect.ownKeys(part) : [];
    const name = Object.keys(CONTENT_PARTS).find((key) => keys.includes(key));
    const own = CONTENT_PARTS[name];
    if (
      own == null ||
      keys.some((k) => k !== name && !own.fields.includes(k))
    ) {
      tools.refuse(path, 'content-part');
      return null;
    }
    return own.read(part, path, tools);
  });
  return [
    parts.join(' '),
    ...(alt == null ? [] : [textOf(alt.alt, [String(last), 'alt'], tools)]),
  ].join(' / ');
}

// `approved`: the kind stays a source of its properties where a definition also
// approves keywords of them, such as the `none` that undoes it.
const kind = (properties, more) => ({
  properties,
  approved: properties,
  ...more,
});

/** #582: `['\u2010']`, what the browser writes where it breaks a word. */
function composeHyphen(value, tools) {
  if (value.length === 1) return textOf(value[0], ['0'], tools);
  tools.refuse([], 'hyphen');
  return null;
}

export const TYPOGRAPHY_RESOURCE_KINDS = Object.freeze({
  hyphen: {
    properties: ['hyphenateCharacter'],
    approved: ['hyphenateCharacter'],
    compose: composeHyphen,
  },
  fontFeatures: kind(['fontFeatureSettings'], {
    compose: composeTags('<integer [0,65535]>'),
  }),
  fontVariations: kind(['fontVariationSettings'], {
    compose: composeTags('<number [-32768,32767]>'),
  }),
  quotes: kind(['quotes'], { compose: composeQuotes }),
  counter: kind(COUNTER_PROPERTIES, { declares: readCounter }),
  counterGroup: kind(COUNTER_PROPERTIES, { compose: composeCounters }),
  content: kind(['content'], { compose: composeContent }),
});

/** The CSS names of the rows, which hold every property of the kinds. */
export function typographyPropertyNames() {
  return TYPOGRAPHY_ROWS.map(({ key }) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
