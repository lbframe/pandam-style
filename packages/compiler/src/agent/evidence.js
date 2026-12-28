/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { types as utilTypes } from 'node:util';
import { sameRevisionIdentity } from '../protocol/identities.js';
import { stringBytes, validateSchema } from './schema.js';
import {
  BOUNDS,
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
export const CHECK_KINDS = Object.freeze([
  'compilation',
  'typecheck',
  'dom',
  'accessibility',
  'screenshot',
  'visual-comparison',
  'behavior',
]);
/**
 * A null browser states that the check used no browser. These kinds need one,
 * so for them it is a missing identity.
 */
const BROWSER_KINDS = new Set(['screenshot', 'visual-comparison']);
export const CHECK_BROWSER = nullable(
  obj({ product: str(64, { minLength: 1 }), version: VERSION }),
);
/**
 * Bindings come from the publication receipt or an accepted snapshot, where
 * every publication identity is known. Consult results redact some of them to
 * null: such a binding is recorded and never matches.
 */
const BINDING = obj({
  kind: enumOf(CHECK_KINDS),
  revision: REVISION_OUTPUT,
  generation: nullable(
    obj({
      generationId: nullable(int(1)),
      artifactDigest: nullable({ type: 'string', format: 'hex-digest' }),
      artifactRevision: nullable(REVISION_OUTPUT),
      associationRevision: nullable(REVISION_OUTPUT),
      designSystem: nullable(
        obj({
          systemId: nullable(str(BOUNDS.systemId)),
          registryDigest: nullable({ type: 'string', format: 'hex-digest' }),
        }),
      ),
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
      browser: CHECK_BROWSER,
    }),
  ),
});

const MAX_LIMITATIONS = 8;
const MAX_LIMITATION_BYTES = 512;
export const CHECK_STATUSES = Object.freeze([
  'completed',
  'failed',
  'incomplete',
  'unavailable',
  'denied',
]);
/** What a tool can say about itself. The host adds the exit code. */
export const CHECK_REPORT_CLAIM = {
  status: enumOf(CHECK_STATUSES),
  verdict: nullable(enumOf(['pass', 'fail'])),
  limitations: arr(
    str(MAX_LIMITATION_BYTES, { minLength: 1 }),
    MAX_LIMITATIONS,
  ),
};
const REPORT = obj({ ...CHECK_REPORT_CLAIM, exitCode: nullable(int(0)) });

export const MAX_EVIDENCE_OUTPUT_BYTES = 4096;

function checkedSnapshot(schema, input) {
  const snapshot = snapshotRequest(input);
  return snapshot.ok && validateSchema(schema, snapshot.value) == null
    ? snapshot.value
    : null;
}

export function readCheckBinding(input) {
  const binding = checkedSnapshot(BINDING, input);
  if (binding == null) return null;
  const { revision, generation, environment } = binding;
  if (
    generation?.associationRevision != null &&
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

function cutLimitation(text) {
  if (stringBytes(text) <= MAX_LIMITATION_BYTES) return text;
  const mark = '\u2026';
  let bytes = stringBytes(mark);
  let end = 0;
  for (const char of text) {
    bytes += stringBytes(char);
    if (bytes > MAX_LIMITATION_BYTES) break;
    end += char.length;
  }
  return text.slice(0, end) + mark;
}

/** Fits explanatory text to the report bounds and marks what it leaves out. */
export function boundLimitations(limitations) {
  const kept = limitations.filter((text) => text !== '');
  return (
    kept.length <= MAX_LIMITATIONS
      ? kept
      : [
          ...kept.slice(0, MAX_LIMITATIONS - 1),
          'Further limitations were omitted.',
        ]
  ).map(cutLimitation);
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
  return recordEvidence(input, report, {
    stdout: captureOutput(stdout),
    stderr: captureOutput(stderr),
    artifact: captureOutput(artifact),
  });
}

function recordEvidence(input, report, outputs) {
  const binding = readCheckBinding(input);
  const result = checkedSnapshot(REPORT, report);
  if (binding == null || result == null) {
    throw new TypeError('Invalid check evidence metadata.');
  }
  return Object.freeze({
    binding,
    report: result,
    outputs: Object.freeze(outputs),
  });
}

/** Bounded streaming capture, including output from an interrupted executor. */
export function openCheckEvidenceCapture() {
  let closed = false;
  const streams = new Map([
    ['stdout', null],
    ['stderr', null],
    ['artifact', null],
  ]);
  return {
    close() {
      closed = true;
    },
    write(channel, chunk) {
      if (closed) return;
      if (!streams.has(channel) || !utilTypes.isUint8Array(chunk))
        throw new TypeError('Expected evidence bytes for a known channel.');
      let output = streams.get(channel);
      if (output == null) {
        output = { bytes: 0, prefix: Buffer.alloc(MAX_EVIDENCE_OUTPUT_BYTES) };
        streams.set(channel, output);
      }
      if (output.bytes < MAX_EVIDENCE_OUTPUT_BYTES) {
        const length = Math.min(
          chunk.byteLength,
          MAX_EVIDENCE_OUTPUT_BYTES - output.bytes,
        );
        const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, length);
        bytes.copy(output.prefix, output.bytes);
      }
      output.bytes = Math.min(
        Number.MAX_SAFE_INTEGER,
        output.bytes + chunk.length,
      );
    },
    record(input, report) {
      return recordEvidence(
        input,
        report,
        Object.fromEntries(
          [...streams].map(([channel, output]) => [
            channel,
            output == null
              ? null
              : Object.freeze({
                  bytes: output.bytes,
                  truncated: output.bytes > MAX_EVIDENCE_OUTPUT_BYTES,
                  base64: output.prefix.toString('base64', 0, output.bytes),
                }),
          ]),
        ),
      );
    },
  };
}

export function browserIdentityMissing(kind, environment) {
  return BROWSER_KINDS.has(kind) && environment.browser == null;
}

/** Null on either side is unknown. A known difference decides over it. */
function compareIdentities(pairs) {
  let result = 'same';
  for (const [left, right, equal = Object.is] of pairs) {
    if (left == null || right == null) result = 'unknown';
    else if (!equal(left, right)) return 'different';
  }
  return result;
}

export function compareEvidenceGeneration(left, right) {
  return compareIdentities([
    [left.generationId, right.generationId],
    [left.artifactDigest, right.artifactDigest],
    [left.artifactRevision, right.artifactRevision, sameRevisionIdentity],
    // A binding's association is its revision, which is compared separately.
    [left.associationRevision, right.associationRevision, () => true],
    [left.designSystem?.systemId, right.designSystem?.systemId],
    [left.designSystem?.registryDigest, right.designSystem?.registryDigest],
  ]);
}

function compareEnvironment(left, right, kind) {
  const versions = new Map(
    right.tools.map(({ name, version }) => [name, version]),
  );
  if (
    left.digest !== right.digest ||
    left.tools.length !== right.tools.length ||
    left.tools.some(({ name, version }) => versions.get(name) !== version)
  )
    return 'different';
  if (left.browser == null || right.browser == null) {
    if (BROWSER_KINDS.has(kind)) return 'unknown';
    return left.browser === right.browser ? 'same' : 'different';
  }
  return left.browser.product === right.browser.product &&
    left.browser.version === right.browser.version
    ? 'same'
    : 'different';
}

/** Null for a record that createCheckEvidence cannot have produced. */
function readRecord(evidence) {
  try {
    const binding = readCheckBinding(evidence.binding);
    const report = checkedSnapshot(REPORT, evidence.report);
    return binding == null || report == null ? null : { binding, report };
  } catch {
    return null;
  }
}

/**
 * Evaluates an in-memory record from createCheckEvidence for a current check.
 * An unreadable record is unverified. Reading a record does not authenticate
 * where it came from.
 */
export function assessCheckEvidence(evidence, currentInput) {
  const current = readCheckBinding(currentInput);
  const record = readRecord(evidence);
  if (current == null || record == null) {
    return { freshness: 'unverified', mismatches: [], measurement: null };
  }
  const { binding, report } = record;
  const same = (equal) => (left, right) =>
    equal(left, right) ? 'same' : 'different';
  const mismatches = [];
  let unknown = false;
  for (const [field, compare] of [
    ['kind', same(Object.is)],
    ['revision', same(sameRevisionIdentity)],
    ['generation', compareEvidenceGeneration],
    ['inputDigest', same(Object.is)],
    ['environment', compareEnvironment],
  ]) {
    const result =
      binding[field] == null || current[field] == null
        ? 'unknown'
        : compare(binding[field], current[field], current.kind);
    if (result === 'different') mismatches.push(field);
    else if (result === 'unknown') unknown = true;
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
