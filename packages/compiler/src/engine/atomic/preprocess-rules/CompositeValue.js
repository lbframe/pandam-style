/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A compiler-produced declaration group occupying its shorthand's slot. */
export class CompositeValue {
  constructor(declarations) {
    this.declarations = declarations;
  }
}
