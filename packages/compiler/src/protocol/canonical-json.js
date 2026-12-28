/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';

/** Ordered JSON whose character offsets are also byte offsets. */
export function canonicalJson(value) {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

export function recordInfo(value) {
  const text = canonicalJson(value);
  return {
    text,
    bytes: text.length,
    sha256: createHash('sha256').update(text).digest('hex'),
  };
}
