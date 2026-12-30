/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** CE-10.3 (#70): the package of a brand: tokens, a theme, files, a recipe. */

import { definePackage, token } from '@pandamstyle/compiler/config';
import { accent } from './palette.js';

export default definePackage({
  format: 1,
  url: import.meta.url,
  needs: { propertyDomains: { isolation: { values: ['isolate'] } } },
  conditions: { hover: ':hover', wide: '@media (min-width: 60rem)' },
  tokens: {
    colors: {
      accent: { value: accent, meta: { description: 'Main actions.' } },
      soft: { ref: 'colors.sentinelRaw' },
      sentinelRaw: { value: '#00aaff', visibility: 'private' },
    },
    spacing: { sm: { value: '4px' }, md: { value: '8px' } },
    fontFamilies: {
      body: { value: [['$resource', 'inter'], 'sans-serif'] },
    },
  },
  themes: { dark: { tokens: { colors: { accent: { value: '#99ccff' } } } } },
  resources: {
    inter: {
      kind: 'fontFace',
      value: {
        family: 'Acme Inter',
        faces: [{ src: [{ file: './files/inter.woff2' }] }],
      },
    },
    logo: { kind: 'asset', value: { file: './files/logo.svg', svg: true } },
    unused: { kind: 'asset', value: { file: 'files/unused.svg', svg: true } },
  },
  recipes: {
    button: {
      meta: {
        description: 'Starts an action.',
        relations: [
          { relation: 'pairs-with', target: { token: 'colors.accent' } },
        ],
      },
      base: {
        isolation: 'isolate',
        fontFamily: token('fontFamilies.body'),
        color: {
          base: token('colors.accent'),
          hover: token('colors.sentinelRaw'),
        },
      },
      variants: {
        size: {
          sm: { padding: token('spacing.sm') },
          md: {
            padding: { base: token('spacing.sm'), wide: token('spacing.md') },
          },
        },
      },
      defaultVariants: { size: 'sm' },
    },
  },
});
