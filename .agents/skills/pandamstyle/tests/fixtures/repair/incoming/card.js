/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  create,
  props,
  recipes,
  token,
} from '../../.pandamstyle/design.pandamstyle.js';

const styles = create({
  card: { display: 'grid', color: token('colors.text.primary') },
});
const action = recipes.button({ tone: 'silent' });

export const card = props(styles.card);
export const button = props(action);
