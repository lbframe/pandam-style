/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { pandamstyle } from '@pandamstyle/vite';

// The corpus serves the pages under `default-src 'none'`, so the pages are
// rendered to static HTML: Vite builds the render entry and the stylesheet,
// and prerender.mjs writes the documents.
export default defineConfig({
  plugins: [
    pandamstyle({
      definition: './design.pandamstyle.config.js',
      roots: ['./src'],
      outDir: './.pandamstyle',
      targets: { profiles: ['pandamstyle:electron@1'] },
    }),
    react(),
  ],
  build: {
    ssr: 'src/render.jsx',
    ssrEmitAssets: true,
    copyPublicDir: true,
    outDir: 'dist',
    emptyOutDir: true,
  },
});
