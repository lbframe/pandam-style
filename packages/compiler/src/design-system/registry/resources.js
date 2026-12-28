/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import { Codes, diagnostic, PmsError } from '../../protocol/diagnostics';
import { count } from '../../observability/metrics';
import {
  DECLARATION_SET_KEY,
  resourceKinds,
  resourceProperties,
  isResourceReference,
} from '../policy/composite-forms';
import { digestTypedData } from '../semantics/fingerprints';
import { tokenPathOf } from '../tokens/ref';

const NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const messages = {
  [Codes.INVALID_RESOURCE]: 'Invalid structured resource.',
  [Codes.MISSING_RESOURCE]: 'A resource reference does not resolve.',
  [Codes.RESOURCE_KIND]: 'A resource reference has an incompatible kind.',
  [Codes.RESOURCE_CYCLE]: 'Resource references form a cycle.',
  [Codes.PRIVATE_RESOURCE]:
    'The resource reference is outside its visibility boundary.',
};

export function resourceMessage(code) {
  return messages[code];
}

export function resourceLookup(
  graph,
  value,
  expected,
  allowPrivate,
  role = 'consumer',
) {
  if (value.length !== 2 || typeof value[1] !== 'string') {
    return { code: Codes.INVALID_RESOURCE };
  }
  const node = graph?.nodes[value[1]];
  if (node == null || (role === 'consumer' && node.visibility === 'private')) {
    return { code: Codes.MISSING_RESOURCE };
  }
  if (!allowPrivate && node.visibility === 'private') {
    return { code: Codes.PRIVATE_RESOURCE };
  }
  if (expected != null && !expected(node.kind, node)) {
    return { code: Codes.RESOURCE_KIND };
  }
  return { node };
}

export function resourceSupports(node, property, propertyDomains) {
  return (
    Object.hasOwn(resourceKinds, node.kind) &&
    resourceProperties(node.kind, node.body, propertyDomains).includes(property)
  );
}

export function resourceDefinitionError(code, node, path, facts = {}) {
  throw new PmsError([
    diagnostic({
      code,
      phase: 'registry',
      source: 'design-system',
      rule: 'definition.resources',
      message: resourceMessage(code),
      context: {
        field: 'resources',
        resource: node == null ? null : publicAddress(node),
        path: [...(node == null ? [] : [node.index, 'value']), ...path],
        ...facts,
      },
    }),
  ]);
}

function publicAddress(node) {
  return node.visibility === 'public' ? node.id : { index: node.index };
}

