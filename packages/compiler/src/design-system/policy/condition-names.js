/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const MAX_CONDITIONS = 8;
export const isBaseCondition = (name) => name === 'base' || name === 'default';
export const rawConditionKey = (name) =>
  /^\s*[:@[&#.>~+]/.test(name) || /[\s[\]&,]/.test(name.trim());
