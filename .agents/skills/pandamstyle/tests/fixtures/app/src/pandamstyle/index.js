/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { card } from './card.js';
import { filter } from './filter.js';

document.querySelector('#app').innerHTML = `
  <div class="${filter.className}"><button>All</button></div>
  <hr class="legacy-divider">
  <section class="${card.className}">Transfers</section>
`;
