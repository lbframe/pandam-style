/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the summary of a verification run.
 *
 * `verify-pms.sh` runs this module once per run to write `summary.json`.
 * `join-groups.js` calls the same functions to judge the groups of a split CI
 * run, so both verdicts come from one implementation.
 */

'use strict';

const fs = require('fs');
const path = require('path');

// The counting and the verdict live in `tools/pms/test-counts.js`, with their
// own tests, because the defect this replaces was a REPORTING defect: the old
// parser read only `passed` and `total`, so a suite that failed to load
// contributed no tests, the total still looked plausible, and a delivery could
// quote a green number for a run that had not run the code. A parser with that
// much authority over the verdict needs its own test suite rather than being
// inlined in a heredoc.
//
// WHICH EVIDENCE A STEP OWES THE RUN lives in `tools/pms/step-contracts.js`,
// for the reason its header sets out: requiring Jest counts of `install` made
// `complete: true` unreachable for any normal run, and a verdict that can never
// be `verified` is not a verdict.
const { assessRun, parseJestCounts } = require('./test-counts');
const {
  STEP_CONTRACTS,
  assessStep,
  contractFor,
  evidenceFor,
} = require('./step-contracts');

/** The rows of a run directory's `steps.tsv`: [name, status, code, note]. */
function readStepTable(dir) {
  return fs
    .readFileSync(path.join(dir, 'steps.tsv'), 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => l.split('\t'));
}

/**
 * The summary document of a step table. `dirFor` names the run directory that
 * holds one step's log and artifact: `out` for a single run, the directory of
 * the step's group for a joined one.
 */
