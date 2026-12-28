/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { pandamstyle } from '@pandamstyle/vite';

export default {
  plugins: [
    pandamstyle({
      definition: './design.pandamstyle.config.mjs',
      roots: ['./src/pandamstyle'],
      outDir: './.pandamstyle',
      agent: {
        grants: [
          'consult',
          'simulate',
          'mutate-sources',
          'extend-design-system',
        ],
      },
    }),
  ],
};
