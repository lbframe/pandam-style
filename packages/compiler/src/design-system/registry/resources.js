/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Codes, diagnostic, PmsError } from '../../protocol/diagnostics';
import { count } from '../../observability/metrics';
import {
  DECLARATION_SET_KEY,
  resourceKinds,
  resourceProperties,
  selectableProperties,
  isResourceReference,
  isSystemKind,
} from '../policy/composite-forms';
import { isFilePath } from '../policy/url-domains';
import { digestTypedData } from '../semantics/fingerprints';
import { tokenPathOf } from '../tokens/ref';
import {
  cut,
  hiddenPath,
  namedMessage,
  privacyIn,
  refusedName,
  refusedValue,
  shownPath,
} from './refusals';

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

/**
 * The message and the context of a refused reference in a style. A consumer
 * gets the name it wrote back, whether it is private or missing (#478).
 */
export function referenceRefusal(graph, value, code, property, role) {
  const refused =
    isResourceReference(value) &&
    value.length === 2 &&
    typeof value[1] === 'string'
      ? refusedName(
          'resource',
          value[1],
          role !== 'consumer' &&
            graph?.nodes[value[1]]?.visibility === 'private',
        )
      : { value: 'a reference that is not ["$resource", "<name>"]' };
  return {
    message: namedMessage(messages[code], { refused, path: [property] }),
    context: { property, refused },
  };
}

