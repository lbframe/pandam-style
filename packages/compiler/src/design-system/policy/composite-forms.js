/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { LAYOUT_RESOURCE_KINDS } from './layout-domains.js';
import { GRID_RESOURCE_KINDS } from './grid-domains.js';
import { MEDIA_RESOURCE_KINDS } from './media-domains.js';
import { MOTION_RESOURCE_KINDS } from './motion-domains.js';
import { GLOBAL_RESOURCE_KINDS } from './global-domains.js';
import { TYPOGRAPHY_RESOURCE_KINDS } from './typography-domains.js';
import {
  EFFECT_RESOURCE_KINDS,
  GRADIENT_FIELDS,
  composeGradient,
} from './effect-domains.js';

const PHYSICAL_SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const borderParts = ['Width', 'Style', 'Color'];

export const RESOURCE_MARKER = '$resource';
export const DECLARATION_SET_KEY = '$use';

const gradientDirections = [
  'to top',
  'to right',
  'to bottom',
  'to left',
  'to top left',
  'to top right',
  'to bottom left',
  'to bottom right',
];
const resourceColor = "type ResourceColor = CategoryTokenReference<'colors'>;";

// Registration is shared by the graph, property lowering and public types. What
// a new kind must give: docs/architecture/generated-projections.md.
export const resourceKinds = Object.freeze({
  shadow: {
    properties: ['boxShadow'],
    // CE-05.2: a shadow that states none of these fields also has this name.
    named: { textShadow: ['spread', 'inset'] },
    layers: {
      fields: ['x', 'y', 'blur', 'spread', 'color', 'inset'],
      tokenCategories: ['spacing', 'colors'],
      lower: lowerShadowLayer,
      types: [
        resourceColor,
        'type ShadowLength<Property extends "marginLeft" | "paddingLeft"> = 0 | "0" | (ScalarValue<Property> & CategoryTokenReference<"spacing">);',
        'type ShadowLayer = Readonly<{x:ShadowLength<"marginLeft">;y:ShadowLength<"marginLeft">;blur?:ShadowLength<"paddingLeft">;spread?:ShadowLength<"marginLeft">;color:ResourceColor;inset?:boolean}>;',
      ],
      type: 'ShadowLayer',
    },
  },
  gradient: {
    properties: ['backgroundImage'],
    // Taken only where the design system approves the row (CE-05.1).
    approved: ['borderImageSource'],
    layers: {
      fields: ['direction', 'colors'],
      // CE-05.2: what only a definition writes, since it holds numbers.
      definitionFields: GRADIENT_FIELDS,
      tokenCategories: ['colors'],
      lower: lowerGradientLayer,
      types: [
        resourceColor,
        `type GradientLayer = Readonly<{direction?:${gradientDirections.map((direction) => JSON.stringify(direction)).join('|')};colors:readonly [ResourceColor,ResourceColor,...ResourceColor[]]}>;`,
      ],
      type: 'GradientLayer',
    },
  },
  border: { properties: ['border'] },
  font: { properties: ['font'] },
  animation: { properties: ['animation'] },
  declarations: { properties: [DECLARATION_SET_KEY] },
  keyframes: {
    properties: ['animationName'],
    frames: true,
    undo: 'none',
  },
  ...EFFECT_RESOURCE_KINDS,
  ...MOTION_RESOURCE_KINDS,
  anchor: { properties: [], external: true },
  // CE-04.2: tracks and areas (policy/grid-domains.js).
  ...GRID_RESOURCE_KINDS,
  // CE-05.4: shapes and dash lists (policy/media-domains.js).
  ...MEDIA_RESOURCE_KINDS,
  // CE-09.1: global rules, fonts and counters (policy/global-domains.js).
  ...GLOBAL_RESOURCE_KINDS,
  // CE-06.2: font settings, counters, quotes and generated content
  // (policy/typography-domains.js).
  ...TYPOGRAPHY_RESOURCE_KINDS,
  // #582: the colors of a scrollbar (policy/layout-domains.js).
  ...LAYOUT_RESOURCE_KINDS,
});

/** A kind that no style can select: only the definition knows its resources. */
export const isSystemKind = (kind) =>
  resourceKinds[kind].properties.length === 0;

export function isResourceReference(value) {
  return Array.isArray(value) && value[0] === RESOURCE_MARKER;
}

