/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const PHYSICAL_SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const borderParts = ['Width', 'Style', 'Color'];

export function tupleComponentIndex(index, length) {
  if (index < length) return index;
  return index === 3 && length > 1 ? 1 : 0;
}

export function compositeMembers(form) {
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

const record = (fields, { resets = [], required = [], preset } = {}) => ({
  kind: 'record',
  fields: Array.isArray(fields)
    ? Object.fromEntries(fields.map((key) => [key, [key]]))
    : fields,
  resets,
  required,
  ...(preset == null ? {} : { preset }),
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

const axes = (name, inline, block, sides) => [
  [`${name}Inline`, inline],
  [`${name}Block`, block],
  [name, [`${name}Inline`, ...inline, `${name}Block`, ...block, ...sides]],
];

// Compatibility projection for the existing application-order mode. Some
// historical slots correspond to horizontal assumptions or spelling aliases.
// Keep their order and identity for native inputs.
const historicalSlots = new Map([
  ...axes(
    'margin',
    ['marginInlineStart', 'marginLeft', 'marginInlineEnd', 'marginRight'],
    ['marginTop', 'marginBottom', 'marginBlockStart', 'marginBlockEnd'],
    [],
  ),
  ...axes(
    'padding',
    ['paddingStart', 'paddingLeft', 'paddingEnd', 'paddingRight'],
    ['paddingTop', 'paddingBottom', 'paddingBlockStart', 'paddingBlockEnd'],
    ['paddingInlineStart', 'paddingInlineEnd'],
  ),
  ...axes(
    'inset',
    ['insetInlineStart', 'insetInlineEnd', 'left', 'right'],
    ['top', 'bottom', 'insetBlockStart', 'insetBlockEnd'],
    ['left', 'right'],
  ),
  ...borderParts.flatMap((part) => [
    [
      `borderInline${part}`,
      ['InlineStart', 'Left', 'InlineEnd', 'Right'].map(
        (side) => `border${side}${part}`,
      ),
    ],
    [
      `borderBlock${part}`,
      ['Top', 'Bottom'].map((side) => `border${side}${part}`),
    ],
    [
      `border${part}`,
      [
        `borderInline${part}`,
        ...['InlineStart', 'Left', 'InlineEnd', 'Right'].map(
          (side) => `border${side}${part}`,
        ),
        `borderBlock${part}`,
        `borderTop${part}`,
        `borderBottom${part}`,
      ],
    ],
  ]),
  [
    'borderRadius',
    [
      'StartStart',
      'StartEnd',
      'EndStart',
      'EndEnd',
      'TopLeft',
      'TopRight',
      'BottomLeft',
      'BottomRight',
    ].map((corner) => `border${corner}Radius`),
  ],
]);

export function nativeApplicationSlots(key, form) {
  if (key === 'gap' || key === 'flex') return form.slots;
  return historicalSlots.get(key) ?? null;
}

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
