/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The order of two texts in a stylesheet, in a class name or in a list. It is
 * the one of English on every machine: the locale of the process is no input of
 * a build (CE-12.2).
 */
export const compareText = new Intl.Collator('en').compare;
