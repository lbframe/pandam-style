/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the conditional values of one definition (CE-03.3): the
 * checks and located diagnostics around `tokens/conditional.js`.
 */

import { Codes, PmsError } from '../../protocol/diagnostics';
import { isBaseCondition, MAX_CONDITIONS } from '../policy/condition-names';
import {
  conditionArms,
  MAX_BRANCHES,
  resolveArms,
} from '../tokens/conditional';
import {
  definitionWidthWarning,
  mixedWidthFinder,
  widthReaderOf,
} from '../policy/width-units';
import { definitionDiagnostic, valueSafetyDiagnostic } from './diagnostics';
import { refusedName } from './refusals';

const SHAPE_MESSAGES = {
  shape: 'A token declaration must contain a supported value or reference.',
  'no-default': 'A conditional token value needs a default arm.',
};
const BRANCH_MESSAGES = {
  unknown: 'A conditional token value uses an undeclared condition.',
  'condition-kind':
    'A token value depends only on @media and @supports conditions. A token is declared on the root and on theme elements, so a selector, a marker or a container query would not test the element that uses it. Use that condition in a style.',
  depth: `A conditional token value combines more than ${MAX_CONDITIONS} conditions.`,
  'branch-limit': `A conditional token value resolves to more than ${MAX_BRANCHES} branches.`,
  intersection: 'A conditional token value uses an invalid condition path.',
};

/**
 * `bind` reads the pending condition maps of a declaration table, `valueOf`
 * resolves a declaration. `theme` is null for the base tokens.
 */
export function tokenBranches({
  conditions,
  conditionTable,
  tokenReference,
  themeReference,
  isPublicToken,
  inspect,
  diagnostics,
}) {
  const armsOf = new Map();
  const interned = new Map();
  const widthWarnings = [];
  let findMixed = null;

  function refuse(theme, tokenId, path, reason, unsafe = null) {
    const token = tokenReference(tokenId);
    const isPublic = isPublicToken(tokenId);
    const last = path.at(-1)?.name;
    const site = {
      ...(isPublic && reason === 'unknown'
        ? { refused: refusedName('condition', last) }
        : {}),
      field: 'tokens',
      entity: theme == null ? token : themeReference(theme),
      token,
      // Only a declared condition of a public token is named.
      conditionPath: path.map(({ name, index }) =>
        isPublic && (isBaseCondition(name) || Object.hasOwn(conditions, name))
          ? name
          : { index },
      ),
    };
    const isShape = Object.hasOwn(SHAPE_MESSAGES, reason ?? '');
    diagnostics.push(
      unsafe != null
        ? valueSafetyDiagnostic(
            Codes.FORBIDDEN_VALUE,
            unsafe,
            'A token value cannot be serialized as safe CSS.',
            site,
          )
        : definitionDiagnostic({
            code: isShape ? Codes.FORBIDDEN_VALUE : Codes.UNKNOWN_CONDITION,
            rule: `definition.tokens.${isShape ? 'shape' : 'condition'}`,
            message: isShape
              ? SHAPE_MESSAGES[reason]
              : (BRANCH_MESSAGES[reason] ?? BRANCH_MESSAGES.intersection),
            reason,
            ...site,
          }),
    );
  }

  function bind(pending, declarations, theme) {
    if (pending.size === 0) return;
    const { conds, problems } = conditionTable();
    const start = diagnostics.length;
    const readWidth = widthReaderOf(conds);
    findMixed ??= { find: mixedWidthFinder(conds) };
    for (const [tokenId, input] of pending) {
      const arms = conditionArms(input, {
        readWidth,
        treeOf(name) {
          // A declared condition that is itself invalid is reported as such.
          if (Object.hasOwn(conditions, name) && problems.length > 0)
            throw new PmsError([...diagnostics, ...problems]);
          return Object.hasOwn(conds, name) ? conds[name].tree : null;
        },
        refuse: (reason, path) => refuse(theme, tokenId, path, reason),
      });
      for (const { value, path } of arms) {
        const unsafe = value == null ? null : inspect(value, 'value').unsafe;
        if (unsafe != null) refuse(theme, tokenId, path, null, unsafe);
      }
      const declared = arms.map(({ conditions: names, value, ref }) => ({
        conditions: names,
        value: value == null ? null : String(value),
        ref,
      }));
      const declaration = declarations[tokenId];
      if (declared.length === 1) {
        // One unconditional arm is an ordinary value or alias.
        declaration.value = declared[0].value;
        declaration.ref = declared[0].ref;
      } else {
        declaration.branches = declared;
        armsOf.set(declaration, arms);
        if (findMixed.find == null) continue;
        const token = tokenReference(tokenId);
        for (const pair of findMixed.find(
          arms.map(({ tree, conditions: names }) => ({ tree, names })),
        ))
          widthWarnings.push(
            definitionWidthWarning(
              pair,
              tokens[tokenId]?.visibility === 'public',
              {
                field: 'tokens',
                entity: theme == null ? token : themeReference(theme),
                token,
              },
            ),
          );
      }
    }
    pending.clear();
    if (diagnostics.length > start) throw new PmsError(diagnostics);
  }

  /** The value of a declaration; `resolve` gives the value of a reference. */
  function valueOf(declaration, resolve, theme, tokenId) {
    const arms = armsOf.get(declaration);
    if (arms === undefined)
      return declaration.ref == null
        ? declaration.value
        : resolve(declaration.ref);
    return resolveArms(
      arms,
      resolve,
      (reason, path) => {
        refuse(theme, tokenId, path, reason);
        throw new PmsError(diagnostics);
      },
      interned,
    );
  }

  return { bind, valueOf, widthWarnings };
}
