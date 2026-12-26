/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const PLAN = 'docs/architecture/agentic-optimizations-plan.md';
// The reviewed plan linked by AG-12.1 (#34). Reconcile the rows before repinning.
export const PLAN_SHA256 =
  '25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d';

/**
 * What the matrix adds to the plan and to the compiler registry. The registry
 * gives every operation row and the plan every requirement row, so neither is
 * listed here. LOTS, WORKFLOWS and HOST_MODES name what the plan enumerates in
 * prose; `agent-conformance.mjs` refuses a list that misses, doubles or adds a
 * term of the plan.
 *
 * Each lot's exit criteria stay open until the complete proof is reviewed. The
 * rows below them identify narrower checks and the missing delivery evidence.
 */
export const LOTS = [
  [
    'AG-00',
    'Reproducible frozen reference, budgets and qualification thresholds.',
  ],
  ['AG-01', 'Complete operation outcome, effect and transport contracts.'],
  ['AG-02', 'Client parity and the owner lifecycle in every supported mode.'],
  [
    'AG-03',
    'Compiler-derived vocabulary metadata, provenance and compatibility.',
  ],
  ['AG-04', 'Scoped search relevance, explanations and coverage limits.'],
  ['AG-05', 'Task context, paging, deltas and measured context budgets.'],
  ['AG-06', 'Actionable diagnostics, causal traces and bounded reports.'],
  [
    'AG-07',
    'Isolated repair candidates, source changes and publication proofs.',
  ],
  ['AG-08', 'Extension authority and request-to-publication workflow.'],
  ['AG-09', 'Traceable usage, impact and application verification receipts.'],
  ['AG-10', 'Integrated session lifecycle, replay, concurrency and recovery.'],
  ['AG-11', 'Independent workflows using the distributed resources.'],
  ['AG-12', 'Exact release candidate qualification and delivery.'],
  ['AG-13', 'Disposition of every distributed surface, including migration.'],
];

// `describes` names the blocks of the suite that check the scope. Each must have
// run and passed: the other tests of the suite do not prove the row.
export const LOCAL_CHECKS = [
  {
    id: 'AG-01-registry',
    scope:
      'Registry rules and closed schemas, generated declarations, and protocol.operations detail parity.',
    suite: 'agent-registry-test.js',
    describes: [
      'AG-01.1 registry load-time rules (AC1, I12)',
      'AG-01.1 every registered entry (table, AC1)',
      'AG-01.1 schema subset (D2)',
      'AG-01.1 schema-generation parity',
    ],
  },
  {
    id: 'AG-01-protocol',
    scope:
      'Exercised compiler envelope outcomes including stale-revision refusal, JSON round-trip, host grant denial and non-echo of malformed input.',
    suite: 'agent-protocol-test.js',
    describes: [
      'AG-01.1 malformed input (T7)',
      'AG-01.1 capabilities (AC3, T1, T2)',
      'AG-01.1 outcomes (§3.6)',
      'AG-01.1 one meaning across entry points (AC5)',
      'AG-01.1 declared error contracts (fault-injection matrix, AC1)',
    ],
  },
  {
    id: 'AG-01-consult-effects',
    scope:
      'Compiler host consultations in compact and detail views preserve source, output and tickets and do not load config.',
    suite: 'agent-protocol-test.js',
    describes: ['AG-01.1 consultations have no effect (AC4, I3, F1)'],
  },
  {
    id: 'AG-01-audit-effects',
    scope:
      'Fixture audit read, compute and materialize effects, including revision-bound receipts and refusal without writes.',
    suite: 'agent-audit-test.js',
    describes: [
      'AC1: read and compute preserve the revision, validation, tickets, outputs and publication intent',
      'AC3: materialization requires mutation authority and produces a traceable receipt',
    ],
  },
  {
    id: 'AG-01-revision',
    scope:
      'Compiler check identities across valid, invalid and rebuilt revisions.',
    suite: 'agent-freshness-test.js',
    describes: [
      'AG-01.1 identities are never invented (AC2, I4)',
      'AG-01.1 design-system freshness (I9)',
    ],
  },
];

// [workflow, ...the plan's terms for it, in AG-00 and AG-11].
export const WORKFLOWS = [
  ['discovery', 'découverte'],
  ['composition-usage', 'composition', 'usage'],
  ['composition-states', 'états'],
  ['composition-themes', 'thèmes'],
  ['composition-slots', 'slots'],
  ['composition-variants', 'variants'],
  ['repair', 'réparation'],
  ['installation', 'installation'],
  ['audit', 'audit'],
  ['migration', 'migration'],
  ['extension', 'changement de design system', 'extension'],
  ['measurement', 'mesure'],
  ['recovery', 'reprise'],
  ['concurrent-work', 'concurrence'],
];

// [mode, the plan's cell for it in AG-02]. The ten cells include both
// in-process owner modes and both workspace modes.
export const HOST_MODES = [
  ['vite-development', 'Vite, développement'],
  ['vite-production', 'Vite, production'],
  ['rsbuild-development', 'Rsbuild, développement'],
  ['rsbuild-production', 'Rsbuild, production'],
  ['next-webpack-development', 'Next webpack, développement'],
  ['next-webpack-production', 'Next webpack, production'],
  ['next-turbopack-semantic-dev', 'Next Turbopack, développement semantic-dev'],
  ['next-turbopack-strict', 'Next Turbopack, production strict'],
  ['standalone', 'mode autonome'],
  ['ownerless', 'Sans propriétaire'],
];

export const EXTERNAL_EVIDENCE = [
  {
    id: 'AG-10.1-integrated-recovery',
    issue: 29,
    requiredEvidence:
      'Same-revision attached and standalone replay, cancel, expiry, concurrent edits, bounded resources and source/artifact crash recovery.',
  },
  {
    id: 'AG-11.2-distributed-workflows',
    issue: 31,
    requiredEvidence:
      'Clean installation with pinned resource hashes, links, commands and examples, plus independent trials of every distributed workflow.',
  },
  {
    id: 'AG-13.3-packed-closure',
    issue: 33,
    requiredEvidence:
      'Complete inventory disposition with replacement and migration coverage, source and packed-file, export, dependency and clean-install observations.',
  },
  {
    id: 'AG-02-transport-parity',
    requiredEvidence:
      'SDK, CLI and MCP outcomes, privacy and capability parity for the same project revision.',
  },
  {
    id: 'AG-12-csp-runtime',
    requiredEvidence:
      'Static CSS under style-src self, no runtime style injection and existing precompiled consumers verified.',
  },
  {
    id: 'AG-12-provider-evaluation',
    requiredEvidence:
      'Separate approved runs with pinned models, budgets, raw results, reserved-task separation and frozen AG-00 thresholds.',
  },
  {
    id: 'AG-12-final-review',
    requiredEvidence:
      'Independent review of significant lots and of the exact candidate with no unresolved blocking findings.',
  },
  {
    id: 'AG-12-final-qualification',
    requiredEvidence:
      'Final tarball digests, clean installs, exports, dependencies, supported modes, changelog, migration and protocol/ABI checks bound to the reviewed candidate.',
  },
];
