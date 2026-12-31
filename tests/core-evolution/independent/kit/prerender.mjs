/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Writes the page that the server build renders.

import fs from 'node:fs';
import { html, name } from './dist-server/render.js';

fs.writeFileSync(new URL(`dist/${name}.html`, import.meta.url), html());
