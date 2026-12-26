/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Every reason that an agent can read about a check (AG-09.2 §3). */
export const CHECK_REASONS = Object.freeze([
  'check-not-declared',
  'checks-not-configured',
  'check-busy',
  'stale-revision',
  'accepted-snapshot-unavailable',
  'check-inputs-unverified',
  'check-deadline',
  'cancelled',
  'revoked',
  'tool-missing',
  'tool-start-failed',
  'tool-terminated',
  'report-missing',
  'report-invalid',
  'artifact-missing',
  'report-not-completed',
  'contradictory-report',
  'no-verdict',
  'stale-generation',
  'stale-inputs',
  'stale-environment',
  'evidence-unverified',
  'check-failed',
]);

const UNAVAILABLE = {
  // The ID has another form than a declared one can have.
  'invalid-request': 'check-not-declared',
  'accepted-snapshot-stale': 'stale-generation',
  'observation-timeout': 'check-deadline',
  'check-timeout': 'check-deadline',
};
// The first one that applies wins: a new revision explains the others. `kind`
// is not here, because a request reads the kind of its own declaration.
const STALE = {
  revision: 'stale-revision',
  generation: 'stale-generation',
  inputDigest: 'stale-inputs',
  environment: 'stale-environment',
};

const outputOf = (output) =>
  output == null
    ? null
    : { bytes: output.bytes, truncated: output.truncated === true };
const NO_OUTPUTS = Object.freeze({
  stdout: null,
  stderr: null,
  artifact: null,
});

/** A check that did not start, or that gives nothing back. */
export function withoutEvidence({ checkId, kind = null, reason }) {
  return {
    checkId,
    kind,
    status: reason === 'revoked' ? 'denied' : 'unavailable',
    reason,
    verdict: null,
    freshness: 'unverified',
    exitCode: null,
    identities: null,
    outputs: NO_OUTPUTS,
  };
}

function reasonOf({
  report,
  freshness,
  mismatches,
  verdict,
  ended,
  noArtifact,
}) {
  if (ended != null) return ended;
  if (freshness === 'stale')
    return STALE[
      Object.keys(STALE).find((identity) => mismatches.includes(identity))
    ];
  if (noArtifact) return 'artifact-missing';
  if (report.status !== 'completed')
    return report.verdict == null
      ? 'report-not-completed'
      : 'contradictory-report';
  if (report.verdict === 'pass' && report.exitCode !== 0)
    return 'contradictory-report';
  if (report.verdict == null) return 'no-verdict';
  if (freshness !== 'matching' || verdict == null) return 'evidence-unverified';
  return verdict === 'pass' ? null : 'check-failed';
}

/**
 * What an agent reads of a collected check. Each field is a closed value, an
 * identity or a number: no byte, no text of the tool and no name that the tool
 * chose. `ended` is the reason of a run that the host ended or could not read.
 *
 * `verdict` is the measurement of the collector. A pass also needs exit code 0
 * here: this projection always comes from a process.
 */
export function projectCheckResult({ checkId, kind, result, ended = null }) {
  if (result.status === 'denied')
    return withoutEvidence({ checkId, kind, reason: 'revoked' });
  if (result.status === 'unavailable')
    return withoutEvidence({
      checkId,
      kind,
      reason: ended ?? UNAVAILABLE[result.reason] ?? result.reason,
    });
  const { evidence, assessment } = result;
  const { binding, report, outputs } = evidence;
  const { freshness, mismatches, measurement } = assessment;
  const reason = reasonOf({
    report,
    freshness,
    mismatches,
    verdict: measurement?.verdict ?? null,
    ended,
    noArtifact:
      kind === 'screenshot' &&
      report.status === 'incomplete' &&
      report.exitCode === 0 &&
      report.verdict == null &&
      !outputs.artifact?.bytes,
  });
  const { environment } = binding;
  return {
    checkId,
    kind,
    status: report.status,
    reason,
    verdict:
      reason == null ? 'pass' : reason === 'check-failed' ? 'fail' : null,
    freshness,
    exitCode: report.exitCode,
    identities: {
      revision: binding.revision,
      generationId: binding.generation.generationId,
      inputDigest: binding.inputDigest,
      environmentDigest: environment?.digest ?? null,
      browser:
        environment == null
          ? null
          : environment.browser == null
            ? 'none'
            : 'used',
    },
    outputs: {
      stdout: outputOf(outputs.stdout),
      stderr: outputOf(outputs.stderr),
      artifact: outputOf(outputs.artifact),
    },
  };
}