export function buildResourceGraph(input, registry) {
  if (input === undefined) return null;
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    resourceDefinitionError(Codes.INVALID_RESOURCE, null, []);
  }
  const rows = Object.entries(input);
  if (rows.length === 0) return null;
  count('resource_graph_builds');
  const nodes = Object.create(null);
  const graph = {
    nodes,
    order: [],
    public: Object.create(null),
    layerKinds: [],
  };
  for (const [index, [id, declaration]] of rows.entries()) {
    const node = { id, index, visibility: declaration?.visibility ?? 'public' };
    if (
      !NAME.test(id) ||
      Object.hasOwn(Object.prototype, id) ||
      declaration == null ||
      typeof declaration !== 'object' ||
      Array.isArray(declaration) ||
      !Object.hasOwn(resourceKinds, declaration.kind) ||
      !Object.hasOwn(declaration, 'value') ||
      !['public', 'private'].includes(node.visibility) ||
      Object.keys(declaration).some(
        (key) => !['kind', 'value', 'visibility'].includes(key),
      )
    ) {
      resourceDefinitionError(
        Codes.INVALID_RESOURCE,
        { ...node, visibility: 'private' },
        [],
      );
    }
    const { kind, value } = declaration;
    if (resourceKinds[kind].external) {
      resourceDefinitionError(Codes.MISSING_RESOURCE, node, ['kind']);
    }
    nodes[id] = Object.assign(node, { kind, value, dependencies: [] });
  }

  const stack = [];
  const pending = new Set();
  const tokenInputs = new Map();
  function tokenInput(id) {
    let input = tokenInputs.get(id);
    if (input == null) {
      const themes = Object.entries(registry.themes)
        .filter(([, values]) => Object.hasOwn(values, id))
        .map(([theme, values]) => [theme, values[id]]);
      input = {
        declaration: registry.tokens[id],
        value: registry.resolvedValues[id],
        themes,
      };
      tokenInputs.set(id, input);
    }
    return input;
  }
  function visit(node) {
    if (node.digest !== undefined) return;
    pending.add(node.id);
    stack.push(node);
    const allowPrivate = node.visibility === 'private';
    const seen = new Set();
    function walk(value, path) {
      const tokenId = tokenPathOf(value, 'author');
      if (tokenId != null) {
        const token = Object.hasOwn(registry.tokens, tokenId)
          ? registry.tokens[tokenId]
          : null;
        if (token == null)
          resourceDefinitionError(Codes.MISSING_RESOURCE, node, path);
        if (!allowPrivate && token.visibility === 'private') {
          resourceDefinitionError(Codes.PRIVATE_RESOURCE, node, path);
        }
        node.dependencies.push({ kind: 'token', id: tokenId, path });
        for (const [id] of tokenInput(tokenId).themes) {
          node.dependencies.push({ kind: 'theme', id, tokenId, path });
        }
      } else if (isResourceReference(value)) {
        const { node: target, code } = resourceLookup(
          graph,
          value,
          path.length === 0 ? (kind) => kind === node.kind : null,
          allowPrivate,
          'system',
        );
        if (target == null) resourceDefinitionError(code, node, [...path, '1']);
        if (pending.has(target.id)) {
          const cycle = [...stack.slice(stack.indexOf(target)), target].map(
            publicAddress,
          );
          resourceDefinitionError(Codes.RESOURCE_CYCLE, node, [...path, '1'], {
            cycle,
          });
        }
        visit(target);
        node.dependencies.push({ kind: 'resource', id: target.id, path });
      } else if (value != null && typeof value === 'object') {
        if (seen.has(value))
          resourceDefinitionError(Codes.INVALID_RESOURCE, node, path);
        seen.add(value);
        for (const [index, [key, child]] of Object.entries(value).entries()) {
          walk(child, [
            ...path,
            node.visibility === 'public' &&
            (key === DECLARATION_SET_KEY || NAME.test(key) || /^\d+$/.test(key))
              ? key
              : { index },
          ]);
        }
        seen.delete(value);
      }
    }
    walk(node.value, []);
    stack.pop();
    pending.delete(node.id);
    const alias = isResourceReference(node.value) ? nodes[node.value[1]] : null;
    node.body = alias == null ? node.value : alias.body;
    if (resourceKinds[node.kind].frames) {
      const hash = createHash('sha256').update(
        JSON.stringify([registry.systemId, node.id]),
      );
      node.cssName =
        alias?.cssName ?? `pms-kf-${hash.digest('hex').slice(0, 20)}`;
    }
    node.digest = digestTypedData({
      kind: node.kind,
      visibility: node.visibility,
      value: node.value,
      dependencies: node.dependencies.map(({ kind, id, tokenId }) =>
        kind === 'resource'
          ? nodes[id].digest
          : kind === 'token'
            ? tokenInput(id)
            : registry.themes[id][tokenId],
      ),
    });
    graph.order.push(node.id);
    if (node.visibility === 'public') {
      graph.public[node.id] = {
        kind: node.kind,
        properties: resourceProperties(
          node.kind,
          node.body,
          registry.propertyDomains,
        ),
      };
      const { layers } = resourceKinds[node.kind];
      if (layers != null && !graph.layerKinds.includes(node.kind))
        graph.layerKinds.push(node.kind);
    }
  }
  for (const node of Object.values(nodes)) visit(node);
  if (graph.layerKinds.length > 0) {
    const categories = new Set(
      graph.layerKinds.flatMap(
        (kind) => resourceKinds[kind].layers.tokenCategories,
      ),
    );
    graph.components = Object.fromEntries(
      Object.values(registry.tokens)
        .filter(
          ({ category, visibility }) =>
            visibility === 'public' && categories.has(category),
        )
        .map(({ tokenId }) => [tokenId, digestTypedData(tokenInput(tokenId))]),
    );
  }
  return graph;
}
