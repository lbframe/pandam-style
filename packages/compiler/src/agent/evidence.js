/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { sameRevisionIdentity } from '../protocol/identities.js';
import { validateSchema } from './schema.js';
import {
  DESIGN_SYSTEM_OUTPUT,
  REVISION_OUTPUT,
  arr,
  enumOf,
  int,
  nullable,
  obj,
  str,
} from './schemas.js';
import { snapshotRequest } from './snapshot.js';

const SHA256 = { type: 'string', format: 'sha256' };
const VERSION = str(64, { minLength: 1 });
const BINDING = obj({
  kind: enumOf([
    'compilation',
    'typecheck',
    'dom',
    'accessibility',
    'screenshot',
    'visual-comparison',
    'behavior',
  ]),
  revision: REVISION_OUTPUT,
  generation: nullable(
    obj({
      generationId: int(1),
      artifactDigest: { type: 'string', format: 'hex-digest' },
      artifactRevision: REVISION_OUTPUT,
      associationRevision: REVISION_OUTPUT,
      designSystem: DESIGN_SYSTEM_OUTPUT,
    }),
  ),
  inputDigest: nullable(SHA256),
  environment: nullable(
    obj({
      digest: SHA256,
      tools: arr(
        obj({ name: str(128, { minLength: 1 }), version: VERSION }),
        16,
      ),
      browser: nullable(
        obj({ product: str(64, { minLength: 1 }), version: VERSION }),
      ),
    }),
  ),
});

const REPORT = obj({
  status: enumOf([
    'completed',
    'failed',
    'incomplete',
    'unavailable',
    'denied',
  ]),
  exitCode: nullable(int(0)),
  verdict: nullable(enumOf(['pass', 'fail'])),
  limitations: arr(str(512, { minLength: 1 }), 8),
});

export const MAX_EVIDENCE_OUTPUT_BYTES = 4096;

function checkedSnapshot(schema, input) {
  const snapshot = snapshotRequest(input);
  return snapshot.ok && validateSchema(schema, snapshot.value) == null
    ? snapshot.value
    : null;
}

function readBinding(input) {
  const binding = checkedSnapshot(BINDING, input);
  if (binding == null) return null;
  const { revision, generation, environment } = binding;
  if (
    generation != null &&
    !sameRevisionIdentity(generation.associationRevision, revision)
  ) {
    return null;
  }
  if (environment != null) {
    const names = new Set(environment.tools.map(({ name }) => name));
    if (names.size === 0 || names.size !== environment.tools.length)
      return null;
  }
  return binding;
}

function captureOutput(output) {
  if (output == null) return null;
  if (!Buffer.isBuffer(output)) throw new TypeError('Expected evidence bytes.');
  return Object.freeze({
    bytes: output.length,
    truncated: output.length > MAX_EVIDENCE_OUTPUT_BYTES,
    base64: output.toString('base64', 0, MAX_EVIDENCE_OUTPUT_BYTES),
  });
}

/**
 * Records observations from an internal producer. The binding contains
 * already-observed identities. This function does not discover or attest them.
 * The report describes check completion independently of local log retention.
 */
export function createCheckEvidence(
  input,
  report,
  { stdout = null, stderr = null, artifact = null } = {},
) {
  const binding = readBinding(input);
  const result = checkedSnapshot(REPORT, report);
  if (binding == null || result == null) {
    throw new TypeError('Invalid check evidence metadata.');
  }
  return Object.freeze({
    binding,
    report: result,
    outputs: Object.freeze({
      stdout: captureOutput(stdout),
      stderr: captureOutput(stderr),
      artifact: captureOutput(artifact),
    }),
  });
}

function sameGeneration(left, right) {
  return (
    left.generationId === right.generationId &&
    left.artifactDigest === right.artifactDigest &&
    sameRevisionIdentity(left.artifactRevision, right.artifactRevision) &&
    left.designSystem.systemId === right.designSystem.systemId &&
    // Consult results redact this digest to null. That side is unknown, which
    // is not a difference; the assessment below refuses to match on it.
    (left.designSystem.registryDigest === right.designSystem.registryDigest ||
      left.designSystem.registryDigest == null ||
      right.designSystem.registryDigest == null)
  );
}

function sameEnvironment(left, right) {
  const versions = new Map(
    right.tools.map(({ name, version }) => [name, version]),
  );
  return (
    left.digest === right.digest &&
    left.browser?.product === right.browser?.product &&
    left.browser?.version === right.browser?.version &&
    left.tools.length === right.tools.length &&
    left.tools.every(({ name, version }) => versions.get(name) === version)
  );
}

/** Evaluates an in-memory record from createCheckEvidence for a current check. */
export function assessCheckEvidence(evidence, currentInput) {
  const current = readBinding(currentInput);
  if (current == null) {
    return { freshness: 'unverified', mismatches: [], measurement: null };
  }
  const { binding, report } = evidence;
  const mismatches = [];
  let unknown = [binding, current].some(
    ({ generation }) =>
      generation != null && generation.designSystem.registryDigest == null,
  );
  for (const [field, equal] of [
    ['kind', Object.is],
    ['revision', sameRevisionIdentity],
    ['generation', sameGeneration],
    ['inputDigest', Object.is],
    ['environment', sameEnvironment],
  ]) {
    if (binding[field] == null || current[field] == null) {
      unknown = true;
    } else if (!equal(binding[field], current[field])) {
      mismatches.push(field);
    }
  }
  const freshness =
    mismatches.length > 0 ? 'stale' : unknown ? 'unverified' : 'matching';
  const measured =
    freshness === 'matching' &&
    report.status === 'completed' &&
    report.verdict != null &&
    (report.verdict !== 'pass' ||
      report.exitCode === 0 ||
      report.exitCode === null);
  return {
    freshness,
    mismatches,
    measurement: measured
      ? { kind: binding.kind, verdict: report.verdict }
      : null,
  };
}
