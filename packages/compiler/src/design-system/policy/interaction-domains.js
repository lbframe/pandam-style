/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - catalog data of the interaction and form-control rows that no
 * design system has by default (CE-05.3). `descriptors.js` builds one row from
 * each entry. It has no import, so the compat-data generator reads the same
 * names.
 *
 * As the layout rows (CE-04.1), each has no compiler default: it is admitted
 * only when a definition approves a member through `propertyDomains`. Its
 * approvable values are the keyword branches of `grammar`, plus
 * `opaqueValues`, plus `values`. A `closed` row lists every value of its
 * grammar, so any other spelling is not CSS the row takes.
 */

const CURSORS = [
  'auto | default | none | context-menu | help | pointer | progress | wait',
  'cell | crosshair | text | vertical-text | alias | copy | move | no-drop',
  'not-allowed | grab | grabbing | all-scroll | col-resize | row-resize',
  'n-resize | e-resize | s-resize | w-resize | ne-resize | nw-resize',
  'se-resize | sw-resize | ew-resize | ns-resize | nesw-resize | nwse-resize',
  'zoom-in | zoom-out',
].join(' | ');

// `[ pan-x | pan-left | pan-right ] || [ pan-y | pan-up | pan-down ] ||
// pinch-zoom`, each combination once, in that order.
const TOUCH_COMBINATIONS = ['', 'pan-x', 'pan-left', 'pan-right']
  .flatMap((x) =>
    ['', 'pan-y', 'pan-up', 'pan-down'].flatMap((y) =>
      ['', 'pinch-zoom'].map((zoom) => [x, y, zoom].filter(Boolean).join(' ')),
    ),
  )
  .filter(Boolean);

const SCHEMES = ['light dark', 'dark light', 'only light', 'only dark'];

export const INTERACTION_ROWS = Object.freeze([
  {
    key: 'cursor',
    // An image needs an asset (CE-09): its branch stays opaque.
    grammar: `${CURSORS} | <cursor-image>`,
    family: 'interaction',
  },
  {
    key: 'touchAction',
    grammar:
      'auto | none | manipulation | [ pan-x | pan-left | pan-right ] || [ pan-y | pan-up | pan-down ] || pinch-zoom',
    family: 'interaction',
    opaqueValues: TOUCH_COMBINATIONS,
    closed: true,
  },
  {
    key: 'resize',
    grammar: 'none | both | horizontal | vertical | block | inline',
    family: 'interaction',
  },
  {
    key: 'appearance',
    // The compatibility keywords behave as `auto`; `base` is not in any
    // pinned support statement.
    grammar:
      'none | auto | textfield | menulist-button | <compat-auto> | [ base | base-select ]',
    family: 'form-controls',
    values: ['none', 'auto', 'textfield', 'menulist-button'],
  },
  {
    key: 'accentColor',
    grammar: 'auto | <color>',
    family: 'form-controls',
    colors: true,
  },
  {
    key: 'colorScheme',
    grammar:
      'normal | light | dark | [ light | dark | <custom-ident> ]+ && only?',
    family: 'color-adaptation',
    opaqueValues: SCHEMES,
  },
  {
    // CE-14.1. `preserve-parent-color` is in no pinned support statement.
    key: 'forcedColorAdjust',
    grammar: 'auto | none',
    family: 'color-adaptation',
  },
  {
    // #582.
    key: 'printColorAdjust',
    grammar: 'economy | exact',
    family: 'color-adaptation',
  },
  { key: 'fieldSizing', grammar: 'fixed | content', family: 'form-controls' },
]);

/**
 * The one target profile that has evidence for each platform (CE-05.3): a
 * platform row is admitted only when every declared target is that profile.
 */
export const QUALIFIED_PLATFORM_PROFILES = Object.freeze({
  electron: 'pandamstyle:electron@1',
});

/** The CSS names of these rows. */
export function interactionPropertyNames() {
  return INTERACTION_ROWS.map(({ key }) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
