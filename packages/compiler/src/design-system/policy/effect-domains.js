/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - layered backgrounds, masks, gradients, filters and blending
 * (CE-05.2).
 *
 * One keyword or number is a row: `EFFECT_ROWS` are opt-in rows, as in
 * `layout-domains.js`, approved through `propertyDomains`. A list of layers or
 * of filter functions is structured: `EFFECT_RESOURCE_KINDS` are kinds of named
 * resources (`resourceKinds`), written by the definition only and selected by
 * name. A layer keeps its image, position, size, repeat, boxes and blend mode
 * together, so the lists of the longhands always have the same length.
 *
 * Nothing here takes CSS text. A keyword is one of a closed list, a number has
 * a range and a type, a color is a token and an image is a gradient: files are
 * assets, which CE-09.2 owns.
 *
 * It has no import, so the compat-data generator reads the same names.
 */

const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];
const BOXES = ['border-box', 'padding-box', 'content-box'];
const ATTACHMENTS = ['scroll', 'fixed', 'local'];
const TILINGS = ['repeat', 'no-repeat', 'space', 'round'];
const REPEATS = [...TILINGS, 'repeat-x', 'repeat-y'];

const COMPOSITES = ['add', 'subtract', 'intersect', 'exclude'];
const EXTENTS = [
  'closest-side',
  'closest-corner',
  'farthest-side',
  'farthest-corner',
];

const OFFSET = '<length-percentage>';
const SIZE = '<length-percentage [0,\u221E]>';
const STOP = '<length-percentage>';
const row = (key, grammar) => ({
  key,
  grammar,
  family: key.startsWith('background') ? 'backgrounds' : 'masking',
});

// One value applies to every layer of `backgroundImage`: CSS repeats it.
export const EFFECT_ROWS = Object.freeze([
  row('backgroundPositionX', `left | center | right | ${OFFSET}`),
  row('backgroundPositionY', `top | center | bottom | ${OFFSET}`),
  row('backgroundSize', `auto | cover | contain | ${SIZE}`),
  row('backgroundRepeat', REPEATS.join(' | ')),
  row('backgroundAttachment', ATTACHMENTS.join(' | ')),
  row('backgroundOrigin', BOXES.join(' | ')),
  row('backgroundBlendMode', BLEND_MODES.join(' | ')),
  row('mixBlendMode', [...BLEND_MODES, 'plus-lighter'].join(' | ')),
  // #582. A `mask` resource declares neither, so both stand beside it.
  row('maskMode', 'match-source | alpha | luminance'),
  row('maskType', 'luminance | alpha'),
]);

const AMOUNT = ['<number [0,\u221E]>', '<percentage [0,\u221E]>'];
const FRACTION = ['<number [0,1]>', '<percentage [0,100]>'];

/**
 * The filter functions of one argument and what it may be, for a `filter`
 * resource and for the two that a `filters` token takes (CE-03.1).
 */
export const FILTER_FUNCTIONS = Object.freeze({
  blur: ['<length [0,\u221E]>'],
  brightness: AMOUNT,
  contrast: AMOUNT,
  saturate: AMOUNT,
  grayscale: FRACTION,
  invert: FRACTION,
  opacity: FRACTION,
  sepia: FRACTION,
  'hue-rotate': ['<angle>'],
});

// ---------------------------------------------------------------------------
// Structures. A reader returns CSS text; it refuses through `tools.refuse`,
// and the caller drops what is returned after a refusal. `tools`:
//   refuse(path, reason)
//   numeric(value, types, path)   a canonical literal of one of the types
//   spacing(value, path, signed)  a `spacing` token of one length
//   color(value, path)            a `colors` token of one color
//   image(value, path)            one gradient layer, or the name of one
//   shadow(value, path)           a shadow layer without a spread

const MAX_ENTRIES = 16;
const isRecord = (value) =>
  value != null && typeof value === 'object' && !Array.isArray(value);
/** Every own key is one of `keys`, so a misspelled one is never ignored. */
const onlyKeys = (value, keys) =>
  isRecord(value) && Reflect.ownKeys(value).every((key) => keys.includes(key));
