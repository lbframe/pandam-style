/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the resources of CE-09.1 in one definition: the located
 * refusals around `policy/global-domains.js`, the fonts that a token names, and
 * what two resources cannot both say.
 */

import { createHash } from 'node:crypto';
import { CompositeValue } from '../../engine/atomic/preprocess-rules/CompositeValue';
import {
  LOGICAL_FLOAT_END_VAR,
  LOGICAL_FLOAT_START_VAR,
} from '../../engine/atomic/preprocess-rules/legacy-expand-shorthands';
import { defaultOptions } from '../../engine/ordering/defaults';
import { Codes } from '../../protocol/diagnostics';
import { isResourceReference } from '../policy/composite-forms';
import { conditionForm } from '../policy/conditions';
import { fontFamilyOf, hostVariableOf } from '../policy/global-domains';
import { refusedName, refusedValue } from './refusals';
import { resourceDefinitionError } from './resources';

export function refuseFault(node, { path, reason, value, hint }) {
  resourceDefinitionError(Codes.INVALID_RESOURCE, node, path, {
    reason,
    hint,
    ...(value === undefined ? {} : { refused: refusedValue(value) }),
  });
}

const HASH_LIMIT = 2 ** 32;

/** Whether the compiler can write a variable of this name: the prefix and a hash. */
function isCompilerVariable(name, prefix = defaultOptions.classNamePrefix) {
  if ([LOGICAL_FLOAT_START_VAR, LOGICAL_FLOAT_END_VAR].includes(name))
    return true;
  if (!name.startsWith(`--${prefix}`)) return false;
  const hash = name.slice(2 + prefix.length);
  const value = parseInt(hash, 36);
  return value >= 0 && value < HASH_LIMIT && value.toString(36) === hash;
}

const digest = (text) =>
  createHash('sha256').update(text).digest('hex').slice(0, 20);

/**
 * The CSS name of a counter (CE-06.2). Two counters are never one, so the name
 * comes from the place of the counter among those of the system, not from its
 * value. The stylesheet shows neither its name nor a digest of it.
 */
export const counterNameOf = (systemId, { place }) =>
  `pms-cn-${digest(JSON.stringify([systemId, place]))}`;

/**
 * The at-rules of a resource by key, `own`. `name` is the one that a style
 * uses: a digest of the text that the stylesheet shows, so equal resources
 * share a rule and the name says nothing of the resource.
 */
export function atRuleOf(node, kind, tools) {
  const { fault, blocks, family, loads, variable } = kind.atRule(
    node.body,
    tools,
  );
  if (fault != null) refuseFault(node, fault);
  if (variable != null && isCompilerVariable(variable, tools.classNamePrefix))
    refuseFault(node, {
      path: ['name'],
      reason: 'variable-reserved',
      value: variable,
      hint: 'The compiler can give this name to the variable of a token, which would then refer to itself. Take a name with another start, such as --font-brand.',
    });
  const rule = (ltr) => ({ ltr, rtl: null, priority: 0 });
  if (kind.ruleName != null) {
    const [text] = blocks;
    const name = `pms-cs-${digest(text)}`;
    return {
      name,
      own: { [name]: rule(`@${kind.ruleName} ${name}{${text}}`) },
    };
  }
  return {
    family,
    loads,
    own: Object.fromEntries(
      blocks.map((text) => [`pms-ff-${digest(text)}`, rule(text)]),
    ),
  };
}

const ownerOf = (node) =>
  node.visibility === 'private' ? 'a private resource' : `"${node.id}"`;

/** A browser joins the faces of one family, wherever they come from. */
export function uniqueFamilies() {
  const owners = new Map();
  return (node, family) => {
    const key = family.toLowerCase();
    const owner = owners.get(key);
    if (owner != null)
      resourceDefinitionError(Codes.INVALID_RESOURCE, node, ['family'], {
        reason: 'family-duplicate',
        refused: refusedValue(family),
        hint: `The family belongs to ${ownerOf(owner)}: put its faces in one resource.`,
      });
    owners.set(key, node);
  };
}