/**
 * The properties that a resource supplies, `body` being its value, in a system
 * with these `propertyDomains`.
 */
export function resourceProperties(kind, body, propertyDomains) {
  const { properties, named = {}, approved = [] } = resourceKinds[kind];
  const others = [
    ...approved.filter(
      (key) =>
        propertyDomains != null &&
        !properties.includes(key) &&
        Object.hasOwn(propertyDomains, key),
    ),
    ...Object.keys(named).filter(
      (key) =>
        Array.isArray(body) &&
        body.every((layer) =>
          named[key].every((name) => layer?.[name] == null),
        ),
    ),
  ];
  return others.length === 0 ? properties : [...properties, ...others];
}

/**
 * Those that a page can select it on. An entry of `propertyDomains` is the whole
 * domain of its row, so it shuts out a kind that does not share the row
 * (`approved`). A name with a literal that undoes it (`undo`) stays.
 */
export function selectableProperties(kind, body, propertyDomains) {
  const own = resourceKinds[kind];
  const all = resourceProperties(kind, body, propertyDomains);
  if ((own.layers ?? own.lower ?? own.compose) == null && own.undo != null)
    return all;
  const isShut = (key) =>
    propertyDomains != null &&
    Object.hasOwn(propertyDomains, key) &&
    own.approved?.includes(key) !== true;
  return all.some(isShut) ? all.filter((key) => !isShut(key)) : all;
}

export function structuredResourceProperty(property, propertyDomains) {
  return Object.keys(resourceKinds).find(
    (kind) =>
      (resourceKinds[kind].layers ?? resourceKinds[kind].lower) != null &&
      resourceProperties(kind, null, propertyDomains).includes(property),
  );
}

/**
 * How a definition gives a value to a property that a kind of resource
 * supplies, or null. A diagnostic of a refused value ends with it.
 */
export function resourceHint(property) {
  const kinds = Object.keys(resourceKinds)
    .filter((name) => resourceKinds[name].properties.includes(property))
    .map((name) => `"${name}"`);
  return kinds.length === 0
    ? null
    : `${property} takes a resource of the kind ${kinds.join(' or ')}: declare it in \`resources\` and select it with ["${RESOURCE_MARKER}", "<name>"].`;
}

/** Whether only a `frames` resource gives the property a name (CE-08.1). */
export function takesFrames(property) {
  return resourceKinds.keyframes.properties.includes(property);
}

/**
 * The literal that undoes a resource, by property, for the kinds of a graph
 * that have one (CE-08.2): a definition with such a resource admits it.
 */
export function undoLiterals(nodes) {
  const literals = {};
  for (const { kind } of Object.values(nodes)) {
    const { undo, properties } = resourceKinds[kind];
    if (undo != null) literals[properties[0]] = undo;
  }
  return literals;
}

/** Whether a record has the field, offered or not (CE-08.2). */
export function recordField(shorthand, key) {
  return (
    recordForms.has(shorthand) &&
    Object.hasOwn(recordForms.get(shorthand).fields, key)
  );
}

// A layer can emit only fixed punctuation and ordinary checked declarations.
// Zero is the only direct length of a page. Other lengths and colors are token
// choices. `tools` are the ones of `effect-domains.js`; `tools.named` tells
// that the definition wrote the layers.
export function lowerResourceLayer(kind, layer, path, tools, property) {
  const { fields, definitionFields = [], lower } = resourceKinds[kind].layers;
  const known = tools.named ? [...fields, ...definitionFields] : fields;
  if (
    layer == null ||
    typeof layer !== 'object' ||
    Array.isArray(layer) ||
    Reflect.ownKeys(layer).some((key) => !known.includes(key))
  ) {
    tools.refuse(path, 'layer-shape');
    return '';
  }
  return lower(layer, path, tools, property);
}

export function lowerResourceLayers(kind, layers, property, tools) {
  // What undoes the property under a condition.
  if (tools.named && layers.length === 1 && layers[0] === 'none') return 'none';
  if (layers.length === 0 || layers.length > 16) {
    tools.refuse([], 'layer-count');
    return null;
  }
  return Array.from(layers, (layer, index) =>
    lowerResourceLayer(kind, layer, [String(index)], tools, property),
  ).join(',');
}