const isNone = (value) => value.length === 1 && value[0] === 'none';

function keyword(value, allowed, path, tools) {
  if (allowed.includes(value)) return value;
  tools.refuse(path, 'keyword');
  return null;
}
const oneOf = (allowed) => (value, path, tools) =>
  keyword(value, allowed, path, tools);

/** A length or percentage: a literal of `type` or a `spacing` token. */
const measure = (value, type, path, tools) =>
  isRecord(value)
    ? tools.spacing(value, path, type !== SIZE)
    : tools.numeric(value, [type], path);

// `x: 'left'`, `x: '10%'` (from the left) or `x: { right: '8px' }`.
function coordinate(value, near, far, path, tools) {
  if (value === near || value === far || value === 'center') {
    return { text: value };
  }
  if (onlyKeys(value, [near, far]) && Object.keys(value).length === 1) {
    const [side] = Object.keys(value);
    const text = measure(value[side], OFFSET, [...path, side], tools);
    return { side, text };
  }
  return { offset: true, text: measure(value, OFFSET, path, tools) };
}

/** `{ x, y }`, each `center` when it is left out. */
export function readPosition(value, path, tools) {
  if (!onlyKeys(value, ['x', 'y'])) {
    tools.refuse(path, 'position');
    return null;
  }
  const { x = 'center', y = 'center' } = value;
  const axes = [
    ['left', coordinate(x, 'left', 'right', [...path, 'x'], tools)],
    ['top', coordinate(y, 'top', 'bottom', [...path, 'y'], tools)],
  ];
  // CSS takes an edge with its offset on both axes, or on none.
  if (axes.every(([, { side }]) => side == null)) {
    return axes.map(([, { text }]) => text).join(' ');
  }
  return axes
    .map(([near, { side, offset, text }]) => {
      if (side != null || offset) return `${side ?? near} ${text}`;
      return text === 'center' ? `${near} 50%` : `${text} 0`;
    })
    .join(' ');
}

function readSize(value, path, tools) {
  if (!isRecord(value)) {
    return keyword(value, ['auto', 'cover', 'contain'], path, tools);
  }
  if (!onlyKeys(value, ['width', 'height'])) {
    tools.refuse(path, 'size');
    return null;
  }
  return ['width', 'height']
    .map((key) =>
      (value[key] ?? 'auto') === 'auto'
        ? 'auto'
        : measure(value[key], SIZE, [...path, key], tools),
    )
    .join(' ');
}

function readRepeat(value, path, tools) {
  if (!isRecord(value)) return keyword(value, REPEATS, path, tools);
  if (!onlyKeys(value, ['x', 'y'])) {
    tools.refuse(path, 'keyword');
    return null;
  }
  return ['x', 'y']
    .map((key) =>
      keyword(value[key] ?? 'repeat', TILINGS, [...path, key], tools),
    )
    .join(' ');
}

const readImage = (value, path, tools) =>
  value === 'none' ? 'none' : tools.image(value, path);

// The fields of a gradient that only a definition writes, by type.
const GRADIENT_TYPES = {
  linear: ['direction'],
  radial: ['shape', 'extent', 'center'],
  conic: ['from', 'center'],
};
export const GRADIENT_FIELDS = Object.freeze([
  'type',
  'repeating',
  ...new Set(Object.values(GRADIENT_TYPES).flat()),
]);

function gradientStop(stop, conic, path, tools) {
  if (!onlyKeys(stop, ['color', 'at'])) return tools.color(stop, path);
  const types = conic ? ['<angle>', '<percentage>'] : [STOP];
  const color = tools.color(stop.color, [...path, 'color']);
  const at = Array.isArray(stop.at) ? stop.at : [stop.at];
  if (at.length < 1 || at.length > 2) {
    tools.refuse([...path, 'at'], 'stop-position');
    return null;
  }
  const texts = Array.from(at, (value, index) =>
    tools.numeric(
      value,
      types,
      Array.isArray(stop.at) ? [...path, 'at', String(index)] : [...path, 'at'],
    ),
  );
  return [color, ...texts].join(' ');
}

