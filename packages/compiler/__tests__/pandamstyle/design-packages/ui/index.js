/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** CE-10.3 (#70): the package of components, with private tokens of its own. */

import { definePackage, token } from '@pandamstyle/compiler/config';

export default definePackage({
  format: 1,
  url: import.meta.url,
  markers: ['card'],
  conditions: {
    hover: { selector: ':hover' },
    cardOpen: { marker: 'card', relation: 'ancestor', selector: '[open]' },
  },
  tokens: {
    colors: {
      surface: { value: '#ffffff' },
      sentinelRaw: { value: '#cc0000', visibility: 'private' },
    },
  },
  recipes: {
    // The same local name as a recipe of the brand.
    button: {
      base: {
        backgroundColor: {
          base: token('colors.surface'),
          hover: token('colors.sentinelRaw'),
        },
      },
    },
    card: {
      slots: ['root', 'body'],
      base: { root: { display: 'flex' }, body: { opacity: { cardOpen: 1 } } },
    },
    sentinelPart: { visibility: 'private', base: { display: 'block' } },
  },
});
