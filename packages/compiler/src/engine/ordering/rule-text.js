/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - where to search the text of a rule.
 *
 * A string holds what an author wrote: an address, a symbol, the value of an
 * attribute. It can have a brace, `::` or the form of a class, and none of them
 * is a mark of the rule. Every `url()` of the compiler is quoted, so it is a
 * string too.
 */

const STRING = /"[^"\\]*(?:\\[^][^"\\]*)*"|'[^'\\]*(?:\\[^][^'\\]*)*'/g;

const blank = (string) => '_'.repeat(string.length);

/**
 * The same text with each string blank. Every other character keeps its place.
 * A caller with several searches in one rule makes it once.
 */
export const withoutStrings = (text) =>
  text.includes('"') || text.includes("'") ? text.replace(STRING, blank) : text;
