/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

export { token } from '../design-system/tokens/ref.js';
export { patternStyles } from '../design-system/patterns/compile.js';

/**
 * CE-10.3: the design-system package that a definition names in `packages`. It
 * returns its argument: the compiler reads and checks it.
 */
export function definePackage(input) {
  return input;
}

/** A type-oriented identity helper; loading and validation belong to the CLI. */
export function defineConfig(config) {
  return config;
}
