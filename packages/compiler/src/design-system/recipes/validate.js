/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Codes, PmsError } from '../../protocol/diagnostics';
import {
  definitionDiagnostic,
  definitionReferences,
} from '../registry/diagnostics';
import { MAX_RESPONSIVE_CONDITIONS, responsiveChain } from './responsive';
import {
  hiddenPath,
  privacyOfRecipe,
  refusedValue,
  shownPath,
} from '../registry/refusals';

const record = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const scalar = (value) =>
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value));
const safeName = (value) =>
  typeof value === 'string' &&
  value.length > 0 &&
  !['__proto__', 'constructor', 'prototype'].includes(value);
export const recipeVisibility = (recipe) =>
  recipe?.visibility === 'private' ? 'private' : 'public';

/** The place in a recipe that a refusal shows: positions in a private one. */
export const recipePath = (recipe, path, isPrivate) =>
  isPrivate ? hiddenPath(recipe, path, 1) : shownPath(path);

const CHAIN_MESSAGES = {
  unknown: 'A responsive recipe names an undeclared condition.',
  'not-a-minimum-width':
    'A responsive condition must be one minimum width of the viewport or of a container, such as `@media (min-width: 48rem)`. Any other condition can hold together with its neighbors.',
  'other-axis':
    'The responsive conditions of a recipe must ask one viewport or one container.',
  'other-unit':
    'The responsive conditions of a recipe must have one unit: the font size of the reader would change their order.',
  'same-width': 'Two responsive conditions of a recipe have the same width.',
};