/** One gradient of a definition. `directions` are the `to` keywords. */
export function composeGradient(layer, path, directions, tools) {
  const { type = 'linear', repeating = false, colors } = layer;
  if (!Object.hasOwn(GRADIENT_TYPES, type)) {
    tools.refuse([...path, 'type'], 'gradient-type');
    return '';
  }
  if (typeof repeating !== 'boolean') {
    tools.refuse([...path, 'repeating'], 'expected-boolean');
  }
  const stray = GRADIENT_FIELDS.slice(2).find(
    (key) => layer[key] !== undefined && !GRADIENT_TYPES[type].includes(key),
  );
  if (stray != null) tools.refuse([...path, stray], 'gradient-field');
  const { direction, shape, extent, from, center } = layer;
  const words = [];
  if (direction !== undefined) {
    if (directions.includes(direction)) words.push(direction);
    else if (/^[-+.\d]/.test(direction)) {
      words.push(tools.numeric(direction, ['<angle>'], [...path, 'direction']));
    } else tools.refuse([...path, 'direction'], 'gradient-direction');
  }
  if (shape !== undefined) {
    words.push(
      keyword(shape, ['circle', 'ellipse'], [...path, 'shape'], tools),
    );
  }
  if (extent !== undefined) {
    words.push(keyword(extent, EXTENTS, [...path, 'extent'], tools));
  }
  if (from !== undefined) {
    words.push(`from ${tools.numeric(from, ['<angle>'], [...path, 'from'])}`);
  }
  if (center !== undefined) {
    words.push(`at ${readPosition(center, [...path, 'center'], tools)}`);
  }
  const stops = Array.from(colors, (stop, index) =>
    gradientStop(
      stop,
      type === 'conic',
      [...path, 'colors', String(index)],
      tools,
    ),
  );
  const head = words.length === 0 ? [] : [words.join(' ')];
  return `${repeating ? 'repeating-' : ''}${type}-gradient(${[...head, ...stops].join(',')})`;
}

// Field of a layer -> [property it sets, CSS value where a layer omits it,
// reader]. A field that no layer of a list states is reset with `initial`.
const LAYER_FIELDS = {
  background: {
    image: ['backgroundImage', 'none', readImage],
    position: ['backgroundPosition', '0% 0%', readPosition],
    size: ['backgroundSize', 'auto', readSize],
    repeat: ['backgroundRepeat', 'repeat', readRepeat],
    attachment: ['backgroundAttachment', 'scroll', oneOf(ATTACHMENTS)],
    origin: ['backgroundOrigin', 'padding-box', oneOf(BOXES)],
    clip: ['backgroundClip', 'border-box', oneOf([...BOXES, 'text'])],
    blend: ['backgroundBlendMode', 'normal', oneOf(BLEND_MODES)],
  },
  mask: {
    image: ['maskImage', 'none', readImage],
    position: ['maskPosition', '0% 0%', readPosition],
    size: ['maskSize', 'auto', readSize],
    repeat: ['maskRepeat', 'repeat', readRepeat],
    origin: ['maskOrigin', 'border-box', oneOf(BOXES)],
    clip: ['maskClip', 'border-box', oneOf([...BOXES, 'no-clip'])],
    composite: ['maskComposite', 'add', oneOf(COMPOSITES)],
  },
};

/**
 * The declarations of a list of layers: `{ declarations, resets }`. Every value
 * of a kind declares the same properties, so a list under a condition undoes
 * whatever another one set.
 */
