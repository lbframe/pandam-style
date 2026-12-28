/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { types as utilTypes } from 'node:util';
import { AGENT_SESSION_HOOKS } from '../api/project.js';
import { sameRevisionIdentity } from '../protocol/identities.js';
import {
  CHECK_KINDS,
  assessCheckEvidence,
  boundLimitations,
  browserIdentityMissing,
  compareEvidenceGeneration,
  openCheckEvidenceCapture,
  readCheckBinding,
} from './evidence.js';
import { validateSchema } from './schema.js';
import { REVISION_OUTPUT, obj, str } from './schemas.js';
import { DEFAULT_REQUEST_LIMITS, snapshotRequest } from './snapshot.js';

const REQUEST = obj({
  checkId: str(64, { minLength: 1 }),
  revision: REVISION_OUTPUT,
});
/** The length of a limitation must not cost the report its verdict. */
const REPORT_LIMITS = Object.freeze({
  ...DEFAULT_REQUEST_LIMITS,
  maxRequestBytes: Infinity,
  maxStringBytes: Infinity,
  maxArrayItems: Infinity,
});
const TIMEOUT = Symbol('check-timeout');
const validId = (id) =>
  typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id);
const noMeasurement = () => ({
  freshness: 'unverified',
  mismatches: [],
  measurement: null,
});
const refuse = (status, reason) => Object.freeze({ status, reason });
function collected(evidence, assessment = noMeasurement()) {
  const { freshness, mismatches, measurement } = assessment;
  return Object.freeze({
    status: 'collected',
    evidence,
    assessment: Object.freeze({
      freshness,
      mismatches: Object.freeze(mismatches),
      measurement: measurement == null ? null : Object.freeze(measurement),
    }),
  });
}
const noVerdict = (status, limitation) => ({
  status,
  exitCode: null,
  verdict: null,
  limitations: [limitation],
});
/** Keeps what the check reported, without its verdict. */
const interrupted = (report, limitation) => ({
  ...report,
  status: 'incomplete',
  verdict: null,
  limitations: boundLimitations([limitation, ...report.limitations]),
});

/** The evidence record validates every other field and refuses the rest. */
function executorReport(input) {
  const report = snapshotRequest(input, REPORT_LIMITS);
  if (!report.ok) throw new TypeError('Expected a plain check report.');
  const limitations = report.value?.limitations;
  return Array.isArray(limitations) &&
    limitations.every((text) => typeof text === 'string')
    ? { ...report.value, limitations: boundLimitations(limitations) }
    : report.value;
}

function generationOf(snapshot) {
  const {
    generationId,
    artifactDigest,
    artifactRevision,
    associationRevision,
    designSystem,
  } = snapshot;
  return {
    generationId,
    artifactDigest,
    artifactRevision,
    associationRevision,
    designSystem,
  };
}

function observedBinding(
  base,
  snapshotId,
  checkId,
  observed,
  browserPending = false,
) {
  const input = snapshotRequest(observed);
  if (!input.ok || input.value?.snapshotId !== snapshotId) return null;
  const { inputDigest, environment } = input.value;
  const validated = readCheckBinding({ ...base, inputDigest, environment });
  if (validated?.inputDigest == null || validated.environment == null)
    return null;
  if (
    !browserPending &&
    browserIdentityMissing(base.kind, validated.environment)
  )
    return null;
  return {
    ...validated,
    inputDigest: createHash('sha256')
      .update('pandamstyle-application-check-v1\0')
      .update(JSON.stringify([checkId, snapshotId, inputDigest]))
      .digest('hex'),
  };
}

/** Completes an observation with the browser that only the run could see. */
const withBrowserOf = (observed, { environment }) =>
  observed == null || environment == null
    ? observed
    : {
        ...observed,
        environment: {
          ...observed.environment,
          browser: environment.browser,
        },
      };

async function projectMismatch(session, revision, generation = null) {
  let current;
  try {
    current = await session.current();
  } catch {
    return 'revision'; // Session closed while the check was in flight.
  }
  if (!sameRevisionIdentity(current.revision, revision)) return 'revision';
  if (generation == null) return null;
  if (
    !sameRevisionIdentity(current.generation?.associationRevision, revision) ||
    compareEvidenceGeneration(generation, current.generation) !== 'same'
  )
    return 'generation';
  return null;
}

