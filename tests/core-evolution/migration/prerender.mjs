/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Writes one static document for each page of the built render entry.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const render = path.join(root, 'dist-server/render.js');
import(pathToFileURL(render).href).then(({ pages }) => {
  for (const [name, page] of Object.entries(pages))
    fs.writeFileSync(path.join(dist, `${name}.html`), page());
});