/** `[conditions, property]` of each declaration of a normalized style. */
function declarationsOf(style, conditions = []) {
  return Object.entries(style).flatMap(([key, value]) =>
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof CompositeValue)
      ? declarationsOf(value, [...conditions, key])
      : value === null
        ? []
        : [[conditions, key]],
  );
}

/**
 * Refuses a second value for one property of one element under one condition.
 * No order of a definition says which one would win.
 */
export function globalConflicts() {
  const owners = new Map();
  // Read only where one element has a property twice.
  const forms = new Map();
  const formOf = (conditions) => {
    if (conditions.length === 0) return '';
    const text = conditions.join('\n');
    if (!forms.has(text)) forms.set(text, conditionForm(conditions));
    return forms.get(text);
  };
  const ownerIn = (claims, node, conditions) =>
    claims.find(
      (claim) =>
        claim.node !== node && formOf(claim.conditions) === formOf(conditions),
    )?.node;
  return (node, elements, style) => {
    for (const [conditions, property] of declarationsOf(style)) {
      if (!owners.has(property)) owners.set(property, new Map());
      const byElement = owners.get(property);
      for (const element of elements) {
        const claims = byElement.get(element) ?? [];
        const owner = ownerIn(claims, node, conditions);
        if (owner != null)
          resourceDefinitionError(
            Codes.INVALID_RESOURCE,
            node,
            ['style', property],
            {
              reason: 'global-conflict',
              property,
              refused: refusedValue(element),
              hint: `This element already has ${property} under the same condition from ${ownerOf(owner)}. Leave it in one of them.`,
            },
          );
        byElement.set(element, [...claims, { node, conditions }]);
      }
    }
  };
}

const MAX_FAMILIES = 16;

/**
 * The fonts of a definition, as its tokens name them. The resources themselves
 * are checked later, with the others: here only the family is read.
 */
export function fontFinder(resources, isPrivate) {
  const used = new Set();
  const finder = { used, isFontList, familiesOf, refused: undefined };

  function isFontList(category, list) {
    return (
      category === 'fontFamilies' &&
      (isResourceReference(list) || list.some(isResourceReference))
    );
  }

  // A font, or a variable of the host that holds one (CE-09.2).
  const fontAt = (name) =>
    typeof name === 'string' &&
    resources != null &&
    Object.hasOwn(resources, name) &&
    ['fontFace', 'variable'].includes(resources[name]?.kind)
      ? resources[name]
      : null;

  function familyOf(reference) {
    if (reference.length !== 2) return null;
    const seen = new Set();
    let name = reference[1];
    for (let font = fontAt(name); font != null; font = fontAt(name)) {
      if (seen.has(name)) return null;
      seen.add(name);
      if (!isResourceReference(font.value)) {
        // The resource is refused with its own place when this has a fault.
        if (font.kind === 'variable') {
          const { variable = '--none' } = hostVariableOf(font.value);
          return { variable };
        }
        used.add(name);
        return fontFamilyOf(font.value).family ?? 'serif';
      }
      name = font.value[1];
    }
    return null;
  }

  /** `[text, checked]`: `checked` has no variable, for the check of a value. */
  function familiesOf(list, refuse) {
    const members = isResourceReference(list) ? [list] : Array.from(list);
    if (members.length > MAX_FAMILIES) refuse('font-member', null);
    const families = members.map((member, index) => {
      if (typeof member === 'string' && member.trim() !== '')
        return member.trim();
      if (!isResourceReference(member)) {
        refuse('font-member', index);
        return '';
      }
      const family = familyOf(member);
      if (family == null) {
        finder.refused =
          typeof member[1] === 'string'
            ? refusedName('resource', member[1], isPrivate(member[1]))
            : refusedValue(member);
        refuse('font-resource', index);
      }
      return family ?? '';
    });
    const isText = (family) => typeof family === 'string';
    const checked = families.filter(isText).join(', ');
    // A page without the import of its font takes the next family. Without a
    // fallback the whole declaration would be invalid.
    const text = families.map((family, index) => {
      if (isText(family)) return family;
      const next = families.slice(index + 1).find(isText);
      if (next === undefined) refuse('font-fallback', index);
      return `var(${family.variable}, ${next})`;
    });
    return [text.join(', '), checked];
  }

  return finder;
}
