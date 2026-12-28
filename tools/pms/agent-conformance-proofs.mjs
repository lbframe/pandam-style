/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  OPERATIONS,
  READ_ONLY_EFFECTS,
  SHARED_REFUSALS,
} from './agent-conformance-operations.mjs';
import { PROOFS } from './agent-conformance-requirements.mjs';

/**
 * What the proof matrix says of a proof, and how it is judged.
 *
 * A proof is `{suite, path}`, the tests of a suite below a path of titles,
 * `{step}`, a verification step of `step-contracts.js`, or `{gate}`, entries that
 * the removal gate observed in the packed archives, once it is closed. The `static` CI job
 * checks that each one exists. The verdict needs the results of the other jobs,
 * so `agent-conformance-verdict.mjs` takes it in the final job, where nothing is
 * installed: this module has no dependency.
 */
const OPERATIONS_FILE = 'tools/pms/agent-conformance-operations.mjs';
const REQUIREMENTS_FILE = 'tools/pms/agent-conformance-requirements.mjs';
/** Where the proofs of a row are named. */
const fileOf = (id) =>
  id.startsWith('operation:') ? OPERATIONS_FILE : REQUIREMENTS_FILE;

export const proofName = ({ suite, path, step, gate }) =>
  gate
    ? ['removal gate', gate.join(', ')].filter(Boolean).join(': ')
    : step
      ? `step ${step}`
      : [suite, ...path].join(' > ');

const refusalName = (of, reason) => `${of} ${reason}`;
const effectName = ({ kind, detail, grant }) =>
  [kind, detail, grant && `with ${grant}`].filter(Boolean).join(' ');

const expand = (entries) =>
  entries.flatMap(({ checks, ...entry }) =>
    Object.entries(checks).flatMap(([of, reasons]) =>
      reasons
        .split(' ')
        .map((reason) => ({ name: refusalName(of, reason), ...entry })),
    ),
  );
const withOperation = (proofs, operation) =>
  proofs.map((proof) => ({
    ...proof,
    path: proof.path.map((title) =>
      title.replaceAll('{operation}', () => operation),
    ),
  }));

/**
 * The proofs and the gaps of one implemented operation. Whatever the registry
 * declares, and the parity of the transports, is either proved or a recorded gap: anything else is a problem that
 * names the operation, and so is an entry for something not declared.
 */
export function operationProofs(contract, table = OPERATIONS) {
  const { name } = contract;
  const entry = table[name];
  if (entry == null)
    return {
      proofs: [],
      problems: [
        `operation:${name} is implemented and has no entry in ${OPERATIONS_FILE}`,
      ],
    };
  const problems = [];
  const proofs = [];
  const missing = [];
  const judge = (kind, declared, known, gaps) => {
    for (const item of declared) {
      const found = known.filter((candidate) => candidate.name === item);
      const open = gaps.includes(item);
      if (found.length > 0 === open)
        problems.push(
          `operation:${name} declares the ${kind} ${item}: ` +
            (open
              ? 'it has a proof and is recorded as a gap'
              : `name a test that checks it, or record the gap, in ${OPERATIONS_FILE}`),
        );
      for (const candidate of found) proofs.push(...candidate.proofs);
    }
    for (const item of [...known.map((candidate) => candidate.name), ...gaps])
      if (!declared.includes(item))
        problems.push(
          `operation:${name} does not declare the ${kind} ${item} of ${OPERATIONS_FILE}`,
        );
    if (gaps.length > 0) missing.push(`${kind}: ${gaps.join('; ')}`);
  };

  if (entry.success?.length > 0) proofs.push(...entry.success);
  else missing.push('success');

  const refusals = contract.errors.flatMap(({ outcome, code, reasons }) =>
    reasons.map((reason) =>
      refusalName([outcome, code].filter(Boolean).join(' '), reason),
    ),
  );
  const own = expand(entry.refusals ?? []);
  const gaps = expand([{ checks: entry.gaps ?? {} }]).map((gap) => gap.name);
  const shared = expand(SHARED_REFUSALS).filter(
    (candidate) =>
      refusals.includes(candidate.name) &&
      !(candidate.except ?? []).includes(name) &&
      (candidate.only?.includes(name) ?? true) &&
      !own.some((mine) => mine.name === candidate.name),
  );
  judge('refusal', [...new Set(refusals)], [...own, ...shared], gaps);

  const effects = contract.effects.map(effectName);
  judge(
    'effect',
    effects,
    [
      ...(entry.effects ?? []).flatMap(({ of, proofs: tests }) =>
        of.map((effect) => ({ name: effect, proofs: tests })),
      ),
      ...(entry.readOnly
        ? effects.map((effect) => ({
            name: effect,
            // An effect that the shared test does not cover stays unproved.
            proofs: READ_ONLY_EFFECTS.of.includes(effect)
              ? READ_ONLY_EFFECTS.proofs
              : null,
          }))
        : []),
    ].filter((candidate) => candidate.proofs != null),
    entry.effectGaps ?? [],
  );

  if (missing.length > 0 && !entry.why)
    problems.push(
      `operation:${name} has a gap: say in \`why\` what stops a test, in ${OPERATIONS_FILE}`,
    );

  // Parity is no part of the contract, so the table has to answer for it.
  const { transport = [], transportGap } = entry;
  if (transport.length > 0 === Boolean(transportGap))
    problems.push(
      `operation:${name}: name the tests of its transport parity, or record the gap, in ${OPERATIONS_FILE}`,
    );
  proofs.push(...transport);

  const unique = new Map(
    withOperation(proofs, name).map((proof) => [proofName(proof), proof]),
  );
  const open = [
    ...(missing.length > 0
      ? [
          `No test of this operation is named for ${missing.join(' | ')}.`,
          entry.why,
        ]
      : []),
    transportGap,
  ].filter(Boolean);
  return {
    proofs: [...unique.values()],
    ...(open.length > 0 && { missing: open.join(' ') }),
    problems,
  };
}