function composeLayers(kind, value, tools) {
  const none = isNone(value);
  const layers = none ? [{}] : Array.from(value);
  if (layers.length === 0 || layers.length > MAX_ENTRIES) {
    tools.refuse([], 'layer-count');
    return null;
  }
  const fields = Object.entries(LAYER_FIELDS[kind]);
  const painted = kind === 'background';
  const keys = [...fields.map(([name]) => name), ...(painted ? ['color'] : [])];
  const known = layers.map((layer, index) => {
    if (onlyKeys(layer, keys)) return layer;
    tools.refuse([String(index)], 'layer-shape');
    return {};
  });
  const declarations = new Map();
  const resets = [];
  const declare = (property, text) => {
    if (text === undefined) resets.push(property);
    declarations.set(property, text ?? 'initial');
  };
  for (const [name, [property, initial, read]] of fields) {
    const stated = known.some((layer) => layer[name] !== undefined);
    const texts = known.map((layer, index) =>
      layer[name] === undefined
        ? initial
        : read(layer[name], [String(index), name], tools),
    );
    declare(property, stated ? texts.join(',') : undefined);
  }
  let color;
  for (const [index, layer] of known.entries()) {
    const at = [String(index)];
    if (layer.color === undefined) {
      if (layer.image === undefined && !none) tools.refuse(at, 'layer-image');
    } else if (index < known.length - 1) {
      // CSS paints one color, under every layer.
      tools.refuse([...at, 'color'], 'color-of-last-layer');
    } else color = tools.color(layer.color, [...at, 'color']);
  }
  if (painted) declare('backgroundColor', color);
  return { declarations: [...declarations], resets };
}

const FILTER_FIELDS = new Map([
  ...Object.entries(FILTER_FUNCTIONS).map(([name, types]) => [
    name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
    { name, types, spacing: name === 'blur' },
  ]),
  [
    'dropShadow',
    {
      name: 'drop-shadow',
      read: (value, path, tools) => tools.shadow(value, path),
    },
  ],
]);

function readArgument({ types, spacing, read }, value, path, tools) {
  if (read != null) return read(value, path, tools);
  return spacing && isRecord(value)
    ? tools.spacing(value, path, !types[0].includes('[0,'))
    : tools.numeric(value, types, path);
}

/**
 * The CSS text of a list of functions, one in each entry, or `none`. `fields`
 * maps the key of an entry to `{ name, types, spacing, max, read }`: what the
 * argument may be, whether a `spacing` token is one, and how many a list holds.
 */
export function composeFunctions(fields, kind, value, tools) {
  if (isNone(value)) return 'none';
  if (value.length === 0 || value.length > MAX_ENTRIES) {
    tools.refuse([], `${kind}-count`);
    return null;
  }
  return Array.from(value, (entry, index) => {
    const [key, ...others] = isRecord(entry) ? Reflect.ownKeys(entry) : [];
    const fn = fields.get(key);
    if (others.length > 0 || fn == null) {
      tools.refuse([String(index)], `${kind}-function`);
      return null;
    }
    const at = [String(index), key];
    const own = entry[key];
    if (fn.max == null || !Array.isArray(own))
      return `${fn.name}(${readArgument(fn, own, at, tools)})`;
    if (own.length === 0 || own.length > fn.max) {
      tools.refuse(at, `${kind}-arguments`);
      return null;
    }
    const texts = Array.from(own, (argument, place) =>
      readArgument(fn, argument, [...at, String(place)], tools),
    );
    return `${fn.name}(${texts.join(',')})`;
  }).join(' ');
}

// `compose` returns the CSS text of the one property that a reference is
// written on, or the declarations of a shorthand for a `group` kind.
export const EFFECT_RESOURCE_KINDS = Object.freeze({
  background: {
    properties: ['background'],
    group: true,
    compose: (value, tools) => composeLayers('background', value, tools),
  },
  mask: {
    properties: ['mask'],
    group: true,
    compose: (value, tools) => composeLayers('mask', value, tools),
  },
  // A resource is checked on its first property, and `propertyDomains` can
  // override `filter`: that domain governs `filter` only.
  filter: {
    properties: ['backdropFilter', 'filter'],
    compose: (value, tools) =>
      composeFunctions(FILTER_FIELDS, 'filter', value, tools),
  },
});

/** The CSS names of the rows and of what the resource kinds declare. */
export function effectPropertyNames() {
  return [
    ...EFFECT_ROWS.map(({ key }) => key),
    // The shorthand of a group is where a reference is written, never emitted.
    ...Object.values(EFFECT_RESOURCE_KINDS).flatMap((kind) =>
      kind.group ? [] : kind.properties,
    ),
    ...Object.values(LAYER_FIELDS).flatMap((fields) =>
      Object.values(fields).map(([property]) => property),
    ),
  ].map((key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
}
