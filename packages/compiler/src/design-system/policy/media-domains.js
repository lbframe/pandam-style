/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - replaced elements, shapes and SVG paint (CE-05.4).
 *
 * A keyword or one number is a small value: `MEDIA_ROWS` are opt-in rows, as
 * in `layout-domains.js`, approved through `propertyDomains`. A shape or a
 * dash list is structured: `MEDIA_RESOURCE_KINDS` are kinds of named
 * resources (`resourceKinds`), written by the definition only and selected by
 * name. No value here names a URL (assets are CE-09) or a path string.
 *
 * The compiler does not know the element a style lands on: a row that CSS
 * applies to SVG or replaced elements only is emitted as written.
 *
 * Its only import has none, so the compat-data generator reads the same names.
 */

import { cssUrl } from './url-domains.js';

const NON_NEGATIVE = '<length-percentage [0,\u221E]>';
const OPACITY = '<number [0,1]> | <percentage [0,100]>';
// SVG takes a user unit without `px`; the compiler adds none to these rows.
const WIDTH = `<number [0,\u221E]> | ${NON_NEGATIVE}`;

const keywords = (key, grammar, family = 'svg-paint') => ({
  key,
  grammar,
  family,
});
const opacity = (key) => ({
  key,
  grammar: OPACITY,
  family: 'svg-paint',
  tokens: ['opacities'],
  scalar: [OPACITY, 1, 1],
});

const paint = (key) => ({
  key,
  grammar: '<color>',
  family: 'svg-paint',
  colors: true,
});
// #582: the place and the size of a shape. CSS takes no number without a unit.
const geometry = (key, grammar, type) => ({
  key,
  grammar,
  family: 'svg-geometry',
  tokens: ['spacing'],
  scalar: [type, 1, 1],
});

// Every order of one to three of the paint layers, as CSS writes them.
const LAYERS = ['fill', 'stroke', 'markers'];
const orders = (rest) =>
  rest.flatMap((first) => [
    first,
    ...orders(rest.filter((other) => other !== first)).map(
      (tail) => `${first} ${tail}`,
    ),
  ]);

export const MEDIA_ROWS = Object.freeze([
  keywords(
    'objectFit',
    'fill | contain | cover | none | scale-down',
    'media-objects',
  ),
  { key: 'objectPosition', grammar: '<position>', family: 'media-objects' },
  // CE-14.1: this row and `dominantBaseline`.
  keywords(
    'imageRendering',
    'auto | smooth | crisp-edges | pixelated',
    'image-rendering',
  ),
  // #582: no engine takes the angle and `flip`.
  keywords('imageOrientation', 'from-image | none', 'image-rendering'),
  keywords('clipRule', 'nonzero | evenodd'),
  keywords('shapeOutside', 'none', 'shapes'),
  {
    key: 'shapeMargin',
    grammar: NON_NEGATIVE,
    family: 'shapes',
    tokens: ['spacing'],
    scalar: [NON_NEGATIVE, 1, 1],
  },
  {
    key: 'shapeImageThreshold',
    grammar: '<number [0,1]>',
    family: 'shapes',
  },
  opacity('fillOpacity'),
  keywords('fillRule', 'nonzero | evenodd'),
  opacity('strokeOpacity'),
  {
    key: 'strokeWidth',
    grammar: WIDTH,
    family: 'svg-icon-paint',
    tokens: ['spacing'],
    scalar: [WIDTH, 1, 1],
  },
  {
    key: 'strokeDasharray',
    grammar: `none | ${WIDTH}`,
    family: 'svg-paint',
  },
  {
    key: 'strokeDashoffset',
    grammar: '<number> | <length-percentage>',
    family: 'svg-paint',
    tokens: ['spacing'],
    scalar: ['<number> | <length-percentage>', 1, 1],
  },
  keywords('strokeLinecap', 'butt | round | square'),
  // `miter-clip` and `arcs` have no browser engine.
  keywords('strokeLinejoin', 'miter | round | bevel'),
  {
    key: 'strokeMiterlimit',
    grammar: '<number [1,\u221E]>',
    family: 'svg-paint',
  },
  // The other effects of SVG 2 have no browser engine.
  keywords('vectorEffect', 'none | non-scaling-stroke'),
  keywords(
    'dominantBaseline',
    'auto | alphabetic | ideographic | middle | central | mathematical | hanging',
  ),
  {
    key: 'paintOrder',
    grammar: 'normal | [ fill || stroke || markers ]',
    family: 'svg-paint',
    opaqueValues: orders(LAYERS),
  },
  // #582.
  ...['cx', 'cy', 'x', 'y'].map((key) =>
    geometry(key, '<length-percentage>', '<length-percentage>'),
  ),
  geometry('r', NON_NEGATIVE, NON_NEGATIVE),
  geometry('rx', `auto | ${NON_NEGATIVE}`, NON_NEGATIVE),
  geometry('ry', `auto | ${NON_NEGATIVE}`, NON_NEGATIVE),
  // The keywords that some engine lacks at every version are left out here and
  // in the next row: `text-top` and `text-bottom`, `top`, `center`, `bottom`.
  keywords(
    'alignmentBaseline',
    'baseline | alphabetic | central | hanging | ideographic | mathematical | middle',
  ),
  {
    key: 'baselineShift',
    grammar: 'sub | super | <length-percentage>',
    family: 'svg-paint',
    tokens: ['spacing'],
    scalar: ['<length-percentage>', 1, 1],
  },
  keywords('colorInterpolation', 'auto | sRGB | linearRGB'),
  keywords('colorInterpolationFilters', 'auto | sRGB | linearRGB'),
  paint('floodColor'),
  opacity('floodOpacity'),
  paint('lightingColor'),
  paint('stopColor'),
  opacity('stopOpacity'),
  keywords(
    'shapeRendering',
    'auto | optimizeSpeed | crispEdges | geometricPrecision',
  ),
  keywords('textAnchor', 'start | middle | end'),
  // A `svgMarker` resource names the marker element.
  {
    ...keywords('marker', 'none'),
    longhands: ['marker-start', 'marker-mid', 'marker-end'],
  },
  ...['Start', 'Mid', 'End'].map((place) => keywords(`marker${place}`, 'none')),
]);

