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

// Each lot's exit criteria stay open until the complete proof is reviewed.
// The rows below them identify narrower checks and the missing delivery evidence.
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

export const LOCAL_CHECKS = [
  {
    id: 'AG-01-registry',
    scope:
      'Registry rules and closed schemas, generated declarations, and protocol.operations detail parity.',
    suite: 'agent-registry-test.js',
  },
  {
    id: 'AG-01-protocol',
    scope:
      'Exercised compiler envelope outcomes including stale-revision refusal, JSON round-trip, host grant denial and non-echo of malformed input.',
    suite: 'agent-protocol-test.js',
  },
  {
    id: 'AG-01-consult-effects',
    scope:
      'Compiler host consultations in compact and detail views preserve source, output and tickets and do not load config.',
    suite: 'agent-protocol-test.js',
  },
  {
    id: 'AG-01-audit-effects',
    scope:
      'Fixture audit read, compute and materialize effects, including revision-bound receipts and refusal without writes.',
    suite: 'agent-audit-test.js',
  },
  {
    id: 'AG-01-revision',
    scope:
      'Compiler check identities across valid, invalid and rebuilt revisions.',
    suite: 'agent-freshness-test.js',
  },
];

export const WORKFLOWS = [
  'discovery',
  'composition-usage',
  'composition-states',
  'composition-themes',
  'composition-slots',
  'composition-variants',
  'repair',
  'installation',
  'audit',
  'migration',
  'extension',
  'measurement',
  'recovery',
  'concurrent-work',
];

// The ten cells include both in-process owner modes and both workspace modes.
export const HOST_MODES = [
  'vite-development',
  'vite-production',
  'rsbuild-development',
  'rsbuild-production',
  'next-webpack-development',
  'next-webpack-production',
  'next-turbopack-semantic-dev',
  'next-turbopack-strict',
  'standalone',
  'ownerless',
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
