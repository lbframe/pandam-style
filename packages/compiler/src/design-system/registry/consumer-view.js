/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - what reads each consumer-visible definition (AG-09.1).
 *
 * Built on consultation, from a design system that already compiled. Every
 * input is public or reached through public definitions only, so no member
 * changes when a non-public definition is added, removed or edited. Both
 * members map `kind:id` to a Set of `kind:id`:
 *
 *   dependents  the definitions that read it in every context
 *   themed      the tokens that a theme resolves to it. Under that theme they
 *               take its value, for their recipes and call sites only: the
 *               base aliases of such a token keep their base value.
 *
 * A chain stops at the first non-public definition. Its readers are not in
 * the view, and the operation that serves it declares that limit.
 */

import { compileStyles } from '../../engine/lowering/styles';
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

function addTo(map, input, dependent) {
  if (!map.has(input)) map.set(input, new Set());
  map.get(input).add(dependent);
}

function buildConsumerView({ registry, varsByToken }, options) {
  const { tokens, themeOverrides, themeParents } = registry;
  const dependents = new Map();
  const themed = new Map();
  const isPublic = (id) => tokens[id].visibility === 'public';

  // Validation refused unknown references and cycles before this point.
  for (const id of Object.keys(tokens).filter(isPublic)) {
    const { ref } = tokens[id];
    if (ref != null && isPublic(ref))
      addTo(dependents, `token:${ref}`, `token:${id}`);
  }

  // The token whose base value `id` takes in a theme, or null when the theme
  // supplies the value or the lookup leaves the public definitions.
  const baseTokenOf = (theme, id) => {
    if (!isPublic(id)) return null;
    for (let source = theme; source !== 'base'; source = themeParents[source]) {
      const override = themeOverrides[source][id];
      if (override?.ref != null) return baseTokenOf(theme, override.ref);
      if (override?.value != null) return null;
    }
    return id;
  };

  for (const theme of Object.keys(registry.themes)) {
    const overridden = new Set();
    for (let source = theme; source !== 'base'; source = themeParents[source]) {
      for (const id of Object.keys(themeOverrides[source])) overridden.add(id);
    }
    if (themeParents[theme] !== 'base')
      addTo(dependents, `theme:${themeParents[theme]}`, `theme:${theme}`);
    for (const id of [...overridden].filter(isPublic).sort()) {
      // Theme lowering compares each override with the base value.
      addTo(dependents, `token:${id}`, `theme:${theme}`);
      const read = baseTokenOf(theme, id);
      if (read == null) continue;
      addTo(dependents, `token:${read}`, `theme:${theme}`);
      addTo(themed, `token:${read}`, `token:${id}`);
    }
  }

  if (registry.resourceGraph != null) {
    for (const id of Object.keys(registry.resourceGraph.public)) {
      for (const edge of registry.resourceGraph.nodes[id].dependencies) {
        addTo(dependents, `${edge.kind}:${edge.id}`, `resource:${id}`);
      }
    }
  }

  for (const recipeId of registry.vocabularyDomains.publicRecipeIds) {
    defineRecipe(
      { recipeId, systemId: registry.systemId, ...registry.recipes[recipeId] },
      (style, namespace) =>
        compileStyles({
          registry,
          varsByToken,
          namespaces: { [namespace]: style },
          role: 'system',
          allowPrivateTokens: true,
          onToken: (id) => {
            if (isPublic(id))
              addTo(dependents, `token:${id}`, `recipe:${recipeId}`);
          },
          onResource:
            registry.resourceGraph == null
              ? null
              : (id, scope) => {
                  if (
                    scope == null &&
                    Object.hasOwn(registry.resourceGraph.public, id)
                  ) {
                    addTo(dependents, `resource:${id}`, `recipe:${recipeId}`);
                  }
                },
          options,
        }).compiled[namespace],
    );
  }
  return { dependents, themed };
}