// ---------------------------------------------------------------------------
// `object-position`: one or two of a side, `center` or a length-percentage.

const HORIZONTAL = new Set(['left', 'right']);
const VERTICAL = new Set(['top', 'bottom']);
const isSide = (word) => HORIZONTAL.has(word) || VERTICAL.has(word);

/**
 * A position value: `{ canonical }`, or `{ rule }`. `size(word)` returns the
 * canonical text of a length-percentage literal, or null.
 */
export function readPosition(value, size) {
  const words = String(value).trim().split(/\s+/);
  if (words.length > 2) return { rule: 'grammar-unsupported' };
  const parts = words.map((word) => {
    const lower = word.toLowerCase();
    return isSide(lower) || lower === 'center'
      ? { keyword: lower, text: lower }
      : { text: size(word) };
  });
  if (parts.some(({ text }) => text == null)) {
    return { rule: 'grammar-mismatch' };
  }
  if (parts.length === 2) {
    const [x, y] = parts.map(({ keyword }) => keyword);
    // Two keywords name one axis each, in either order. With a length the
    // order is horizontal then vertical.
    const swapped = VERTICAL.has(x) || HORIZONTAL.has(y);
    const both = x != null && y != null;
    const valid = !swapped
      ? true
      : both && !HORIZONTAL.has(x) && !VERTICAL.has(y);
    if (!valid) return { rule: 'grammar-mismatch' };
  }
  return { canonical: parts.map(({ text }) => text).join(' ') };
}

// ---------------------------------------------------------------------------
// Resources. `lower(value, size, refuse)` returns the CSS text; `size(value,
// path, grammar)` checks one literal or `spacing` token against a numeric
// grammar and returns its CSS text, or null when it refused it.

const MAX_POINTS = 256;
const MAX_DASHES = 64;
const SIGNED = '<length-percentage>';

const RADIUS_KEYWORDS = new Set(['closest-side', 'farthest-side']);
const FILL_RULES = new Set(['nonzero', 'evenodd']);
const SHAPE_BOXES = ['margin-box', 'border-box', 'padding-box', 'content-box'];
const GEOMETRY_BOXES = [...SHAPE_BOXES, 'fill-box', 'stroke-box', 'view-box'];

const isRecord = (value) =>
  value != null && typeof value === 'object' && !Array.isArray(value);

/** A list of `min` to `max` sizes, or null when any was refused. */
function sizes(list, path, { size, refuse }, grammar, min, max, reason) {
  if (!Array.isArray(list) || list.length < min || list.length > max) {
    refuse(path, reason);
    return null;
  }
  const texts = Array.from(list, (value, index) =>
    size(value, [...path, String(index)], grammar),
  );
  return texts.includes(null) ? null : texts;
}

const radius = (value, path, context) =>
  RADIUS_KEYWORDS.has(value) ? value : context.size(value, path, NON_NEGATIVE);

function center(at, path, context) {
  if (at === undefined) return '';
  const pair = sizes(at, path, context, SIGNED, 2, 2, 'position-pair');
  return pair == null ? '' : ` at ${pair.join(' ')}`;
}

