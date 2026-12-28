/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { create, props } from '../../.pandamstyle/design.pandamstyle.js';

const styles = create({ badge: { color: '#ff0000' } });

export const badge = props(styles.badge);