// Normalize only finite domains. CSS remains compiler input and never travels
// into a runtime selector; sparse slot maps are completed while compiling.
export function validateRecipeDefinition(
  recipeId,
  config,
  referenceOf,
  privacy = privacyOfRecipe(recipeId, config),
  conditions = null,
) {
  const fail = (
    code,
    rule,
    field,
    message,
    path,
    refused,
    compoundIndex,
    earlierCompoundIndex,
    reason,
  ) => {
    const render =
      referenceOf ??
      definitionReferences('recipe', { [recipeId]: config }, () =>
        privacy.recipe(recipeId) ? 'private' : 'public',
      );
    const isPrivate = privacy.recipe(recipeId);
    throw new PmsError([
      definitionDiagnostic({
        code,
        rule: `definition.recipes.${rule}`,
        field,
        message,
        entity: render(recipeId),
        ...(path.length === 0
          ? {}
          : { path: recipePath(config, path, isPrivate) }),
        ...(isPrivate || refused === undefined
          ? {}
          : {
              refused: refusedValue(refused, (kind, name) =>
                privacy[kind](name),
              ),
            }),
        compoundIndex,
        earlierCompoundIndex,
        reason,
      }),
    ]);
  };
  const object = (value, field, path, compoundIndex) => {
    if (!record(value))
      fail(
        Codes.INVALID_RECIPE,
        'shape',
        field,
        'This recipe field must contain an object.',
        path,
        value,
        compoundIndex,
      );
    return value;
  };
  object(config, 'definition', []);
  if (config.jsx != null)
    fail(
      Codes.UNSUPPORTED_FEATURE,
      'jsx',
      'jsx',
      'The recipe jsx field is not supported.',
      ['jsx'],
    );
  const slots = config.slots;
  if (
    slots !== undefined &&
    (!Array.isArray(slots) ||
      slots.length === 0 ||
      !Array.from(slots).every(safeName) ||
      new Set(slots).size !== slots.length)
  )
    fail(
      Codes.INVALID_RECIPE_SLOT,
      'slots',
      'slots',
      'Recipe slots must be a nonempty array of unique names.',
      ['slots'],
      Array.isArray(slots)
        ? Array.from(slots).find(
            (name, index) => !safeName(name) || slots.indexOf(name) !== index,
          )
        : slots,
    );
  const style = (value, field, path, compoundIndex) => {
    object(value, field, path, compoundIndex);
    if (slots !== undefined) {
      for (const slot of Object.keys(value)) {
        if (!slots.includes(slot))
          fail(
            Codes.INVALID_RECIPE_SLOT,
            'unknown-slot',
            field,
            'This recipe style names an undeclared slot.',
            path,
            slot,
            compoundIndex,
          );
        object(value[slot], field, [...path, slot], compoundIndex);
      }
    }
    return value;
  };
  const base = style(config.base ?? {}, 'base', ['base']);
  const variants = object(config.variants ?? {}, 'variants', ['variants']);
  const axisOrder = Object.keys(variants);
  for (const axis of axisOrder) {
    if (!safeName(axis))
      fail(
        Codes.INVALID_VARIANT_KEY,
        'axis-name',
        'variants',
        'Variant axes must have nonempty safe names.',
        ['variants'],
        axis,
      );
    object(variants[axis], 'variants', ['variants', axis]);
    for (const value of Object.keys(variants[axis]))
      style(variants[axis][value], 'variants', ['variants', axis, value]);
  }
  const domain = (axis, value, field, path, compoundIndex) => {
    if (!Object.hasOwn(variants, axis))
      fail(
        Codes.INVALID_VARIANT_KEY,
        'unknown-axis',
        field,
        'This recipe selection names an undeclared axis.',
        path,
        axis,
        compoundIndex,
      );
    if (!scalar(value) || !Object.hasOwn(variants[axis], String(value)))
      fail(
        Codes.INVALID_VARIANT_VALUE,
        'unknown-value',
        field,
        'This recipe selection is outside the declared variant domain.',
        [...path, axis],
        value,
        compoundIndex,
      );
    return String(value);
  };
  const defaultVariants = object(
    config.defaultVariants ?? {},
    'defaultVariants',
    ['defaultVariants'],
  );
  for (const [axis, value] of Object.entries(defaultVariants)) {
    domain(axis, value, 'defaultVariants', ['defaultVariants']);
    if (typeof value !== 'string' && typeof value !== 'boolean')
      fail(
        Codes.INVALID_VARIANT_VALUE,
        'default-type',
        'defaultVariants',
        'defaults must be strings or booleans.',
        ['defaultVariants', axis],
        value,
      );
  }
  const declarations = config.compoundVariants ?? [];
  if (!Array.isArray(declarations))
    fail(
      Codes.INVALID_RECIPE,
      'compounds-shape',
      'compoundVariants',
      'Compound variants must form an array.',
      ['compoundVariants'],
      declarations,
    );
  const seen = new Map();
  const compounds = declarations.map((compound, index) => {
    const at = ['compoundVariants', index];
    object(compound, 'compoundVariants', at, index);
    const predicateAxes = Object.keys(compound).filter(
      (axis) => axis !== 'css',
    );
    if (predicateAxes.length === 0)
      fail(
        Codes.INVALID_RECIPE,
        'compound-no-axis',
        'compoundVariants',
        'A compound variant must select at least one axis.',
        at,
        undefined,
        index,
      );
    const predicate = Object.fromEntries(
      predicateAxes.map((axis) => {
        const values = Array.isArray(compound[axis])
          ? compound[axis]
          : [compound[axis]];
        if (values.length === 0)
          fail(
            Codes.INVALID_VARIANT_VALUE,
            'compound-empty-domain',
            'compoundVariants',
            'compound domain must be nonempty.',
            [...at, axis],
            undefined,
            index,
          );
        const normalized = Array.from(values, (value) =>
          domain(axis, value, 'compoundVariants', at, index),
        );
        if (new Set(normalized).size !== normalized.length)
          fail(
            Codes.INVALID_VARIANT_VALUE,
            'compound-duplicate-value',
            'compoundVariants',
            'compound domain must contain unique values.',
            [...at, axis],
            normalized.find((value, i) => normalized.indexOf(value) !== i),
            index,
          );
        return [axis, normalized];
      }),
    );
    // Predicate key/array ordering has no selection semantics. Project it in
    // the declared axis/domain order so equivalent predicates emit identical
    // finite data and share the same registry identity.
    const when = Object.fromEntries(
      axisOrder
        .filter((axis) => Object.hasOwn(predicate, axis))
        .map((axis) => [
          axis,
          Object.keys(variants[axis]).filter((value) =>
            predicate[axis].includes(value),
          ),
        ]),
    );
    // Key order and array order cannot hide an identical match predicate.
    const key = JSON.stringify(
      Object.keys(when)
        .sort()
        .map((axis) => [axis, [...when[axis]].sort()]),
    );
    if (seen.has(key))
      fail(
        Codes.AMBIGUOUS_RECIPE_COMPOUND,
        'compound-duplicate-predicate',
        'compoundVariants',
        'Several compound variants select the same predicate.',
        at,
        undefined,
        index,
        seen.get(key),
      );
    seen.set(key, index);
    return { when, css: style(compound.css, 'css', [...at, 'css'], index) };
  });
  const { responsive } = config;
  const notResponsive = (code, message, refused, reason) =>
    fail(
      code,
      'responsive',
      'responsive',
      message,
      ['responsive'],
      refused,
      undefined,
      undefined,
      reason,
    );
  let chain = null;
  if (responsive !== undefined) {
    if (
      !Array.isArray(responsive) ||
      responsive.length === 0 ||
      !Array.from(responsive).every((name) => typeof name === 'string') ||
      new Set(responsive).size !== responsive.length
    )
      notResponsive(
        Codes.INVALID_RECIPE,
        'The responsive conditions of a recipe must be a nonempty array of unique condition names.',
        responsive,
        'shape',
      );
    if (axisOrder.length === 0)
      notResponsive(
        Codes.INVALID_RECIPE,
        'A recipe without variants has no selection to make responsive.',
        undefined,
        'no-variants',
      );
    if (responsive.length > MAX_RESPONSIVE_CONDITIONS)
      notResponsive(
        Codes.INVALID_RECIPE,
        `This recipe has ${responsive.length} responsive conditions and the limit is ${MAX_RESPONSIVE_CONDITIONS}. Remove the ones that no selection needs.`,
        undefined,
        'limit',
      );
    const result =
      conditions === null
        ? { chain: responsive.map((name) => ({ name })) }
        : responsiveChain(responsive, conditions);
    if (result.problem !== undefined)
      notResponsive(
        result.problem === 'unknown'
          ? Codes.UNKNOWN_CONDITION
          : Codes.INVALID_RECIPE,
        CHAIN_MESSAGES[result.problem],
        result.name,
        result.problem,
      );
    chain = result.chain;
  }
  return {
    recipeId,
    base,
    variants,
    defaultVariants,
    axisOrder,
    ...(slots === undefined ? {} : { slots: [...slots] }),
    compounds,
    // From the smallest width: the order of the list says nothing.
    ...(chain === null ? {} : { responsive: chain.map(({ name }) => name) }),
    visibility: recipeVisibility(config),
  };
}
