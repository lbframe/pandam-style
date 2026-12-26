/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { parse } from '@babel/parser';
import { Codes } from '../../protocol/diagnostics.js';
import { recordInfo } from '../../protocol/canonical-json.js';
import { isLogicalPath } from '../../project/candidate/base.js';
import { authorsDesignSystem } from '../../project/candidate/definition-source.js';
import { hashCandidateBytes } from '../../project/candidate/identity.js';
import { MAX_REPAIR_SOURCE_BYTES } from './edits.js';
import { repairBaseline } from './comparison.js';
import { prepareRepairProposal } from './simulation.js';

export const MAX_PROPOSALS = 8;
const VARIANT_FIX = 'use-declared-variant-value';

function refused(reason, step) {
  return { status: 'refused', reason, next: [{ step }], proposals: [] };
}

function variantLiteral(source, record) {
  let program;
  try {
    program = parse(source, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript'],
    }).program;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError)
      return null;
    throw error;
  }

  const { identity, context } = record;
  const matches = [];
  for (const statement of program.body) {
    const declaration =
      statement.type === 'ExportNamedDeclaration'
        ? statement.declaration
        : statement;
    if (
      declaration?.type !== 'VariableDeclaration' ||
      !['const', 'let'].includes(declaration.kind)
    ) {
      continue;
    }
    for (const { id, init } of declaration.declarations) {
      if (id.type !== 'Identifier' || init?.type !== 'CallExpression') continue;
      // Resolve the recipe-axis anchor in the exact analysed bytes. The
      // argument position corroborates the structural match.
      const { sha256 } = recordInfo([
        1,
        identity.scope,
        record.role,
        'structural',
        ['recipe', id.name, context.axis],
      ]);
      if (sha256 === identity.site) matches.push(init);
    }
  }
  if (matches.length !== 1) return null;
  const { arguments: args } = matches[0];
  const selection = args[0];
  if (
    args.length !== 1 ||
    selection.type !== 'ObjectExpression' ||
    selection.loc.start.line !== record.source.line ||
    selection.loc.start.column + 1 !== record.source.column ||
    selection.properties.some(
      (prop) =>
        prop.type !== 'ObjectProperty' ||
        prop.computed ||
        !['Identifier', 'StringLiteral'].includes(prop.key.type),
    )
  ) {
    return null;
  }
  const axis = selection.properties.filter(
    ({ key }) => (key.name ?? key.value) === context.axis,
  );
  const literal = axis[0]?.value;
  return axis.length === 1 &&
    literal?.type === 'StringLiteral' &&
    literal.value === context.value
    ? literal
    : null;
}

const refusalOfKind = new Map([
  ['empty-domain', 'empty-domain'],
  ['requires-compiler-capability', 'requires-compiler-capability'],
]);

/**
 * Why the compiler proposes nothing for this record, or null when it has the
 * one repair class that it supports. Every answer is a closed identifier.
 */
export function unsupportedRepair(record) {
  const { role, relations = [], fixes = [], cause } = record;
  if (relations.some(({ kind }) => kind === 'caused-by'))
    return {
      status: 'consequence',
      reason: 'consequence-of-another-diagnostic',
    };
  // Some records name no role, such as an unresolved import of a page.
  if (role === 'design-system')
    return { status: 'unsupported', reason: 'requires-design-system-role' };
  const valid = fixes.filter(
    ({ applicability, candidates }) =>
      applicability === 'valid-choice' && candidates?.domain?.list === 'fix',
  );
  if (valid.length === 0 && cause?.confidence === 'ambiguous')
    return { status: 'ambiguous', reason: 'cause-ambiguous' };
  if (
    role === 'page' &&
    record.code === Codes.INVALID_VARIANT_VALUE &&
    valid.some(({ kind }) => kind === VARIANT_FIX)
  )
    return null;
  // The other sites are not recorded. A condition key is one example: nothing
  // states whether it belongs to a value map or to a block.
  const [fix] = fixes;
  return {
    status: 'unsupported',
    reason:
      valid.length > 0
        ? 'no-operation-for-fix'
        : fix == null
          ? 'no-validated-fix'
          : fix.applicability === 'placeholder'
            ? 'fix-is-placeholder'
            : (refusalOfKind.get(fix.unavailable) ?? 'cause-unknown'),
  };
}

