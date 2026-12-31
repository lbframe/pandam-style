/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  compileStyles,
  frameDeclarations,
  lowerKeyframes,
} from '../../engine/lowering/styles';
import { CompositeValue } from '../../engine/atomic/preprocess-rules/CompositeValue';
import { globalLowering } from '../../engine/lowering/globals';
import { Codes } from '../../protocol/diagnostics';
import {
  resourceHint,
  resourceKinds,
  DECLARATION_SET_KEY,
} from '../policy/composite-forms';
import { propertyNote } from '../policy/domains';
import { isDefinitionRecord } from '../tokens/leaf';
import { ignoredInFrames } from '../policy/motion-domains';
import { readGlobalRule, subjectOf } from '../policy/global-domains';
import {
  atRuleOf,
  counterNameOf,
  globalConflicts,
  refuseFault,
  uniqueFamilies,
} from './global-rules';
import { privacyIn, refusedName, refusedValue } from './refusals';
import { resourceDefinitionError, usesPrivate } from './resources';

const frameKey = /^(?:from|to|(?:100|[1-9]?\d)(?:\.\d{1,4})?%)$/;

/** The refused name or value that the policy found, private names hidden. */
export function refusedIn(registry, context) {
  if (context == null) return undefined;
  const isPrivate = privacyIn(registry);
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

/**
 * The rules of the definition itself: global rules, fonts and counter styles.
 * Each other resource is only checked. A `keyframes` gets its name and its rule
 * here, and `compileStyles` emits the rule with the styles that name it, so an
 * animation that nothing uses adds nothing to the stylesheet.
 */
export function compileResourceRules(
  registry,
  varsByToken,
  options,
  place = 'rules',
  tools = null,
) {
  const { nodes, order, fonts = [] } = registry.resourceGraph;
  const rules = {};
  const sources = tools?.sources;
  const claim = globalConflicts();
  const claimFamily = uniqueFamilies();
  const refuseBody = (node, value, path = [], facts = {}) =>
    resourceDefinitionError(Codes.INVALID_RESOURCE, node, path, {
      ...facts,
      refused: refusedValue(value, privacyIn(registry)),
    });
  for (const id of order) {
    const node = nodes[id];
    const kind = resourceKinds[node.kind];
    // Its graph target was already checked.
    if (node.body !== node.value) {
      // An alias has what its resource gives to a style.
      const { cssName, rule, declares } = nodes[node.value[1]];
      if (cssName != null) Object.assign(node, { cssName, rule, declares });
      continue;
    }
    if (kind.declares != null) {
      const cssName = counterNameOf(registry.systemId, node);
      const { fault, declares } = kind.declares(node.body, cssName);
      if (fault != null) refuseFault(node, fault);
      Object.assign(node, { cssName, declares });
      continue;
    }
    // CE-10.3: the files of a package start from its own module.
    const ownPlace = tools?.placeOf?.(id) ?? null;
    const ownTools =
      ownPlace === null
        ? tools
        : { ...tools, file: (name) => tools.file(name, ownPlace) };
    if (kind.atRule != null) {
      const { name, own, family, loads = [] } = atRuleOf(node, kind, ownTools);
      if (family != null) claimFamily(node, family);
      if (name != null) node.cssName = name;
      // A font that no token names would load nothing.
      if (family == null || fonts.includes(id)) {
        Object.assign(rules, own);
        sources?.push(...loads);
      }
      continue;
    }
    if (kind.image != null) {
      const { fault, text, loads } = kind.image(node.body, ownTools);
      if (fault != null) refuseFault(node, fault);
      node.cssName = text;
      sources.push(...loads);
      continue;
    }
    const validate = (namespaces, location = [], onNormalized, lower) =>
      compileStyles({
        registry,
        varsByToken,
        namespaces,
        role: 'system',
        allowPrivateTokens: usesPrivate(node),
        namedResource: true,
        resourceKind: kind.frames ? null : node.kind,
        // A frame has no earlier declaration to remove.
        removable: !kind.frames,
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
              hint:
                (rule === 'supported-properties.not-admitted'
                  ? resourceHint(context.property)
                  : null) ||
                propertyNote(context?.property).trimStart() ||
                null,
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
        lower,
      });
    if (kind.elements) {
      const { fault, elements, style } = readGlobalRule(
        node.body,
        place === 'reset',
      );
      if (fault != null) refuseFault(node, fault);
      if (!isDefinitionRecord(style))
        refuseBody(node, style, ['style'], { reason: 'expected-record' });
      const { injected } = validate(
        { global: style },
        ['style'],
        ({ global }) => claim(node, elements, global),
        globalLowering(subjectOf(elements), place),
      );
      Object.assign(rules, injected);
    } else if (kind.frames) {
      if (
        !isDefinitionRecord(node.body) ||
        Object.keys(node.body).length === 0
      ) {
        refuseBody(node, node.body);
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
          !isDefinitionRecord(styles)
        ) {
          resourceDefinitionError(Codes.INVALID_RESOURCE, node, [{ index }], {
            refused: refusedValue(offset),
          });
        }
        offsets.add(at);
        const refuse = (reason, property, hint) =>
          resourceDefinitionError(
            Codes.INVALID_RESOURCE,
            node,
            node.visibility === 'public' && Object.hasOwn(styles, property)
              ? [offset, property]
              : [offset],
            { reason, property, hint },
          );
        const refuseMotion = (property) =>
          refuse(
            'keyframe-motion',
            property,
            `CSS ignores ${property} in a frame. Declare it in the style that uses the animation.`,
          );
        const written = Object.keys(styles).find(ignoredInFrames);
        if (written != null) refuseMotion(written);
        validate({ frame: styles }, [offset], (own) => {
          for (const [key, value] of Object.entries(own.frame)) {
            // A declaration set can hold one.
            if (ignoredInFrames(key)) refuseMotion(key);
            if (value instanceof CompositeValue) continue;
            if (typeof value !== 'string' && typeof value !== 'number') {
              resourceDefinitionError(Codes.INVALID_RESOURCE, node, [offset], {
                reason: 'keyframe-condition',
                property: key,
              });
            }
            // Chromium ignores a variable in the easing of a frame.
            if (
              key === 'animationTimingFunction' &&
              String(value).includes('var(')
            ) {
              refuse(
                'keyframe-easing-token',
                key,
                'A browser can ignore the variable of a token in the easing of a frame. Approve the easing itself in propertyDomains.animationTimingFunction and write it here.',
              );
            }
          }
          frames.push([
            at,
            frameDeclarations(own.frame, options).flatMap(([key, value]) =>
              value instanceof CompositeValue
                ? value.declarations
                : [[key, value]],
            ),
          ]);
        });
      }
      Object.assign(node, lowerKeyframes(frames, options));
    } else {
      if (
        kind.properties.includes(DECLARATION_SET_KEY) &&
        !isDefinitionRecord(node.body)
      ) {
        refuseBody(node, node.body);
      }
      if (
        !kind.properties.includes(DECLARATION_SET_KEY) &&
        !Array.isArray(node.body)
      ) {
        refuseBody(node, node.body);
      }
      const style = kind.properties.includes(DECLARATION_SET_KEY)
        ? node.body
        : { [kind.properties[0]]: node.body };
      validate({ resource: style });
    }
  }
  return rules;
}
