/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { pandamstyle } from '@pandamstyle/vite';

// The page is static: the server build renders it, prerender.mjs writes it,
// and the client build holds the stylesheet.
export default defineConfig({
  plugins: [
    pandamstyle({
      definition: './design.pandamstyle.config.js',
      roots: ['./src'],
      outDir: './.pandamstyle',
    }),
    react(),
  ],
  builder: { sharedPlugins: true },
  environments: {
    client: {
      build: {
        outDir: 'dist',
        rolldownOptions: { input: 'src/client.js' },
      },
    },
    ssr: {
      build: {
        outDir: 'dist-server',
        copyPublicDir: false,
        rolldownOptions: { input: 'src/render.jsx' },
      },
    },
  },
});
