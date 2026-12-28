/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'transfers@1',
  tokens: {
    spacing: {
      sm: { value: '8px', visibility: 'public' },
      md: { value: '16px', visibility: 'public' },
    },
    colors: {
      ink: { value: '#172033', visibility: 'private' },
      paper: { value: '#ffffff', visibility: 'private' },
      text: { primary: { ref: 'colors.ink', visibility: 'public' } },
      surface: { ref: 'colors.paper', visibility: 'public' },
    },
  },
  themes: {
    light: { tokens: {} },
    dark: {
      tokens: {
        colors: {
          text: { primary: { ref: 'colors.paper' } },
          surface: { ref: 'colors.ink' },
        },
      },
    },
  },
  recipes: {
    button: {
      base: { display: 'inline-flex', padding: token('spacing.sm') },
      variants: {
        tone: {
          primary: { color: token('colors.text.primary') },
          quiet: { opacity: 0.8 },
        },
      },
      defaultVariants: { tone: 'primary' },
    },
  },
};
