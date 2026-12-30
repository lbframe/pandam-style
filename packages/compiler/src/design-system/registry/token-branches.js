/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the conditional values and the fallback lists of one
 * definition (CE-03.3, CE-07.3): the checks and located diagnostics around
 * `tokens/conditional.js` and `tokens/fallback.js`.
 */

import { Codes, PmsError } from '../../protocol/diagnostics';
import { isBaseCondition, MAX_CONDITIONS } from '../policy/condition-names';
import {
  conditionArms,
  MAX_BRANCHES,
  resolveArms,
} from '../tokens/conditional';
import { fallbackBranches, MAX_FALLBACKS } from '../tokens/fallback';
import { fallbackTestFinder } from '../policy/numeric-facts';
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
const FALLBACK_MESSAGES = {
  'fallback-count': `A list of fallback values holds 2 to ${MAX_FALLBACKS} values, the last one that the browser knows wins.`,
  'fallback-member':
    'A fallback value is a string or a number. A reference or a condition goes around the list, never into it.',
  'fallback-value':
    'No property of this category takes this fallback value, so the browser cannot be asked whether it knows it. A CSS-wide keyword and a font stack are refused too: every browser knows the first, and the second is already an ordered list.',
  'fallback-duplicate': 'A list of fallback values repeats a value.',
  // CE-09.1: a list of families that names a `fontFace` resource.
  'font-resource':
    'A list of font families names a font that is not a `fontFace` or a `variable` of `resources`.',
  'font-member':
    'A list of font families holds 1 to 16 entries: names of families as text, and ["$resource", "<font>"].',
  // CE-09.2: a page can lack the import that defines the variable.
  'font-fallback':
    'A variable of the host needs a family after it in the list, for a page without it.',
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
  fonts,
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
  let testOf = null;

  function refuse(theme, tokenId, path, reason, unsafe = null, member = null) {
    const token = tokenReference(tokenId);
    const isPublic = isPublicToken(tokenId);
    const last = path.at(-1)?.name;
    const site = {
      ...(isPublic && reason === 'unknown'
        ? { refused: refusedName('condition', last) }
        : isPublic && reason === 'font-resource'
          ? { refused: fonts.refused }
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
      ...(member == null ? {} : { componentPath: [member] }),
    };
    const isFallback = Object.hasOwn(FALLBACK_MESSAGES, reason ?? '');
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
            code:
              isShape || isFallback
                ? Codes.FORBIDDEN_VALUE
                : Codes.UNKNOWN_CONDITION,
            rule: `definition.tokens.${isShape ? 'shape' : isFallback ? 'fallback' : 'condition'}`,
            message:
              SHAPE_MESSAGES[reason] ??
              FALLBACK_MESSAGES[reason] ??
              BRANCH_MESSAGES[reason] ??
              BRANCH_MESSAGES.intersection,
            reason,
            ...site,
          }),
    );
  }

  /** The branches of a list of fallback values, undefined after a refusal. */
  function listTarget(list, category, refuseMember) {
    testOf ??= fallbackTestFinder(inspect);
    const branches = fallbackBranches(list, {
      inspect: (member) => inspect(member, 'value'),
      propertyFor: (text) => testOf(category, text),
      refuse: (reason, member, unsafe) => refuseMember(reason, unsafe, member),
    });
    return branches == null ? undefined : { branches };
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
      const declaration = declarations[tokenId];
      for (const arm of arms) {
        const { value, list, path } = arm;
        if (list != null && fonts.isFontList(declaration.category, list)) {
          arm.list = null;
          const [text, checked] = fonts.familiesOf(list, (reason, member) =>
            refuse(theme, tokenId, path, reason, null, member),
          );
          arm.value = text;
          const { unsafe } = inspect(checked, 'value');
          if (unsafe != null) refuse(theme, tokenId, path, null, unsafe);
          continue;
        }
        if (list != null) {
          arm.target = listTarget(list, declaration.category, (...facts) =>
            refuse(theme, tokenId, path, ...facts),
          );
          continue;
        }
        const unsafe = value == null ? null : inspect(value, 'value').unsafe;
        if (unsafe != null) refuse(theme, tokenId, path, null, unsafe);
      }
      const declared = arms.map(({ conditions: names, value, list, ref }) => ({
        conditions: names,
        value: value == null ? null : String(value),
        ref,
        ...(list == null ? {} : { fallbacks: list.map(String) }),
      }));
      if (declared.length === 1 && arms[0].list == null) {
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
            definitionWidthWarning(pair, isPublicToken(tokenId), {
              field: 'tokens',
              entity: theme == null ? token : themeReference(theme),
              token,
            }),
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