// Only `box-shadow` has a spread, so only there is its zero written.
export function lowerShadowLayer(
  { x, y, blur = 0, spread = 0, color, inset },
  path,
  tools,
  property,
) {
  if (inset !== undefined && typeof inset !== 'boolean') {
    tools.refuse([...path, 'inset'], 'expected-boolean');
  }
  const length = (field, value) =>
    value === 0 || value === '0'
      ? '0'
      : tools.spacing(value, [...path, field], field !== 'blur');
  return [
    ...(inset === true ? ['inset'] : []),
    length('x', x),
    length('y', y),
    length('blur', blur),
    ...(property === 'boxShadow' ? [length('spread', spread)] : []),
    tools.color(color, [...path, 'color']),
  ].join(' ');
}

function lowerGradientLayer(layer, path, tools) {
  const { direction, colors } = layer;
  if (
    !tools.named &&
    direction !== undefined &&
    !gradientDirections.includes(direction)
  ) {
    tools.refuse([...path, 'direction'], 'gradient-direction');
  }
  if (!Array.isArray(colors) || colors.length < 2 || colors.length > 16) {
    tools.refuse([...path, 'colors'], 'gradient-colors');
    return '';
  }
  if (tools.named) {
    return composeGradient(layer, path, gradientDirections, tools);
  }
  const stops = Array.from(colors, (color, stop) =>
    tools.color(color, [...path, 'colors', String(stop)]),
  );
  return `linear-gradient(${[...(direction === undefined ? [] : [direction]), ...stops].join(',')})`;
}

export function tupleComponentIndex(index, length) {
  if (index < length) return index;
  return index === 3 && length > 1 ? 1 : 0;
}

export function compositeMembers(form) {
  if (form.kind === 'bundle') {
    return [...new Set(Object.values(form.sets).flatMap(Object.keys))];
  }
  return form.kind === 'tuple'
    ? form.slots
    : [...Object.values(form.fields).flat(), ...form.resets];
}

export const BORDER_SIDES = Object.freeze({
  border: PHYSICAL_SIDES,
  borderTop: ['Top'],
  borderRight: ['Right'],
  borderBottom: ['Bottom'],
  borderLeft: ['Left'],
  borderBlock: ['BlockStart', 'BlockEnd'],
  borderInline: ['InlineStart', 'InlineEnd'],
  borderBlockStart: ['BlockStart'],
  borderBlockEnd: ['BlockEnd'],
  borderInlineStart: ['InlineStart'],
  borderInlineEnd: ['InlineEnd'],
});

const borderImage = ['Source', 'Slice', 'Width', 'Outset', 'Repeat'].map(
  (part) => `borderImage${part}`,
);

// `when` names the row whose approval makes the record vocabulary (CE-05.1).
const record = (fields, { resets = [], required = [], preset, when } = {}) => ({
  kind: 'record',
  fields: Array.isArray(fields)
    ? Object.fromEntries(fields.map((key) => [key, [key]]))
    : fields,
  resets,
  required,
  ...(preset == null ? {} : { preset }),
  ...(when == null ? {} : { when }),
});

// Every component name resolves to one or more canonical longhand keys.
// Reset-only keys never supply an authoring domain.
export function compositeForm(key, longhands) {
  if (Object.hasOwn(BORDER_SIDES, key)) {
    return record(
      Object.fromEntries(
        borderParts.map((part) => [
          `border${part}`,
          BORDER_SIDES[key].map((side) => `border${side}${part}`),
        ]),
      ),
      { resets: key === 'border' ? borderImage : [] },
    );
  }
  if (key === 'flex') {
    return {
      kind: 'tuple',
      slots: ['flexGrow', 'flexShrink', 'flexBasis'],
      min: 3,
      preset: { none: [0, 0, 'auto'] },
    };
  }
  if (recordForms.has(key)) return recordForms.get(key);
  if (!sideTuples.has(key)) return null;
  return {
    kind: 'tuple',
    slots: longhands.map((name) =>
      name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
    ),
    min: 1,
  };
}

const sideTuples = new Set([
  'margin',
  'marginBlock',
  'marginInline',
  'padding',
  'paddingBlock',
  'paddingInline',
  'inset',
  'insetBlock',
  'insetInline',
  'gap',
  'borderRadius',
  ...borderParts.flatMap((part) => [
    `border${part}`,
    `borderBlock${part}`,
    `borderInline${part}`,
  ]),
]);