// Each function name is also the key of the entry that asks for it.
const SHAPES = {
  inset: {
    fields: ['round'],
    lower({ inset, round }, path, context) {
      const edges = sizes(
        inset,
        [...path, 'inset'],
        context,
        SIGNED,
        1,
        4,
        'inset-count',
      );
      const radii =
        round === undefined
          ? []
          : sizes(
              round,
              [...path, 'round'],
              context,
              NON_NEGATIVE,
              1,
              4,
              'radius-count',
            );
      if (edges == null || radii == null) return '';
      return `${edges.join(' ')}${radii.length === 0 ? '' : ` round ${radii.join(' ')}`}`;
    },
  },
  circle: {
    fields: ['at'],
    lower({ circle, at }, path, context) {
      const r = radius(circle, [...path, 'circle'], context);
      return `${r}${center(at, [...path, 'at'], context)}`;
    },
  },
  ellipse: {
    fields: ['at'],
    lower({ ellipse, at }, path, context) {
      if (!Array.isArray(ellipse) || ellipse.length !== 2) {
        context.refuse([...path, 'ellipse'], 'radius-count');
        return '';
      }
      const radii = Array.from(ellipse, (value, index) =>
        radius(value, [...path, 'ellipse', String(index)], context),
      );
      return `${radii.join(' ')}${center(at, [...path, 'at'], context)}`;
    },
  },
  polygon: {
    fields: ['fillRule'],
    lower({ polygon, fillRule }, path, context) {
      const { refuse } = context;
      if (fillRule !== undefined && !FILL_RULES.has(fillRule)) {
        refuse([...path, 'fillRule'], 'fill-rule');
      }
      const at = [...path, 'polygon'];
      if (
        !Array.isArray(polygon) ||
        polygon.length < 3 ||
        polygon.length > MAX_POINTS
      ) {
        refuse(at, 'point-count');
        return '';
      }
      const points = Array.from(polygon, (point, index) =>
        sizes(
          point,
          [...at, String(index)],
          context,
          SIGNED,
          2,
          2,
          'coordinate-pair',
        )?.join(' '),
      );
      return [...(fillRule === undefined ? [] : [fillRule]), ...points].join(
        ', ',
      );
    },
  },
};

/** One shape, one box, or a shape with its box; or `none`. */
function shapeLowering(boxes) {
  return (value, size, refuse) => {
    if (value.length !== 1) {
      refuse([], 'shape-count');
      return null;
    }
    const [entry] = value;
    if (entry === 'none') return 'none';
    const path = ['0'];
    const names = isRecord(entry)
      ? Object.keys(SHAPES).filter((name) => Object.hasOwn(entry, name))
      : [];
    const hasBox = isRecord(entry) && Object.hasOwn(entry, 'box');
    const shape = names.length === 1 ? SHAPES[names[0]] : null;
    const allowed = ['box', ...(shape == null ? [] : [names[0]])];
    if (shape != null) allowed.push(...shape.fields);
    if (
      names.length > 1 ||
      (shape == null && !hasBox) ||
      Reflect.ownKeys(entry).some((key) => !allowed.includes(key))
    ) {
      refuse(path, 'shape-form');
      return null;
    }
    if (hasBox && !boxes.includes(entry.box)) {
      refuse([...path, 'box'], 'shape-box');
      return null;
    }
    const text =
      shape == null
        ? null
        : `${names[0]}(${shape.lower(entry, path, { size, refuse })})`;
    return [text, entry.box].filter((part) => part != null).join(' ');
  };
}

function lowerDashes(value, size, refuse) {
  if (value.length === 1 && value[0] === 'none') return 'none';
  const context = { size, refuse };
  return sizes(value, [], context, WIDTH, 1, MAX_DASHES, 'dash-count')?.join(
    ' ',
  );
}

const ELEMENT_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

/**
 * #582: `[{ id: 'arrow' }]`, the `<marker>` of the page that has this `id`. The
 * compiler reads no markup, so it cannot tell that the element is there.
 */
function lowerMarker(value, _size, refuse) {
  const [own] = value;
  if (
    value.length !== 1 ||
    !isRecord(own) ||
    Reflect.ownKeys(own).join() !== 'id' ||
    typeof own.id !== 'string' ||
    !ELEMENT_ID.test(own.id)
  ) {
    refuse([], 'marker-id');
    return null;
  }
  return cssUrl(`#${own.id}`);
}
const MARKERS = ['marker', 'markerStart', 'markerMid', 'markerEnd'];

// `approved`: the kind stays a source of the property where a definition also
// approves keywords of it.
const kind = (property, lower) => ({
  properties: [property],
  approved: [property],
  lower,
});

export const MEDIA_RESOURCE_KINDS = Object.freeze({
  clipShape: kind('clipPath', shapeLowering(GEOMETRY_BOXES)),
  floatShape: kind('shapeOutside', shapeLowering(SHAPE_BOXES)),
  dashArray: kind('strokeDasharray', lowerDashes),
  svgMarker: { properties: MARKERS, approved: MARKERS, lower: lowerMarker },
});

/** The CSS names of the rows and of the resource properties. */
export function mediaPropertyNames() {
  return [
    ...MEDIA_ROWS.map(({ key }) => key),
    ...Object.values(MEDIA_RESOURCE_KINDS).flatMap((k) => k.properties),
    'fill',
    'stroke',
  ].map((key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
}
