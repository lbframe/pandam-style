/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { create, props, token } from '../../.pandamstyle/design.pandamstyle.js';

const styles = create({
  filter: { display: 'flex', gap: token('spacing.sm') },
});

export const filter = props(styles.filter);