/** Host-owned in-process entry. A request can select one declared ID only. */
export function createApplicationCheckCollector({
  session,
  checks = [],
  authorize,
  executor,
  timeoutMs = 30_000,
} = {}) {
  if (session?.[AGENT_SESSION_HOOKS] == null)
    throw new TypeError('Expected a compiler ProjectSession.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000)
    throw new TypeError('Check timeout must be between 1 and 120000 ms.');
  if (!Array.isArray(checks) || checks.length > 64)
    throw new TypeError('Expected at most 64 project-declared checks.');
  const declared = new Map();
  for (const { id, kind } of checks) {
    if (!validId(id) || !CHECK_KINDS.includes(kind) || declared.has(id))
      throw new TypeError(
        'Expected a unique check ID and a supported evidence kind.',
      );
    declared.set(id, Object.freeze({ id, kind }));
  }
  const observe = executor?.observe?.bind(executor);
  const run = executor?.run?.bind(executor);
  // Such an executor starts its browser with the check: only its run
  // observation has the browser, and the other two are completed with it.
  const browserPending = executor?.browserFrom === 'run';
  let busy = false;

  return Object.freeze({
    async collect(request) {
      const input = snapshotRequest(request);
      if (
        !input.ok ||
        validateSchema(REQUEST, input.value) != null ||
        !validId(input.value.checkId)
      )
        return refuse('unavailable', 'invalid-request');
      const { checkId, revision } = input.value;
      const check = declared.get(checkId);
      if (check == null) return refuse('unavailable', 'check-not-declared');
      if (observe == null || run == null)
        return refuse('unavailable', 'executor-not-configured');
      const allowed = () => {
        try {
          const decision = authorize?.(Object.freeze({ check, revision }));
          if (utilTypes.isPromise(decision)) decision.catch(() => {});
          return decision === true;
        } catch {
          return false;
        }
      };
      if (!allowed()) return refuse('denied', 'authorization-required');
      if (busy) return refuse('unavailable', 'collector-busy');
      busy = true;

      const controller = new AbortController();
      const { signal } = controller;
      const capture = openCheckEvidenceCapture();
      const expiresAt = performance.now() + timeoutMs;
      // The timer cannot fire while host code blocks the event loop.
      const expired = () => signal.aborted || performance.now() >= expiresAt;
      let base;
      let evidence;
      let timeoutReason = 'check-timeout';
      let timer;
      const deadline = new Promise((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), timeoutMs);
      });

      async function execute() {
        if (await projectMismatch(session, revision))
          return refuse('unavailable', 'stale-revision');
        if (expired()) return TIMEOUT;
        let pin;
        try {
          pin = await session.pinAcceptedSnapshot(revision, {
            owner: 'application-check',
          });
        } catch {
          return refuse('unavailable', 'accepted-snapshot-unavailable');
        }
        // The accepted snapshot is immutable. Release the retention slot
        // before calling any potentially slow host code.
        const { snapshot } = pin;
        try {
          await session.releaseAcceptedSnapshot(pin);
        } catch {
          return refuse('unavailable', 'accepted-snapshot-unavailable');
        }
        const generation = generationOf(snapshot);
        if (await projectMismatch(session, revision, generation))
          return refuse('unavailable', 'accepted-snapshot-stale');
        if (expired()) return TIMEOUT;
        if (!allowed()) return refuse('denied', 'authorization-required');

        base = {
          kind: check.kind,
          revision,
          generation,
          inputDigest: null,
          environment: null,
        };
        const context = Object.freeze({ check, snapshot, signal });
        const bindingOf = (observed) =>
          observedBinding(base, snapshot.snapshotId, checkId, observed);
        const observation = async () => {
          try {
            return observedBinding(
              base,
              snapshot.snapshotId,
              checkId,
              await observe(context),
              browserPending,
            );
          } catch {
            return null;
          }
        };
        timeoutReason = 'observation-timeout';
        let before = await observation();
        if (expired()) return TIMEOUT;
        timeoutReason = 'check-timeout';
        if (before == null)
          return refuse('unavailable', 'check-inputs-unverified');
        if (await projectMismatch(session, revision, generation))
          return refuse('unavailable', 'accepted-snapshot-stale');
        if (expired()) return TIMEOUT;
        if (!allowed()) return refuse('denied', 'authorization-required');

        timeoutReason = null; // From here on, output can exist.
        try {
          const result = await run(
            Object.freeze({ ...context, write: capture.write }),
          );
          capture.close();
          const binding = bindingOf(result.observation) ?? base;
          evidence = capture.record(binding, executorReport(result.report));
          if (
            evidence.report.verdict === 'pass' &&
            check.kind === 'screenshot' &&
            !evidence.outputs.artifact?.bytes
          ) {
            evidence = capture.record(
              binding,
              interrupted(
                evidence.report,
                'Screenshot bytes were not reported.',
              ),
            );
          }
        } catch {
          capture.close();
          evidence = capture.record(
            base,
            noVerdict(
              'failed',
              'Executor failed or returned an invalid report.',
            ),
          );
        }
        if (expired()) return TIMEOUT;
        if (!allowed()) return refuse('denied', 'authorization-required');
        let after = await observation();
        const mismatch = await projectMismatch(session, revision, generation);
        if (expired()) return TIMEOUT;
        if (!allowed()) return refuse('denied', 'authorization-required');
        if (browserPending) {
          before = withBrowserOf(before, evidence.binding);
          after = withBrowserOf(after, evidence.binding);
        }
        const first = assessCheckEvidence(evidence, before);
        const last = assessCheckEvidence(evidence, after);
        const observedChange = assessCheckEvidence(
          { binding: before, report: evidence.report },
          after,
        );
        const mismatches = [
          ...new Set([
            ...first.mismatches,
            ...last.mismatches,
            ...observedChange.mismatches,
            ...(mismatch ? [mismatch] : []),
          ]),
        ];
        if (mismatches.length > 0)
          return collected(evidence, {
            freshness: 'stale',
            mismatches,
            measurement: null,
          });
        return collected(
          evidence,
          first.freshness === 'matching' ? last : noMeasurement(),
        );
      }

      const pending = execute().finally(() => {
        busy = false;
      });
      try {
        const result = await Promise.race([pending, deadline]);
        if (result !== TIMEOUT) return result;
        capture.close();
        controller.abort();
        if (!allowed()) return refuse('denied', 'authorization-required');
        if (timeoutReason != null) return refuse('unavailable', timeoutReason);
        const limitation = 'Check collection timed out.';
        return collected(
          evidence == null
            ? capture.record(base, noVerdict('incomplete', limitation))
            : capture.record(
                evidence.binding,
                interrupted(evidence.report, limitation),
              ),
        );
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
