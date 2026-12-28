/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const EXTRA_SIZE_PROPERTIES = Object.freeze([
  'minHeight',
  'maxHeight',
  'blockSize',
  'inlineSize',
  'minBlockSize',
  'minInlineSize',
  'maxBlockSize',
  'maxInlineSize',
]);

const categoryBindings = {
  sizes: [
    'width',
    'height',
    'minWidth',
    'maxWidth',
    'flexBasis',
    ...EXTRA_SIZE_PROPERTIES,
  ],
  opacities: ['opacity'],
  zIndices: ['zIndex'],
  borderWidths: [
    'borderWidth',
    'outlineWidth',
    ...[
      'Top',
      'Right',
      'Bottom',
      'Left',
      'BlockStart',
      'BlockEnd',
      'InlineStart',
      'InlineEnd',
    ].map((side) => `border${side}Width`),
  ],
  ratios: ['aspectRatio'],
  transforms: ['transform'],
  filters: ['filter'],
};

export const SCALAR_TOKEN_CATEGORIES = Object.freeze(
  Object.keys(categoryBindings),
);

const bindings = new Map(
  Object.entries(categoryBindings).flatMap(([category, keys]) =>
    keys.map((key) => [key, category]),
  ),
);

export function scalarTokenCategory(property) {
  return bindings.get(property) ?? null;
}

export function scalarTokenPropertyNames() {
  return [...bindings.keys()].map((key) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