function summarizeRun({
  rows: recordedRows,
  out,
  commit,
  tree,
  dirty,
  baseRef,
  base,
  toolchain,
  dirFor = () => out,
}) {
  const rows = [...recordedRows];

  // A missing row is missing required work, even if every recorded row passed.
  // Keep the required population in the same table as its evidence contracts.
  const requiredStepOrder = Object.keys(STEP_CONTRACTS);
  const omittedRequiredSteps = [];
  for (const name of requiredStepOrder) {
    if (!rows.some(([recorded]) => recorded === name)) {
      omittedRequiredSteps.push(name);
      rows.push([
        name,
        'skipped',
        '-',
        'required step omitted from step table',
      ]);
    }
  }

  const steps = {};
  const skipped = [];
  const integrity = [];
  let failed = 0;
  for (const [name, status, code, note] of rows) {
    const dir = dirFor(name);
    const logPath = path.join(dir, `${name}.log`);
    // Counts are read ONLY for steps whose contract requires them. Parsing a
    // build log for `Tests:` would let a package whose output happens to contain
    // the word contribute numbers to a delivery's totals that nobody ran.
    const contract = contractFor(name);
    const requiresCounts = evidenceFor(contract?.kind)?.requiresCounts === true;
    let counts = null;
    if (requiresCounts && fs.existsSync(logPath)) {
      counts = parseJestCounts(fs.readFileSync(logPath, 'utf8'));
    }
    if (status === 'skipped') skipped.push(name);
    if (status === 'failed') failed++;
    // A step with no exit code records null, never 0. Reporting 0 is what
    // previously made an unexecuted step indistinguishable from a passing one.
    const exitCode = code === '-' ? null : Number(code);
    // The acceptance vocabulary, mapped explicitly rather than by coincidence.
    const acceptance =
      status === 'passed'
        ? 'passed'
        : status === 'failed'
          ? 'failed'
          : 'not_run';
    const verdict = assessStep({
      step: name,
      status,
      exitCode,
      counts,
      evidence: {
        // The acceptance vocabulary is RECORDED on the step, not cross-checked
        // here: `record_step` derives `status` from the exit code, so `acceptance`
        // is the same fact as `exitCode === 0` and a check between them cannot
        // fire. What catches a swallowed exit code is a test step's counts -
        // `EXIT_CODE_DISAGREES` - and only a test step has counts to disagree.
        artifactPresent:
          contract?.kind === 'artifact-check'
            ? fs.existsSync(
                path.join(dir, contract.artifact ?? 'artifacts/digests.txt'),
              ) &&
              fs.statSync(
                path.join(dir, contract.artifact ?? 'artifacts/digests.txt'),
              ).size > 0
            : undefined,
        artifactPath:
          contract?.kind === 'artifact-check'
            ? path.join(dir, contract.artifact ?? 'artifacts/digests.txt')
            : undefined,
      },
    });
    integrity.push(verdict);
    steps[name] = {
      kind: contract?.kind ?? null,
      status,
      exitCode,
      acceptance,
      note: note === '' ? null : note,
      // Six numbers, not three: tests and suites, each passed/failed/skipped.
      // A reader who is handed only a passed-test total can be misled by a suite
      // that contributed none, which is exactly how this defect happened.
      //
      // `null` for a step that runs no tests. That is a fact about the step, not a
      // gap in the report, and it is deliberately not `0` - a fabricated zero
      // would enter every total above as a real measurement.
      counts: verdict.counts == null ? null : { ...verdict.counts },
      // The step's own verdict, which can disagree with its status. A step that
      // the shell recorded as passed because the wrapper swallowed the exit code
      // is reported here as failed, and the disagreement is the finding.
      verification: verdict,
    };
  }
  const runIntegrity = assessRun(integrity);

  return {
    documentKind: 'pandamstyle-run-summary',
    testedCommit: commit,
    testedTree: tree,
    workingTree: dirty,
    // The base and the ref it was derived from travel together: a SHA without the
    // relation that produced it is not re-checkable by a reader.
    pandamstyleBatchBaseRef: baseRef,
    pandamstyleBatchBase: base,
    requiredStepCount: requiredStepOrder.length,
    requiredStepOrder,
    omittedRequiredSteps,
    outDir: out,
    toolchain,
    // A run with a skipped step is NOT a complete run. This flag exists so a
    // consumer of summary.json cannot read a partial run as a full one.
    //
    // `complete` is a conjunction of three SEPARATE claims, and a reader who
    // wants to know which one is false can look. A step can be reported as
    // `complete: false` because it never ran, because a suite failed to load, or
    // because the exit codes and the counts disagree - and those are different
    // defects with different fixes.
    //
    // It is not, and never was, a claim about ONE rule applied to every step. The
    // previous form of this line also required `assessRun` to have verified every
    // step against the Jest-count rule, which `install` and `build` can never
    // satisfy: so `complete: true` was unreachable for any run of this script, and
    // the flag that was supposed to be quotable was not. Each step is now
    // assessed against the evidence its own kind owes - see
    // `tools/pms/step-contracts.js` - and this conjunction is about the RUN.
    complete:
      skipped.length === 0 &&
      failed === 0 &&
      runIntegrity.verdict === 'verified',
    // The six numbers a delivery has to quote, and the verdict they imply. They
    // are at the TOP of the document because they are what gets quoted, and a
    // number that can be quoted without its verdict is the defect.
    verification: runIntegrity,
    // Every finding that kept a step from being verified, under one key. The name
    // says what it is: these are step-level integrity findings, and calling them
    // `suiteIntegrityFailures` described four steps that run no suites at all.
    stepIntegrityFindings: integrity
      .filter((s) => s.verdict !== 'verified')
      .flatMap((s) =>
        s.findings.map((f) => ({ step: s.step, kind: s.kind, ...f })),
      ),
    // Kept under the old name so a reader of the previous format finds the same
    // content. Two names for one array is a cost; a silent rename is worse.
    suiteIntegrityFailures: integrity
      .filter((s) => s.verdict !== 'verified')
      .flatMap((s) => s.findings.map((f) => ({ step: s.step, ...f }))),
    skippedSteps: skipped,
    failedSteps: Object.keys(steps).filter((n) => steps[n].status === 'failed'),
    steps,
  };
}

/** `summary.json` of one run directory, for `verify-pms.sh`. */
function main([out, commit, tree, dirty, baseRef, base]) {
  const env = JSON.parse(fs.readFileSync(path.join(out, 'env.json'), 'utf8'));
  const summary = summarizeRun({
    rows: readStepTable(out),
    out,
    commit,
    tree,
    dirty,
    baseRef,
    base,
    toolchain: env.toolchain,
  });
  fs.writeFileSync(
    path.join(out, 'summary.json'),
    JSON.stringify(summary, null, 2) + '\n',
  );
  console.log('summary written');
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { readStepTable, summarizeRun };