export function resourceLookup(
  graph,
  value,
  expected,
  allowPrivate,
  role = 'consumer',
) {
  if (
    !isResourceReference(value) ||
    value.length !== 2 ||
    typeof value[1] !== 'string'
  ) {
    return { code: Codes.INVALID_RESOURCE };
  }
  const node = graph?.nodes[value[1]];
  if (
    node == null ||
    (role === 'consumer' &&
      (node.visibility === 'private' || isSystemKind(node.kind)))
  ) {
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

// The nodes whose declaration is private, as `refusals.js` reads it.
const hiddenNodes = new WeakSet();

/**
 * `facts` holds the refused name or value and its property. A private
 * resource is refused without either.
 */
export function resourceDefinitionError(
  code,
  node,
  path,
  { refused, property, hint = null, ...facts } = {},
) {
  const known = node == null || !hiddenNodes.has(node);
  const shown = known ? shownPath(path) : hiddenPath(node.value, path);
  throw new PmsError([
    diagnostic({
      code,
      phase: 'registry',
      source: 'design-system',
      rule: 'definition.resources',
      message: namedMessage(
        known && hint != null
          ? `${resourceMessage(code)} ${hint}`
          : resourceMessage(code),
        {
          refused: known ? refused : undefined,
          path: node == null ? ['resources'] : shown,
          owner: node == null ? null : refusedName('resource', node.id, !known),
        },
      ),
      context: {
        field: 'resources',
        resource: node == null ? null : publicAddress(node),
        path: [...(node == null ? [] : [node.index, 'value']), ...shown],
        ...(known && refused !== undefined ? { refused } : {}),
        ...(known && property !== undefined ? { property: cut(property) } : {}),
        ...facts,
      },
    }),
  ]);
}

function publicAddress(node) {
  return hiddenNodes.has(node) ? { index: node.index } : node.id;
}

/** What makes a declaration no resource, or null. */
function declarationFault(id, declaration, packages) {
  if (
    !NAME.test(packages?.localName(id) ?? id) ||
    Object.hasOwn(Object.prototype, id)
  )
    return { reason: 'name' };
  if (
    declaration == null ||
    typeof declaration !== 'object' ||
    Array.isArray(declaration)
  )
    return { reason: 'shape', refused: refusedValue(declaration) };
  if (!Object.hasOwn(resourceKinds, declaration.kind))
    return { reason: 'kind', refused: refusedValue(declaration.kind) };
  if (!Object.hasOwn(declaration, 'value')) return { reason: 'no-value' };
  if (!['public', 'private'].includes(declaration.visibility ?? 'public'))
    return { reason: 'visibility' };
  const unknown = Object.keys(declaration).find(
    (key) => !['kind', 'value', 'visibility'].includes(key),
  );
  return unknown === undefined
    ? null
    : { reason: 'field', refused: refusedValue(unknown) };
}

/** A resource that no consumer can select may use what is private. */
export const usesPrivate = ({ kind, visibility }) =>
  visibility === 'private' || isSystemKind(kind);

/** The digests of the files that a value names: their bytes are a part of it. */
function fileDigests({ kind, body }, files, place) {
  const list = resourceKinds[kind].files;
  if (list === undefined || body === null || typeof body !== 'object')
    return [];
  return list(body)
    .filter(isFilePath)
    .map((file) => files.file(file, place).sha256 ?? null);
}

export function buildResourceGraph(input, registry, files, packages = null) {
  if (input === undefined) return null;
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    resourceDefinitionError(Codes.INVALID_RESOURCE, null, [], {
      refused: refusedValue(input),
    });
  }
  const rows = Object.entries(input);
  const isPrivate = privacyIn(registry);
  if (rows.length === 0) return null;
  count('resource_graph_builds');
  const nodes = Object.create(null);
  const graph = {
    nodes,
    order: [],
    public: Object.create(null),
    layerKinds: [],
  };
  let places = 0;
  for (const [index, [id, declaration]] of rows.entries()) {
    const node = { id, index, visibility: declaration?.visibility ?? 'public' };
    if (isPrivate('resource', id)) hiddenNodes.add(node);
    const fault = declarationFault(id, declaration, packages);
    if (fault != null)
      resourceDefinitionError(Codes.INVALID_RESOURCE, node, [], fault);
    const { kind, value } = declaration;
    if (resourceKinds[kind].external) {
      resourceDefinitionError(Codes.MISSING_RESOURCE, node, ['kind'], {
        refused: refusedValue(kind),
      });
    }
    nodes[id] = Object.assign(node, { kind, value, dependencies: [] });
    // CE-06.2: the CSS name of a counter comes from its place.
    if (resourceKinds[kind].declares != null) node.place = places++;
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
    const allowPrivate = usesPrivate(node);
    const seen = new Set();
    function walk(value, path) {
      const tokenId = tokenPathOf(value, 'author');
      if (tokenId != null) {
        const token = Object.hasOwn(registry.tokens, tokenId)
          ? registry.tokens[tokenId]
          : null;
        if (token == null)
          resourceDefinitionError(Codes.MISSING_RESOURCE, node, path, {
            refused: refusedName('token', tokenId, isPrivate('token', tokenId)),
          });
        if (!allowPrivate && token.visibility === 'private') {
          resourceDefinitionError(Codes.PRIVATE_RESOURCE, node, path, {
            refused: refusedName('token', tokenId, true),
          });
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
        if (target == null)
          resourceDefinitionError(code, node, [...path, '1'], {
            refused: refusedValue(value, isPrivate),
          });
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
    const digests = fileDigests(node, files, packages?.placeOf(node.id));
    if (digests.length > 0) (graph.files ??= []).push(...digests);
    node.digest = digestTypedData({
      ...(digests.length === 0 ? {} : { files: digests }),
      kind: node.kind,
      visibility: node.visibility,
      value: node.value,
      ...(node.place === undefined ? {} : { place: node.place }),
      dependencies: node.dependencies.map(({ kind, id, tokenId }) =>
        kind === 'resource'
          ? nodes[id].digest
          : kind === 'token'
            ? tokenInput(id)
            : registry.themes[id][tokenId],
      ),
    });
    graph.order.push(node.id);
    if (node.visibility === 'public' && !isSystemKind(node.kind)) {
      graph.public[node.id] = {
        kind: node.kind,
        properties: selectableProperties(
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
