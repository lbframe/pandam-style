/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { pandamstyle } from '@pandamstyle/vite';

// The corpus serves nine pages under `default-src 'none'`: they are static HTML,
// which prerender.mjs writes with the server build. The tenth, `ssr`, is
// rendered by server.mjs and hydrated by the client build.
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
  builder: { sharedPlugins: true },
  environments: {
    client: {
      build: {
        outDir: 'dist',
        rolldownOptions: {
          input: 'src/entry-client.jsx',
          output: {
            entryFileNames: 'client/[name].js',
            chunkFileNames: 'client/[name].js',
          },
        },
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
