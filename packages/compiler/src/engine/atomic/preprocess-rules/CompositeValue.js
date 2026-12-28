/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

/** A compiler-produced declaration group occupying its shorthand's slot. */
export class CompositeValue {
  +declarations: $ReadOnlyArray<$ReadOnly<[string, number | string]>>;
  +generatedResets: $ReadOnlyArray<string>;

  constructor(
    declarations: $ReadOnlyArray<$ReadOnly<[string, number | string]>>,
    generatedResets: $ReadOnlyArray<string> = [],
  ) {
    this.declarations = declarations;
    this.generatedResets = generatedResets;
  }
}
