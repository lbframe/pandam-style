/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { sameRevisionIdentity } from '../../protocol/identities.js';

const measured = (value, origin) => ({
  status: 'measured',
  value,
  reason: null,
  ...origin,
});
const unmeasured = (reason, origin) => ({
  status: 'unmeasured',
  value: null,
  reason,
  ...origin,
});
const microseconds = (ms) => Math.max(0, Math.round(ms * 1000));

// Each metric gives its names, and each name has a value or a reason.
const METRICS = {
  'compiler-cost': ({ timings, at }) => {
    const origin = { unit: 'us', source: 'session-clock', ...at };
    const durations = [
      ['analysis', timings?.incrementalAnalysisMs, 'not-recorded'],
      ['to-diagnostics', timings?.agent_edit_to_diagnostics_ms, 'not-recorded'],
      [
        'to-publication',
        timings?.agent_edit_to_generation_committed_ms,
        'not-published',
      ],
    ];
    return durations.map(([name, ms, reason]) => ({
      name,
      ...(ms == null
        ? unmeasured(timings == null ? 'not-validated' : reason, origin)
        : measured(microseconds(ms), origin)),
    }));
  },
  'tool-cost': ({ checks, at }) => {
    const origin = { unit: 'us', source: 'checks.run', ...at };
    return [
      {
        name: 'declared-checks',
        ...(checks.reason == null
          ? measured(
              checks.current.reduce((sum, { elapsedUs }) => sum + elapsedUs, 0),
              origin,
            )
          : unmeasured(checks.reason, origin)),
      },
    ];
  },
  'artifact-size': ({ publication, at }) => {
    const origin = {
      unit: 'bytes',
      source: 'last-publication',
      revision: publication?.revision ?? at.revision,
      generationId: publication?.generationId ?? null,
    };
    // A browser gets the stylesheet and the modules. The size of the others can
    // follow a private declaration.
    const sizeOf = (kind) => {
      const files = publication?.byKind?.[kind];
      return files == null
        ? unmeasured(
            publication == null ? 'not-published' : 'not-recorded',
            origin,
          )
        : measured(files.bytesWritten + files.bytesReused, origin);
    };
    return [
      ...['css', 'js'].map((name) => ({ name, ...sizeOf(name) })),
      ...['types', 'metadata'].map((name) => ({
        name,
        ...unmeasured('private-evidence', origin),
      })),
    ];
  },
  diagnostics: ({ diagnostics, at }) => {
    const origin = { unit: 'count', source: 'validation', ...at };
    return ['errors', 'warnings'].map((name) => ({
      name,
      ...(diagnostics == null
        ? unmeasured('not-validated', origin)
        : measured(diagnostics[name], origin)),
    }));
  },
  gaps: ({ plan, at }) => {
    const origin = {
      unit: 'count',
      source: 'migration.plan',
      ...at,
      ...(plan == null ? {} : { revision: plan.revision }),
    };
    return ['declarations', 'files'].map((name) => ({
      name,
      ...(plan == null
        ? unmeasured('no-migration-plan', origin)
        : measured(plan[name], origin)),
    }));
  },
};

// The runs that speak for this revision and for what is published now.
function checksOf(ctx, rev, publication) {
  if (!ctx.grants.includes('run-checks'))
    return { reason: 'missing-grant', current: [] };
  const runs = ctx.binding.declaredChecks.runs();
  const current = runs.filter(
    ({ revision, generationId }) =>
      sameRevisionIdentity(revision, rev) &&
      (generationId == null || generationId === publication?.generationId),
  );
  if (current.length > 0) return { reason: null, current };
  return {
    reason: runs.length === 0 ? 'no-check-evidence' : 'stale-check-evidence',
    current,
  };
}

/**
 * `measurement.collect`: what the owner knows already, value by value. It runs
 * nothing. The verdicts about the application are apart from the compiler's.
 */
export async function measurementCollect(ctx) {
  const { rev, metrics } = ctx.input;
  const { identities, value } = await ctx.hooks.measurements(
    rev,
    ctx.beforeStart,
  );
  const { revision } = identities;
  const checks = checksOf(ctx, revision, value.publication);
  const facts = {
    ...value,
    checks,
    plan: ctx.binding.candidateScope.migration.lastPlan(),
    at: { revision, generationId: null },
  };
  const spoken = checks.current.filter(({ verdict }) => verdict != null);
  return {
    identities,
    result: {
      measurements: Object.keys(METRICS)
        .filter((metric) => metrics.includes(metric))
        .flatMap((metric) =>
          METRICS[metric](facts).map((entry) => ({ metric, ...entry })),
        ),
      application: {
        status: spoken.length > 0 ? 'measured' : 'unmeasured',
        reason:
          spoken.length > 0 ? null : (checks.reason ?? 'no-check-verdict'),
        source: 'checks.run',
        revision,
        checks: checks.current.map(
          ({ checkId, kind, verdict, reason, generationId }) => ({
            checkId,
            kind,
            verdict,
            reason,
            generationId,
          }),
        ),
      },
    },
  };
}
