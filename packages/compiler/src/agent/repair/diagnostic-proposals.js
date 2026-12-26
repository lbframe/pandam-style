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
import { MAX_REPAIR_SOURCE_BYTES, siteKindOf } from './edits.js';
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

const isValidChoice = ({ applicability, candidates }) =>
  applicability === 'valid-choice' && candidates?.domain?.list === 'fix';

/** The validated fix that edits the node recorded by the producer. */
function fixOf({ code, fixes = [] }, site) {
  return fixes.find(
    (fix) =>
      isValidChoice(fix) &&
      (site == null
        ? code === Codes.INVALID_VARIANT_VALUE && fix.kind === VARIANT_FIX
        : siteKindOf(fix.kind) === site.kind),
  );
}

/**
 * Why the compiler proposes nothing for this record, or null when one of its
 * fixes is an operation on a known site. Every answer is a closed identifier.
 */
export function unsupportedRepair(record, site) {
  const { role, relations = [], fixes = [], cause } = record;
  if (relations.some(({ kind }) => kind === 'caused-by'))
    return {
      status: 'consequence',
      reason: 'consequence-of-another-diagnostic',
    };
  // Some records name no role, such as an unresolved import of a page.
  if (role === 'design-system')
    return { status: 'unsupported', reason: 'requires-design-system-role' };
  const valid = fixes.filter(isValidChoice);
  if (valid.length === 0 && cause?.confidence === 'ambiguous')
    return { status: 'ambiguous', reason: 'cause-ambiguous' };
  if (role === 'page' && fixOf(record, site) != null) return null;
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

function refusalBeforeBase(record, site) {
  if (unsupportedRepair(record, site) != null)
    return refused('no-validated-fix', 'inspect-diagnostic');
  const { identity } = record;
  const { file } = record.source;
  if (
    // The evidence of a repair follows its target across the edit, and only a
    // structural anchor can: a repair without one would never be kept.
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
 * revision. `readSource` returns the text of a covered file. `site` is the
 * node that the producer recorded with the diagnostic, if it recorded one.
 */
export function proposalsOf({ document, base, index, site, readSource }) {
  const record = document.diagnostics[index];
  const refusal = refusalBeforeBase(record, site);
  if (refusal != null) return refusal;
  const fix = fixOf(record, site);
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
  let recorded = site;
  if (recorded == null) {
    const literal = variantLiteral(source, record);
    if (literal == null) return refused('no-safe-anchor', 'inspect-source');
    const { start, end, type } = literal;
    recorded = {
      kind: 'variant-value',
      via: 'direct',
      node: { start, end, type },
    };
  }

  const choices = new Set(
    record.candidates.slice(0, MAX_PROPOSALS).map(({ value }) => value),
  );
  const baseline = repairBaseline(document, index);
  const proposals = [];
  for (const value of choices) {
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
            site: { ...recorded, file, sourceDigest: identity.sourceDigest },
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
    choiceKind: recorded.kind,
    proposals,
    total: fix.candidates.total,
    // A choice that has no edit here is missing from the list too.
    truncated: fix.candidates.truncated || proposals.length < choices.size,
    next: record.next,
  };
}