const recordForms = new Map([
  [
    'outline',
    record(['outlineWidth', 'outlineStyle', 'outlineColor'], {
      required: ['outlineStyle'],
      when: 'outlineStyle',
    }),
  ],
  [
    'borderImage',
    record(borderImage, {
      required: ['borderImageSource'],
      when: 'borderImageSource',
    }),
  ],
  [
    'background',
    record(['backgroundColor', 'backgroundClip'], {
      resets: [
        'backgroundImage',
        'backgroundPositionX',
        'backgroundPositionY',
        'backgroundSize',
        'backgroundRepeat',
        'backgroundAttachment',
        'backgroundOrigin',
      ],
    }),
  ],
  [
    'font',
    record(
      ['fontSize', 'fontFamily', 'fontWeight', 'fontStyle', 'lineHeight'],
      {
        required: ['fontSize', 'fontFamily'],
        resets: [
          'fontStretch',
          'fontKerning',
          'fontFeatureSettings',
          'fontVariationSettings',
          'fontOpticalSizing',
          'fontLanguageOverride',
          'fontSizeAdjust',
          'fontVariantAlternates',
          'fontVariantCaps',
          'fontVariantEastAsian',
          'fontVariantEmoji',
          'fontVariantLigatures',
          'fontVariantNumeric',
          'fontVariantPosition',
        ],
      },
    ),
  ],
  [
    'animation',
    record(
      [
        'animationDuration',
        'animationDelay',
        'animationTimingFunction',
        'animationIterationCount',
        'animationName',
        'animationDirection',
        'animationFillMode',
        'animationPlayState',
      ],
      {
        preset: { none: {} },
        resets: [
          'animationTimeline',
          'animationRangeStart',
          'animationRangeEnd',
        ],
      },
    ),
  ],
  [
    'transition',
    record(
      [
        'transitionProperty',
        'transitionDuration',
        'transitionDelay',
        'transitionTimingFunction',
        'transitionBehavior',
      ],
      { preset: { none: { transitionProperty: 'none' } } },
    ),
  ],
  // #582: a record beside the literals of its own row.
  [
    'fontVariant',
    record(
      [
        'fontVariantLigatures',
        'fontVariantCaps',
        'fontVariantAlternates',
        'fontVariantNumeric',
        'fontVariantEastAsian',
        'fontVariantPosition',
      ],
      { resets: ['fontVariantEmoji'], when: 'fontVariant' },
    ),
  ],
  [
    'WebkitTextStroke',
    record(['WebkitTextStrokeWidth', 'WebkitTextStrokeColor'], {
      required: ['WebkitTextStrokeWidth'],
      when: 'WebkitTextStroke',
    }),
  ],
]);

// Historical spellings of the covered families. They are diagnostic hints,
// and do not become authoring keys in the effective table.
export const COMPOSITE_ALIASES = new Map([
  ['gridGap', 'gap'],
  ['gridRowGap', 'rowGap'],
  ['gridColumnGap', 'columnGap'],
  ['start', 'insetInlineStart'],
  ['end', 'insetInlineEnd'],
  ...['margin', 'padding'].flatMap((key) => [
    [`${key}Horizontal`, `${key}Inline`],
    [`${key}Vertical`, `${key}Block`],
    [`${key}Start`, `${key}InlineStart`],
    [`${key}End`, `${key}InlineEnd`],
  ]),
  ...['', ...borderParts].flatMap((part) => [
    [`borderHorizontal${part}`, `borderInline${part}`],
    [`borderVertical${part}`, `borderBlock${part}`],
    [`borderStart${part}`, `borderInlineStart${part}`],
    [`borderEnd${part}`, `borderInlineEnd${part}`],
  ]),
  ['borderTopStartRadius', 'borderStartStartRadius'],
  ['borderTopEndRadius', 'borderStartEndRadius'],
  ['borderBottomStartRadius', 'borderEndStartRadius'],
  ['borderBottomEndRadius', 'borderEndEndRadius'],
]);

/** Compatibility evidence needed for the emitted properties in this slice. */
export function compositePropertyNames() {
  const keys = new Set([
    ...Object.keys(BORDER_SIDES),
    ...recordForms.keys(),
    ...sideTuples,
    'flex',
  ]);
  const properties = new Set(keys);
  for (const key of keys) {
    const form = compositeForm(key, []);
    for (const constituent of compositeMembers(form))
      properties.add(constituent);
  }
  return [...properties].map((key) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
