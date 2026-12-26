/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { capabilityDenial } from '../capabilities.js';
import { createApplicationCheckCollector } from '../checks.js';
import { declareApplicationChecks } from './declaration.js';
import { createCheckExecutor } from './executor.js';
import { projectCheckResult, withoutEvidence } from './projection.js';

// How long an answer waits for processes that were killed. The owner stays
// busy for as long as they live.
const SETTLE_MS = 5000;

/**
 * The declared checks of one owner (AG-09.2). The declarations are host
 * configuration. A request selects one by its ID, and this module starts one
 * check at a time. Only `onEvidence`, which is host code, gets the evidence.
 */
export function createDeclaredChecks({
  session,
  rootDir,
  key,
  checks,
  onEvidence,
}) {
  const declared = new Map(
    declareApplicationChecks(checks).map((check) => [check.id, check]),
  );
  const secret = randomBytes(32);
  const closing = new AbortController();
  // The last run of each check, for measurement.collect: closed fields only.
  const runs = new Map();
  let active = null;

  async function run({ checkId, revision }, { capability, signal }) {
    if (declared.size === 0)
      return withoutEvidence({ checkId, reason: 'checks-not-configured' });
    const declaration = declared.get(checkId);
    if (declaration == null)
      return withoutEvidence({ checkId, reason: 'check-not-declared' });
    const { kind, timeoutMs } = declaration;
    const authorize = () =>
      !closing.signal.aborted &&
      capabilityDenial(capability, key, 'run-checks') == null;
    if (!authorize())
      return withoutEvidence({ checkId, kind, reason: 'revoked' });
    if (active != null)
      return withoutEvidence({ checkId, kind, reason: 'check-busy' });

    const started = performance.now();
    const requestSignal = AbortSignal.any(
      signal == null ? [closing.signal] : [closing.signal, signal],
    );
    const executor = createCheckExecutor({
      declaration,
      rootDir,
      secret,
      signal: requestSignal,
    });
    const collecting = createApplicationCheckCollector({
      session,
      checks: [{ id: checkId, kind }],
      authorize,
      executor,
      timeoutMs,
    }).collect({ checkId, revision });
    const turn = collecting
      .then(
        () => executor.settled(),
        () => executor.settled(),
      )
      .finally(() => {
        active = null;
      });
    active = turn;
    const result = await collecting;
    const elapsedUs = Math.round((performance.now() - started) * 1000);
    await settle(turn);
    if (closing.signal.aborted)
      return withoutEvidence({ checkId, kind, reason: 'revoked' });
    if (result.status === 'collected') report(checkId, result);
    const projected = projectCheckResult({
      checkId,
      kind,
      result,
      ended: executor.ended(),
    });
    runs.set(checkId, {
      checkId,
      kind,
      verdict: projected.verdict,
      reason: projected.reason,
      revision,
      generationId: projected.identities?.generationId ?? null,
      elapsedUs,
    });
    return projected;
  }

  // The host's own code gets the record. The agent never learns of its errors.
  function report(checkId, { evidence, assessment }) {
    try {
      Promise.resolve(
        onEvidence?.(Object.freeze({ checkId, evidence, assessment })),
      ).catch(() => {});
    } catch {
      // As above.
    }
  }

  const settle = (turn) =>
    Promise.race([turn, delay(SETTLE_MS, undefined, { ref: false })]);

  return Object.freeze({
    list: () => [...declared.values()].map(({ id, kind }) => ({ id, kind })),
    run,
    runs: () => [...runs.values()],
    /** Ends the running check, and waits for its processes. */
    async close() {
      closing.abort();
      if (active != null) await settle(active);
    },
  });
}