/** Rows whose own proofs this command runs are left as they are. */
const OPEN = new Set(['proof-required', 'external-evidence-unavailable']);

/**
 * Attaches to each open row its proofs, its unsupported reason or its gap.
 * `awaiting-results` means that the mapping is complete and that the verdict is
 * still to be taken from the results of the other jobs.
 */
export function attachProofs(rows, contracts, table = PROOFS) {
  const problems = [];
  const attached = rows.map((row) => {
    if (row.status === 'planned')
      return {
        ...row,
        missing:
          'The registry only plans this operation: nothing implements it.',
      };
    if (!OPEN.has(row.status)) return row;
    const operation = contracts.find(
      ({ name, status }) =>
        status === 'implemented' && row.id === `operation:${name}`,
    );
    const { problems: found = [], ...entry } =
      operation == null ? (table[row.id] ?? {}) : operationProofs(operation);
    problems.push(...found);
    const { proofs = [], missing, unsupported } = entry;
    if (unsupported) {
      if (proofs.length > 0 || missing)
        problems.push(`${row.id}: unsupported, with a proof or a gap`);
      return { ...row, status: 'unsupported', unsupported };
    }
    if (row.status === 'external-evidence-unavailable' && proofs.length === 0) {
      if (!(missing ?? row.missing))
        problems.push(`${row.id}: open, and nothing says what is missing`);
      return { ...row, missing: missing ?? row.missing };
    }
    if (proofs.length === 0 && !missing && found.length === 0)
      problems.push(`${row.id}: open, and nothing says what is missing`);
    return {
      ...row,
      status: missing ? 'proof-required' : 'awaiting-results',
      proofs,
      ...(missing && { missing }),
    };
  });
  for (const id of Object.keys(table))
    if (!rows.some((row) => row.id === id && OPEN.has(row.status)))
      problems.push(`${id}: mapped, but it is no open row of the matrix`);
  return { rows: attached, problems };
}

/**
 * Checks early that each proof names something that exists. `titlesOf` gives
 * the titles in the source of a suite, or null when no recorded run has it. A
 * title that the source computes is checked only by the verdict. `observed` has
 * the entries of the surface inventory that the removal gate reads in an archive.
 */