/** Private compiler adapter. The caller supplies source bytes, while the
 * Project Service supplies the current diagnostic and candidate base. */
export async function prepareDiagnosticRepairProposals(
  hooks,
  { revision, index, source },
) {
  if (!Number.isSafeInteger(index) || index < 0)
    return refused('index-out-of-range', 'inspect-diagnostic');

  const { value } = await hooks.document(revision, {
    candidateLimit: MAX_PROPOSALS,
  });
  const { document } = value;
  const record = document.diagnostics[index];
  if (record == null)
    return refused('index-out-of-range', 'inspect-diagnostic');
  const refusal = refusalBeforeBase(record);
  if (refusal != null) return refusal;
  // Capture against the revision checked by document(). The owner rejects
  // staleness during capture and candidate.create rechecks it at simulation.
  const base = await hooks.candidateBase(document.revision);
  return proposalsOf({ document, base, index, readSource: () => source });
}

function refusalBeforeBase(record) {
  if (unsupportedRepair(record) != null)
    return refused('no-validated-fix', 'inspect-diagnostic');
  const { identity } = record;
  const { file } = record.source;
  if (
    identity?.anchor !== 'structural' ||
    identity.scope?.kind !== 'file' ||
    identity.scope.file !== file ||
    identity.sourceDigest == null ||
    !isLogicalPath(file)
  ) {
    return refused('no-safe-anchor', 'inspect-source');
  }
  return null;
}

/**
 * The proposals of one diagnostic, from a document and a base of the same
 * revision. `readSource` returns the text of a covered file.
 */
export function proposalsOf({ document, base, index, readSource }) {
  const record = document.diagnostics[index];
  const refusal = refusalBeforeBase(record);
  if (refusal != null) return refusal;
  const fix = record.fixes.find(
    ({ kind, applicability }) =>
      kind === VARIANT_FIX && applicability === 'valid-choice',
  );
  const { identity } = record;
  const { file } = record.source;
  if (
    !Object.hasOwn(base.sources, file) ||
    Object.hasOwn(base.hostSourceOverlays, file)
  ) {
    return refused('source-out-of-scope', 'inspect-source');
  }
  const source = readSource(file);
  if (
    typeof source !== 'string' ||
    Buffer.byteLength(source) > MAX_REPAIR_SOURCE_BYTES
  ) {
    return refused('invalid-source-size', 'inspect-source');
  }
  if (
    base.sources[file] !== identity.sourceDigest ||
    hashCandidateBytes(source) !== identity.sourceDigest
  ) {
    return refused('source-changed', 'refresh-diagnostics');
  }
  if (authorsDesignSystem(source, base.designSystem.systemId))
    return refused('definition-source', 'request-extension');
  const literal = variantLiteral(source, record);
  if (literal == null) return refused('no-safe-anchor', 'inspect-source');

  const choices = new Set(
    record.candidates.slice(0, MAX_PROPOSALS).map(({ value }) => value),
  );
  const baseline = repairBaseline(document, index);
  const proposals = [];
  for (const value of choices) {
    if (typeof value !== 'string') continue;
    const proposal = prepareRepairProposal(
      base,
      {
        file,
        source,
        role: record.role,
        requests: [
          {
            kind: fix.kind,
            revision: base.revision,
            applicability: fix.applicability,
            value,
            site: {
              file,
              kind: 'variant-value',
              sourceDigest: identity.sourceDigest,
              via: 'direct',
              node: {
                start: literal.start,
                end: literal.end,
                type: literal.type,
              },
            },
          },
        ],
      },
      baseline,
    );
    if (proposal.status === 'prepared') proposals.push({ value, proposal });
  }
  if (proposals.length === 0) return refused('no-safe-edit', 'inspect-source');
  return {
    status: 'prepared',
    diagnosticId: identity.id,
    proposals,
    total: fix.candidates.total,
    truncated: fix.candidates.truncated,
    next: record.next,
  };
}
