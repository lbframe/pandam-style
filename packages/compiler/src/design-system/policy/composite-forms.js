/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { GRID_RESOURCE_KINDS } from './grid-domains.js';
import { MEDIA_RESOURCE_KINDS } from './media-domains.js';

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

// Registration is shared by the graph, property lowering and public types.
export const resourceKinds = Object.freeze({
  shadow: {
    properties: ['boxShadow'],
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
    fieldsOf: 'animation',
    frames: true,
  },
  asset: { properties: [], external: true },
  anchor: { properties: [], external: true },
  // CE-04.2: tracks and areas (policy/grid-domains.js).
  ...GRID_RESOURCE_KINDS,
  // CE-05.4: shapes and dash lists (policy/media-domains.js).
  ...MEDIA_RESOURCE_KINDS,
});

export function isResourceReference(value) {
  return Array.isArray(value) && value[0] === RESOURCE_MARKER;
}

/** The properties a kind supplies in a system with these `propertyDomains`. */
export function resourceProperties(kind, propertyDomains) {
  const { properties, approved } = resourceKinds[kind];
  if (approved == null || propertyDomains == null) return properties;
  const own = approved.filter(
    (key) => !properties.includes(key) && Object.hasOwn(propertyDomains, key),
  );
  return own.length === 0 ? properties : [...properties, ...own];
}

export function structuredResourceProperty(property, propertyDomains) {
  return Object.keys(resourceKinds).find(
    (kind) =>
      (resourceKinds[kind].layers ?? resourceKinds[kind].lower) != null &&
      resourceProperties(kind, propertyDomains).includes(property),
  );
}

export function resourceFieldsOf(shorthand) {
  return Object.values(resourceKinds).find(
    (kind) => kind.fieldsOf === shorthand,
  )?.properties;
}

// A layer can emit only fixed punctuation and ordinary checked declarations.
// Zero is the only direct length. Other lengths and colors are token choices.
export function lowerResourceLayers(kind, layers, component, refuse) {
  if (layers.length === 0 || layers.length > 16) {
    refuse([], 'layer-count');
    return null;
  }
  const { fields, lower } = resourceKinds[kind].layers;
  return Array.from(layers, (layer, index) => {
    const path = [String(index)];
    if (
      layer == null ||
      typeof layer !== 'object' ||
      Array.isArray(layer) ||
      Reflect.ownKeys(layer).some((key) => !fields.includes(key))
    ) {
      refuse(path, 'layer-shape');
      return '';
    }
    return lower(layer, path, component, refuse);
  }).join(',');
}

function lowerShadowLayer(
  { x, y, blur = 0, spread = 0, color, inset },
  path,
  component,
  refuse,
) {
  if (inset !== undefined && typeof inset !== 'boolean') {
    refuse([...path, 'inset'], 'expected-boolean');
  }
  const length = (field, value) =>
    value === 0 || value === '0'
      ? '0'
      : component(
          field === 'blur' ? 'paddingLeft' : 'marginLeft',
          value,
          [...path, field],
          'length',
        );
  return [
    ...(inset === true ? ['inset'] : []),
    length('x', x),
    length('y', y),
    length('blur', blur),
    length('spread', spread),
    component('color', color, [...path, 'color'], 'color'),
  ].join(' ');
}

function lowerGradientLayer({ direction, colors }, path, component, refuse) {
  if (direction !== undefined && !gradientDirections.includes(direction)) {
    refuse([...path, 'direction'], 'gradient-direction');
  }
  if (!Array.isArray(colors) || colors.length < 2 || colors.length > 16) {
    refuse([...path, 'colors'], 'gradient-colors');
    return '';
  }
  const stops = Array.from(colors, (color, stop) =>
    component('color', color, [...path, 'colors', String(stop)], 'color'),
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
      ],
      {
        preset: { none: {} },
        resets: [
          'animationName',
          'animationDirection',
          'animationFillMode',
          'animationPlayState',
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
      ],
      {
        preset: { none: { transitionProperty: 'none' } },
        resets: ['transitionBehavior'],
      },
    ),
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