export function mappingProblems(rows, { titlesOf, steps, observed }) {
  return rows.flatMap(({ id, proofs = [] }) => {
    const problem = (text) => `${id}: ${text}: edit ${fileOf(id)}`;
    return proofs.flatMap((proof) => {
      if (proof.step)
        return steps.includes(proof.step)
          ? []
          : [problem(`there is no step ${proof.step}`)];
      if (proof.gate)
        return proof.gate
          .filter((entry) => !observed.includes(entry))
          .map((entry) =>
            problem(`the removal gate observes no entry ${entry}`),
          );
      const titles = titlesOf(proof.suite);
      if (titles == null)
        return [problem(`no recorded run has the suite ${proof.suite}`)];
      if (proof.path.length === 0)
        return [problem(`name the tests of ${proof.suite}`)];
      return proof.path
        .filter(
          (title) =>
            id !== `operation:${title}` &&
            !titles.some((pattern) => pattern.test(title)),
        )
        .map((title) => problem(`${proof.suite} has no title "${title}"`));
    });
  });
}

/**
 * What `removal-gate.json` proves for this commit and inventory: its rows by
 * entry, or the reason why it proves nothing. The step that writes it can pass
 * or fail for other reasons, so the gate is read here.
 */
export function readGate(report, { testedCommit, inventorySha256 }) {
  if (report?.documentKind !== 'pandamstyle-removal-gate-v1')
    return { problem: 'absent' };
  if (report.testedCommit !== testedCommit)
    return { problem: `of another commit, ${report.testedCommit}` };
  if (report.inventory?.sha256 !== inventorySha256)
    return { problem: 'of another surface inventory' };
  if (report.gate !== 'closed' || report.failures?.length !== 0)
    return {
      problem: `open: ${report.failures?.[0] ?? 'no list of failures'}`,
    };
  return { rows: new Map(report.rows.map((row) => [row.id, row])) };
}

/** The verdict on one proof, from the results of this commit only. */
export function judgeProof(
  proof,
  { suites, steps, gate = { problem: 'absent' } },
) {
  const name = proofName(proof);
  if (proof.gate) {
    if (gate.problem) return { problem: `the removal gate is ${gate.problem}` };
    // A test that the gate names is not a test that it ran.
    const bad = proof.gate.find(
      (entry) => gate.rows.get(entry)?.result !== 'passed',
    );
    return bad
      ? {
          problem: `the removal gate says ${gate.rows.get(bad)?.result ?? 'nothing'} of ${bad}`,
        }
      : { evidence: { gate: 'closed', entries: proof.gate } };
  }
  if (proof.step) {
    const verdict = steps[proof.step]?.verification?.verdict;
    return verdict === 'verified'
      ? { evidence: { step: proof.step, verdict } }
      : { problem: `${name} is ${verdict ?? 'absent'}` };
  }
  const tests = (suites.get(proof.suite) ?? []).filter(({ path }) =>
    proof.path.every((title, index) => path[index] === title),
  );
  if (tests.length === 0) return { problem: `no result of ${name}` };
  const bad = tests.find(({ status }) => status !== 'passed');
  if (bad)
    return {
      problem: `${bad.status}: ${[proof.suite, ...bad.path].join(' > ')}`,
    };
  return {
    evidence: {
      suite: proof.suite,
      path: proof.path,
      testsPassed: tests.length,
    },
  };
}

/**
 * The rows with their verdict. A row is `passed` only when each of its proofs
 * passed and it has no gap. A named proof that did not pass is a problem even
 * when the row has a gap: the row says that this part is proved.
 */
export function judgeRows(rows, results) {
  const problems = [];
  const judged = rows.map((row) => {
    const { proofs, ...rest } = row;
    if (row.status === 'passed') {
      if (!row.evidence) problems.push(`${row.id}: passed without a result`);
      return row;
    }
    if (proofs == null) return row;
    const verdicts = proofs.map((proof) => judgeProof(proof, results));
    const failed = verdicts.flatMap(({ problem }) => problem ?? []);
    problems.push(...failed.map((problem) => `${row.id}: ${problem}`));
    const evidence = verdicts.flatMap((verdict) => verdict.evidence ?? []);
    if (failed.length > 0) return { ...rest, status: 'failed', failed };
    if (evidence.length === 0 && !row.missing) {
      problems.push(`${row.id}: awaits a result without a proof`);
      return { ...rest, status: 'failed', failed: ['no proof'] };
    }
    return row.missing
      ? { ...rest, status: 'proof-required', partialEvidence: evidence }
      : { ...rest, status: 'passed', evidence };
  });
  return { rows: judged, problems };
}

/** The number of rows of each status. */
export function countByStatus(rows) {
  const counts = {};
  for (const { status } of rows) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
}
