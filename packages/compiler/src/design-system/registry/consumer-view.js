/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - what consumer-visible definitions depend on and emit
 * (AG-09.1).
 *
 * Built on consultation, from a design system that already compiled. Every
 * input is public or reached through public definitions only, so neither
 * member changes when a non-public definition is added, removed or edited:
 *
 *   dependents  Map `kind:id` -> Set of `kind:id`, the definitions that read it
 *   rules       the CSS rules of the public definitions
 *
 * A chain stops at the first non-public definition. Its readers are not in
 * the view, and the operations that serve it declare that limit.
 */

import { compileStyles, compileTokens } from '../../engine/lowering/styles';
import { defineRecipe } from '../recipes/compile';

const views = new WeakMap();

export function consumerViewOf(designSystem, options = {}) {
  let view = views.get(designSystem);
  if (view === undefined) {
    view = buildConsumerView(designSystem, options);
    views.set(designSystem, view);
  }
  return view;
}

function buildConsumerView({ registry, varsByToken }, options) {
  const { tokens, resolvedValues, themeOverrides, themeParents } = registry;
  const dependents = new Map();
  const addDependency = (input, dependent) => {
    if (!dependents.has(input)) dependents.set(input, new Set());
    dependents.get(input).add(dependent);
  };
  const isPublic = (id) => tokens[id].visibility === 'public';
  const publicIds = Object.keys(tokens).filter(isPublic);
  // Validation refused unknown references and cycles before this point.
  const isPublicChain = (id) =>
    isPublic(id) && (tokens[id].ref == null || isPublicChain(tokens[id].ref));

  for (const id of publicIds) {
    const { ref } = tokens[id];
    if (ref != null && isPublic(ref))
      addDependency(`token:${ref}`, `token:${id}`);
  }

  // The value of a token in a theme, with the base values it reads, or null
  // when the lookup leaves the public definitions.
  const lookup = (theme, id, reads) => {
    if (!isPublic(id)) return null;
    for (let source = theme; source !== 'base'; source = themeParents[source]) {
      const override = themeOverrides[source][id];
      if (override?.ref != null) return lookup(theme, override.ref, reads);
      if (override?.value != null) return { value: override.value };
    }
    reads.add(id);
    return isPublicChain(id) ? { value: resolvedValues[id] } : null;
  };

  const themes = {};
  for (const theme of Object.keys(registry.themes)) {
    themes[theme] = {};
    const overridden = new Set();
    for (let source = theme; source !== 'base'; source = themeParents[source]) {
      for (const id of Object.keys(themeOverrides[source])) overridden.add(id);
    }
    if (themeParents[theme] !== 'base')
      addDependency(`theme:${themeParents[theme]}`, `theme:${theme}`);
    const reads = new Set();
    for (const id of [...overridden].filter(isPublic).sort()) {
      // Theme lowering compares each override with the base value.
      reads.add(id);
      const found = lookup(theme, id, reads);
      // A base value outside the view cannot be compared without revealing it.
      // The value is then emitted by the theme or by the base rule.
      if (
        found != null &&
        (!isPublicChain(id) || found.value !== resolvedValues[id])
      )
        themes[theme][id] = found.value;
    }
    for (const id of reads) addDependency(`token:${id}`, `theme:${theme}`);
  }

  const { injected } = compileTokens(
    {
      systemId: registry.systemId,
      tokens,
      themes,
      // The declaration of a public token stays in the view. A value that a
      // non-public definition supplies is replaced by a neutral one.
      resolvedValues: Object.fromEntries(
        publicIds.map((id) => [
          id,
          isPublicChain(id) ? resolvedValues[id] : '0',
        ]),
      ),
      vocabularyDomains: {
        allTokenIds: publicIds,
        themeNames: Object.keys(themes).sort(),
      },
    },
    options,
  );

  const rules = { ...injected };
  for (const recipeId of registry.vocabularyDomains.publicRecipeIds) {
    defineRecipe(
      { recipeId, systemId: registry.systemId, ...registry.recipes[recipeId] },
      (style, namespace) => {
        const result = compileStyles({
          registry,
          varsByToken,
          namespaces: { [namespace]: style },
          role: 'system',
          allowPrivateTokens: true,
          onToken: (id) => {
            if (isPublic(id))
              addDependency(`token:${id}`, `recipe:${recipeId}`);
          },
          options,
        });
        Object.assign(rules, result.injected);
        return result.compiled[namespace];
      },
    );
  }
  return { dependents, rules };
}
