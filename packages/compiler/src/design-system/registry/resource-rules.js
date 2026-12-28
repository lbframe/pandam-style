/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { compileStyles, lowerKeyframes } from '../../engine/lowering/styles';
import { CompositeValue } from '../../engine/atomic/preprocess-rules/CompositeValue';
import { Codes } from '../../protocol/diagnostics';
import { resourceKinds, DECLARATION_SET_KEY } from '../policy/composite-forms';
import { refusedName, refusedValue } from './refusals';
import { resourceDefinitionError } from './resources';

const frameKey = /^(?:from|to|(?:100|[1-9]?\d)(?:\.\d{1,4})?%)$/;
const record = (value) =>
  value != null && typeof value === 'object' && !Array.isArray(value);

/** The refused name or value that the policy found, private names hidden. */
export function refusedIn(registry, context) {
  if (context == null) return undefined;
  const isPrivate = (kind, id) =>
    (kind === 'token' ? registry.tokens[id] : registry.resourceGraph?.nodes[id])
      ?.visibility === 'private';
  if (context.refused !== undefined) return context.refused;
  if (context.tokenId !== undefined)
    return refusedName(
      'token',
      context.tokenId,
      isPrivate('token', context.tokenId),
    );
  return Object.hasOwn(context, 'value')
    ? refusedValue(context.value, isPrivate)
    : undefined;
}

export function compileResourceRules(registry, varsByToken, options) {
  const { nodes, order } = registry.resourceGraph;
  const rules = {};
  for (const id of order) {
    const node = nodes[id];
    const kind = resourceKinds[node.kind];
    if (node.body !== node.value) continue; // Its graph target was already checked.
    const validate = (namespaces, location = [], onNormalized) =>
      compileStyles({
        registry,
        varsByToken,
        namespaces,
        role: 'system',
        allowPrivateTokens: node.visibility === 'private',
        namedResource: true,
        resourceKind: kind.frames ? null : node.kind,
        options: kind.frames
          ? options
          : { ...options, styleResolution: 'property-specificity' },
        locate: (_namespace, first, _arm, child) => [
          ...location,
          // A structure can serve several properties: its path is its own.
          ...(kind.lower == null && kind.compose == null ? [first] : []),
          ...(child ?? []),
        ],
        diagnose: (code, rule, details) => {
          const { source, context } = details();
          const path = Array.isArray(source) ? source : location;
          const resourceCode =
            rule === 'registry.resources'
              ? code
              : code === Codes.INVALID_TOKEN_CATEGORY
                ? Codes.RESOURCE_KIND
                : Codes.INVALID_RESOURCE;
          resourceDefinitionError(
            resourceCode,
            node,
            node.visibility === 'public' ? path : location,
            {
              reason: context?.reason ?? rule,
              property: context?.property,
              refused: refusedIn(registry, context),
            },
          );
        },
        onCondition: (id, path) =>
          node.dependencies.push({
            kind: 'condition',
            id,
            path: [...location, ...path],
          }),
        onNormalized,
      });
    if (kind.frames) {
      if (!record(node.body) || Object.keys(node.body).length === 0) {
        resourceDefinitionError(Codes.INVALID_RESOURCE, node, [], {
          refused: refusedValue(node.body),
        });
      }
      const frames = [];
      const offsets = new Set();
      for (const [index, [offset, styles]] of Object.entries(
        node.body,
      ).entries()) {
        const at =
          offset === 'from'
            ? 0
            : offset === 'to'
              ? 100
              : Number(offset.slice(0, -1));
        if (
          !frameKey.test(offset) ||
          at > 100 ||
          offsets.has(at) ||
          !record(styles)
        ) {
          resourceDefinitionError(Codes.INVALID_RESOURCE, node, [{ index }], {
            refused: refusedValue(offset),
          });
        }
        offsets.add(at);
        validate({ frame: styles }, [offset], ({ frame }) => {
          const pairs = Object.entries(frame).flatMap(([key, value]) => {
            if (value instanceof CompositeValue) return value.declarations;
            if (typeof value !== 'string' && typeof value !== 'number') {
              resourceDefinitionError(Codes.INVALID_RESOURCE, node, [offset], {
                reason: 'keyframe-condition',
                property: key,
              });
            }
            return [[key, value]];
          });
          frames.push([at, pairs]);
        });
      }
      rules[node.cssName] = lowerKeyframes(node.cssName, frames, options);
    } else {
      if (kind.properties.includes(DECLARATION_SET_KEY) && !record(node.body)) {
        resourceDefinitionError(Codes.INVALID_RESOURCE, node, [], {
          refused: refusedValue(node.body),
        });
      }
      if (
        !kind.properties.includes(DECLARATION_SET_KEY) &&
        !Array.isArray(node.body)
      ) {
        resourceDefinitionError(Codes.INVALID_RESOURCE, node, [], {
          refused: refusedValue(node.body),
        });
      }
      const style = kind.properties.includes(DECLARATION_SET_KEY)
        ? node.body
        : { [kind.properties[0]]: node.body };
      validate({ resource: style });
    }
  }
  return rules;
}
