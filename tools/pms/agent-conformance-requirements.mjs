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

/**
 * Checks that #34 asks for by name and that no plan row holds alone. Their
 * results come from the other jobs, as those of every row in PROOFS.
 */
export const JOINED_CHECKS = [
  {
    id: 'AG-01-stale-state',
    requiredEvidence:
      'A revision, a session, a plan, a context and an evidence that are no longer current are refused by name.',
  },
  {
    id: 'AG-03-privacy',
    requiredEvidence:
      'A private entity and an absent one give the same answers, and no private name or value leaves the owner.',
  },
  {
    id: 'AG-12-provider-free',
    requiredEvidence:
      'The compiler suites of run-compiler-tests.js and the node suites of verify-dx-runtime.mjs run without the credential of a provider and without a connection that leaves the machine. The tooling, semantic oracle and webpack owner suites do not run under that guard.',
  },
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

const compiler = (suite, ...path) => ({
  suite: `packages/compiler/__tests__/pandamstyle/${suite}`,
  path,
});
const vite = (suite, ...path) => ({
  suite: `packages/vite/test/${suite}`,
  path,
});
const rsbuild = (suite, ...path) => ({
  suite: `packages/rsbuild/test/${suite}`,
  path,
});
const webpack = (title) => ({
  suite: 'packages/next/test/webpack-owner.test.js',
  path: ['direct Next webpack owner', title],
});
const trial = (workflow) => ({
  suite: 'tools/agent/trials.test.mjs',
  path: ['trials', `trial ${workflow}`],
});
const step = (name) => ({ step: name });

const LOT_REVIEW =
  'The exit criteria of a lot also need its independent review, recorded with AG-12-final-review (#37).';
/** The whole removal gate is closed, and it observed these entries packed. */
const gate = (...entries) => ({ gate: entries });

const ALIAS =
  'The gate does not see a text written through an alias of `console` or `process.stderr`.';
const NAMED_TESTS =
  'The gate only finds the tests that 46 entries name: it does not run them.';
const RELEASE = 'The tarballs of the release do not exist yet (#36).';

/**
 * The proofs of the open rows, by row. A row with `missing` stays open: its
 * proofs are only a part of what it asks. A row passes when it has no `missing`
 * and each of its proofs passed for the same commit. Read a test before naming
 * it here: it has to check what the row says.
 *
 * The operations are in `agent-conformance-operations.mjs`, by contract.
 */
export const PROOFS = {
  'AG-00': {
    missing:
      'The frozen reference, its thresholds and the reserved tasks are checked by the `static` and `agentic-corpus` jobs, which record no result by test. Meeting the thresholds needs the provider evaluation (#35).',
  },
  'AG-01': {
    proofs: [
      compiler(
        'agent-registry-test.js',
        'AG-01.1 every registered entry (table, AC1)',
      ),
      compiler(
        'agent-mcp-test.js',
        'one conformance table through the SDK, the CLI and MCP',
      ),
      compiler(
        'agent-audit-test.js',
        'AC1: read and compute preserve the revision, validation, tickets, outputs and publication intent',
      ),
    ],
    missing: `Some declared refusals have no test: see the open operation rows. ${LOT_REVIEW}`,
  },
  'AG-02': {
    missing: `The open mode rows of Next: a stale descriptor and a reconnection are not tested for each. ${LOT_REVIEW}`,
  },
  'AG-03': {
    proofs: [
      compiler(
        'metadata-roundtrip-test.js',
        'AC1: every supported position round-trips its declared metadata',
      ),
      compiler(
        'metadata-privacy-test.js',
        'AC3: private entities and their metadata stay out of consumer outputs',
      ),
      compiler(
        'definition-fingerprints-test.js',
        'the compilation fingerprint omits only supported metadata occurrences',
      ),
    ],
    missing: LOT_REVIEW,
  },
  'AG-04': {
    proofs: [
      compiler(
        'agent-discovery-relevance-test.js',
        'checks manifest, judgments, fixtures and lexical epoch before reporting a synthetic result',
      ),
      compiler(
        'agent-discovery-test.js',
        'lexical OR, best-hit costs, whole-name equality and tie order are deterministic',
      ),
    ],
    missing: `Relevance on the reserved queries: their evaluation runs only where the private manifest is given, and the CI does not have it. ${LOT_REVIEW}`,
  },
  'AG-05': {
    proofs: [
      compiler(
        'agent-context-test.js',
        'budget boundaries, withheld progress and essential receipt are independent of page offset',
      ),
      compiler(
        'agent-context-state-test.js',
        'an owner, audience or project change, a clear and a restart expire cursors and fence old handles',
      ),
    ],
    missing: `A measured drop of the context cost with the same success needs the provider evaluation (#35). ${LOT_REVIEW}`,
  },
  'AG-06': {
    proofs: [
      compiler('diagnostic-contracts-test.js', 'exhaustiveness'),
      compiler(
        'agent-paging-test.js',
        'AG-06.1 diagnostic availability and verdict under projection',
      ),
      compiler(
        'agent-protocol-test.js',
        'AG-01.1 outcomes (§3.6)',
        'a truncated compact window never hides an error past it (T8)',
      ),
    ],
    missing: LOT_REVIEW,
  },
  'AG-07': {
    proofs: [
      compiler(
        'repair-apply-operation-test.js',
        'writes the checked bytes once, then answers with the revision, its verdict and the generation',
      ),
      compiler(
        'repair-apply-operation-test.js',
        'an edit that comes while the checks run stays, in the target and in another file',
      ),
    ],
    missing: LOT_REVIEW,
  },
  'AG-08': {
    proofs: [
      compiler(
        'extend-apply-operation-test.js',
        'A: no missing grant, copied grant or copied identity checks or applies an extension',
      ),
      compiler(
        'extend-apply-operation-test.js',
        'B: request, proposal, check, publication and delta complete with linked identities',
      ),
    ],
    missing: LOT_REVIEW,
  },
  'AG-09': {
    proofs: [
      compiler(
        'semantic-projections-test.js',
        'impact from the current compiler analysis',
      ),
      compiler(
        'declared-checks-test.js',
        'evidence does not cover a later source, generation, input or environment',
      ),
      compiler(
        'declared-checks-test.js',
        'a compiled revision proves no behavior: only the check of a kind does',
      ),
    ],
    missing: LOT_REVIEW,
  },
  'AG-10': {
    proofs: [
      compiler(
        'agent-crash-recovery-test.js',
        'cut before any change on disk, an apply is known to the next owner, and is never done twice',
      ),
      compiler(
        'agent-long-run-test.js',
        'a long session on a large project keeps its bounds',
      ),
    ],
    missing: LOT_REVIEW,
  },
  'AG-11': {
    missing: `The runs of independent agents are external: see AG-11.2-distributed-workflows. ${LOT_REVIEW}`,
  },
  'AG-12': {
    missing:
      'The evaluation with models (#35), the qualification of the release tarballs (#36) and the final review (#37).',
  },
  'AG-13': {
    proofs: [gate()],
    missing: `${ALIAS} ${NAMED_TESTS} ${RELEASE} ${LOT_REVIEW}`,
  },

  'requirement:delivery-1': {
    missing:
      'The matrix has a row for each term of the plan. The rows that are still open have no complete proof.',
  },
  'requirement:delivery-2': {
    proofs: [
      compiler(
        'agent-shared-refusals-test.js',
        'AG-12.1 refusals around the handler',
      ),
      compiler(
        'agent-standalone-test.js',
        'AG-02.1 session.open: configuration is loaded under task authority, and fails structurally (T3)',
        'every config-load failure is a bootstrap-stage envelope, opens no session and echoes no project text',
      ),
      compiler(
        'agent-cli-test.js',
        'pre-session refusals, read-only discovery, explicit attach and bounded stdin',
      ),
    ],
    missing:
      'The declared refusals that no test provokes: the open operation rows list them.',
  },
  'requirement:delivery-3': {
    proofs: [
      compiler(
        'agent-shared-refusals-test.js',
        'AG-12.1 refusals around the handler',
        'capability that does not allow the operation',
      ),
      compiler(
        'agent-shared-refusals-test.js',
        'AG-12.1 refusals of a project that is not served',
        'revision that is not the current one',
      ),
      compiler('agent-protocol-test.js', 'AG-01.1 outcomes (§3.6)'),
      compiler('agent-protocol-test.js', 'AG-01.1 capabilities (AC3, T1, T2)'),
    ],
  },
  'requirement:delivery-4': {
    proofs: [trial('composition')],
    missing:
      'One composition task has a check of its result here. The tasks of the corpus are judged in the provider evaluation (#35).',
  },
  'requirement:delivery-5': {
    missing:
      'No deterministic check can replace it: the thresholds of AG-00 are about runs of models, with a budget (#35).',
  },
  'requirement:delivery-6': {
    proofs: [gate()],
    missing: `${ALIAS} ${NAMED_TESTS} ${RELEASE}`,
  },
  'requirement:delivery-7': {
    missing:
      'The delivery tarballs do not exist yet: see AG-12-final-qualification (#36).',
  },
  'requirement:invariant-1': {
    proofs: [
      compiler(
        'agent-bridge-test.js',
        'AG-02.1 attached requests reach the host session (AC1)',
      ),
      compiler(
        'agent-bridge-process-test.js',
        'AG-02.1 lease contention: one writer, one advertised owner',
      ),
      compiler(
        'agent-standalone-test.js',
        'AG-02.1 session.open: an attachable owner is never doubled (A8)',
      ),
    ],
  },
  'requirement:invariant-2': {
    proofs: [
      compiler(
        'agent-freshness-test.js',
        'AG-01.1 identities are never invented (AC2, I4)',
      ),
      compiler(
        'agent-freshness-test.js',
        'AG-01.1 design-system freshness (I9)',
      ),
    ],
  },
  'requirement:invariant-3': {
    proofs: [
      compiler(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
      compiler(
        'agent-discover-test.js',
        'AG-02.1 discover: facts are read, never executed (AC3)',
      ),
      compiler(
        'agent-discover-test.js',
        'AG-02.1 discover: artifacts are observed, their freshness is not (A9)',
      ),
    ],
  },
  'requirement:invariant-4': {
    proofs: [
      compiler(
        'agent-registry-test.js',
        'AG-01.1 schema-generation parity',
        'the declarations compile, reject unknown fields and wrong enums, and accept a request the compiler refuses',
      ),
      compiler(
        'negative-builds-test.js',
        'every forbidden-value route is refused, none silently',
      ),
    ],
  },
  'requirement:invariant-5': {
    proofs: [
      compiler(
        'agent-bridge-attack-test.js',
        'AG-02.1 authority and requests over the bridge (AC2, A5)',
      ),
      compiler(
        'agent-mcp-test.js',
        'a caller cannot widen what the launch fixed',
      ),
      compiler('agent-protocol-test.js', 'AG-01.1 capabilities (AC3, T1, T2)'),
    ],
  },
  'requirement:invariant-6': {
    proofs: [
      compiler(
        'agent-reachability-test.js',
        'AG-01.1 reachability of the published entries (§5.3 a, I8)',
      ),
      // Packs core, and refuses a dependency or an import out of the package.
      step('artifacts'),
      step('package-qualification'),
    ],
  },
  'requirement:invariant-7': {
    proofs: [
      compiler(
        'agent-protocol-test.js',
        'AG-01.1 capabilities (AC3, T1, T2)',
        'a definition or config carrying authority-shaped fields grants nothing',
      ),
      compiler(
        'metadata-authority-test.js',
        'AC4: metadata never moves an enforced outcome',
      ),
    ],
  },
  'requirement:invariant-8': {
    proofs: [
      compiler('agent-protocol-test.js', 'AG-01.1 outcomes (§3.6)'),
      compiler(
        'agent-shared-refusals-test.js',
        'AG-12.1 refusals around the handler',
        'protocol version, view or response limit out of range',
      ),
      compiler(
        'agent-shared-refusals-test.js',
        'AG-12.1 refusals of a project that is not served',
        'revision that is not the current one',
      ),
    ],
  },
  'requirement:invariant-9': {
    proofs: [
      compiler(
        'semantic-projections-test.js',
        'CSS capability consultation',
        'projects actual native, transformed and degraded CSS and binds records to the revision',
      ),
      compiler(
        'targets-outcome-test.js',
        'featureOutcome: recognition, fixed records and platform scope',
        'an unrecognized construct is unknown before any data is read',
      ),
      compiler(
        'targets-outcome-test.js',
        'statementOutcome: one class per reason',
        'an engine absent from the data is unknown',
      ),
    ],
  },
  'requirement:AG-13-1': {
    proofs: [
      gate(
        'HOST-vite-overlay',
        'HOST-vite-diagnostics-event',
        'HOST-vite-observation-events',
      ),
    ],
  },
  'requirement:AG-13-2': {
    proofs: [
      gate(
        'CLI-pms-build',
        'CLI-pms-build-usage',
        'CLI-pms-build-mixed',
        'CLI-pms-build-success',
        'PKG-compiler-cli-bundle',
      ),
    ],
    missing: `${ALIAS} CLI-pms-build-stack names a test that the gate does not run.`,
  },
  'requirement:AG-13-3': {
    proofs: [gate()],
    missing:
      'The eight entries of these errors (`ERR-*`) name tests that the gate does not run. Reading them and naming their titles here would close this.',
  },
  'requirement:AG-13-4': {
    proofs: [
      gate(
        'EXP-formatDiagnostic',
        'OPT-engine-debug',
        'OPT-engine-warn',
        'OPT-engine-ltr-comments',
        'OPT-engine-passthrough',
        'DEP-helper-module-imports',
      ),
    ],
  },
  'requirement:AG-13-5': {
    proofs: [gate('DOC-formatDiagnostic-reference', 'DOC-package-readmes')],
    missing:
      'The gate searches the packed pages for known texts. That no other manual instruction remains needs a reading of the pages, and DOC-issue-templates names a test that the gate does not run.',
  },
  'requirement:AG-02-1': {
    proofs: [
      // Starts `next` itself: one owner for client, server and edge.
      webpack(
        'dev attaches to the single compiling authority and publishes once',
      ),
      webpack(
        'build attaches to the single compiling authority and publishes once',
      ),
    ],
  },
  'requirement:AG-02-2': {
    // The agent part of each lane, then the traces of both modes together.
    proofs: [
      step('next-turbopack-node22'),
      step('next-turbopack-node24'),
      step('next-qualification'),
    ],
  },
  'requirement:before-AG-07.2': {
    proofs: [
      compiler(
        'candidate-operations-test.js',
        'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
      ),
      compiler(
        'candidate-operations-test.js',
        'definition advances invalidate retained results and unreported dependency drift never gets a verdict',
      ),
      compiler(
        'candidate-operations-test.js',
        'a changed path that differs on disk ends the check with base-diverged',
      ),
    ],
  },

  // A scripted agent that has the packed packages only: it solves the task of
  // the workflow, and a wrong solution and an absent one are refused.
  'workflow:discovery': {
    proofs: [
      compiler(
        'agent-discover-test.js',
        'AG-02.1 discover: facts are read, never executed (AC3)',
      ),
    ],
    missing:
      'A trial from the packed resources that ends with a discovery. The trials discover on the way and check no answer of it.',
  },
  'workflow:composition-usage': { proofs: [trial('composition')] },
  'workflow:composition-states': {
    proofs: [trial('composition')],
    missing: 'A trial whose page needs a condition such as a hover state.',
  },
  'workflow:composition-themes': {
    proofs: [trial('composition')],
    missing:
      'A trial that renders its page in both themes: this one reads that the tokens are semantic.',
  },
  'workflow:composition-slots': {
    missing: 'A trial whose page needs a recipe with slots.',
  },
  'workflow:composition-variants': {
    proofs: [trial('composition')],
    missing:
      'A trial that checks the chosen variant: this one checks that the recipe is reused.',
  },
  'workflow:repair': { proofs: [trial('repair')] },
  'workflow:installation': { proofs: [trial('installation')] },
  'workflow:audit': { proofs: [trial('audit')] },
  'workflow:migration': { proofs: [trial('migration')] },
  'workflow:extension': { proofs: [trial('extension')] },
  'workflow:measurement': { proofs: [trial('measurement')] },
  'workflow:recovery': { proofs: [trial('recovery')] },
  'workflow:concurrent-work': {
    proofs: [
      vite(
        'repair-apply.test.mjs',
        'a save that nobody reported yet stays, in the target or in another file',
      ),
      compiler(
        'agent-bridge-test.js',
        'AG-02.1 attached requests reach the host session (AC1)',
        'simultaneous host publication and two clients serialize on one session (N=20)',
      ),
    ],
    missing:
      'A trial from the packed resources in which two agents work on one project.',
  },

  'mode:vite-development': {
    proofs: [
      vite(
        'agent-owner.test.mjs',
        'T3.3: Vite dev session matches CSS identity, survives checks and retires on close',
      ),
      vite(
        'agent-owner.test.mjs',
        'T3.3: Vite dev owner is unreachable after SIGKILL',
      ),
      vite(
        'agent-owner.test.mjs',
        'dev restart with a config file changes the advertised session identity',
      ),
    ],
  },
  // A build ends its owner, so there is nothing to connect to again.
  'mode:vite-production': {
    proofs: [
      vite(
        'agent-owner.test.mjs',
        'T3.1 C1/C2 and T3.4: completed Vite builds publish or reuse independently of member readability',
      ),
      vite('agent-owner.test.mjs', 'T3.1 C5: Vite SIGKILL (pre publication)'),
      vite(
        'agent-owner.test.mjs',
        'T4.13(a) Vite build rolls back a competing process and retries',
      ),
      vite(
        'declared-checks.test.mjs',
        'the default grant and a build refuse both operations',
      ),
    ],
  },
  'mode:rsbuild-development': {
    proofs: [
      rsbuild(
        'owner-dev.test.mjs',
        'T3.3: Rsbuild dev attaches to the host revision, serializes checks with edits, and reconnects after close',
      ),
      rsbuild(
        'owner-dev.test.mjs',
        'T3.3: Rsbuild dev owner is unreachable after SIGKILL',
      ),
      rsbuild(
        'declared-checks.test.mjs',
        'the default grant and a build refuse both operations',
      ),
    ],
  },
  'mode:rsbuild-production': {
    proofs: [
      rsbuild(
        'owner-build.test.mjs',
        'production owner cooperates with prepared publication, rejects a competing build and exercises T3.4',
      ),
      rsbuild(
        'owner-build.test.mjs',
        'T3.1 C5: Rsbuild SIGKILL (pre publication)',
      ),
    ],
  },
  'mode:next-webpack-development': {
    proofs: [
      webpack(
        'dev attaches to the single compiling authority and publishes once',
      ),
      webpack('dev rejects a write grant before webpack creates an owner'),
      webpack(
        'K4 forced stop leaves three unusable entries and the next owner replaces them',
      ),
    ],
  },
  'mode:next-webpack-production': {
    proofs: [
      webpack(
        'build attaches to the single compiling authority and publishes once',
      ),
      webpack('build rejects a write grant before webpack creates an owner'),
      webpack(
        'a different Next build directory reaches the output lease and cannot replace the incumbent',
      ),
      webpack('C5 kills the build at before-publication'),
    ],
  },
  'mode:next-turbopack-semantic-dev': {
    proofs: [step('next-turbopack-node24'), step('next-qualification')],
    missing:
      'A supervisor that is killed, for the stale descriptor, and one that starts again, for the reconnection. The lanes check access, grants, polling during an edit and closure.',
  },
  'mode:next-turbopack-strict': {
    proofs: [step('next-turbopack-node24'), step('next-qualification')],
    missing:
      'A strict build that is killed, for the stale descriptor. The lanes check access, grants, requests during the build and closure.',
  },
  'mode:standalone': {
    proofs: [
      compiler(
        'agent-standalone-test.js',
        'AG-02.1 session.open: no owner to standalone owner (AC3)',
      ),
      compiler(
        'agent-standalone-test.js',
        'AG-02.1 session.open: an attachable owner is never doubled (A8)',
      ),
      compiler(
        'agent-standalone-test.js',
        'AG-02.1 session.open: the lease decides (AC3, AC4)',
      ),
      compiler(
        'agent-standalone-test.js',
        'AG-02.1 session.open: a replaced session is never continued silently (A12)',
      ),
    ],
  },
  'mode:ownerless': {
    proofs: [
      compiler(
        'agent-shared-refusals-test.js',
        'AG-12.1 refusals of a project that is not served',
        'workspace without a live owner',
      ),
      compiler(
        'agent-bridge-test.js',
        'AG-02.1 without an owner (deliverable 6, AC3 for live operations)',
      ),
      compiler(
        'agent-discover-test.js',
        'AG-02.1 discover: artifacts are observed, their freshness is not (A9)',
      ),
    ],
  },

  'AG-01-stale-state': {
    proofs: [
      compiler(
        'agent-shared-refusals-test.js',
        'AG-12.1 refusals of a project that is not served',
        'revision that is not the current one',
      ),
      compiler(
        'agent-bridge-test.js',
        'AG-02.1 descriptor lifecycle and identity (AC4)',
        'reconnect after an owner restart reports the new session and refuses old revisions',
      ),
      compiler(
        'migration-operation-test.js',
        'a copied, altered, stale or out-of-scope plan writes nothing',
      ),
      compiler(
        'agent-context-state-test.js',
        'an owner, audience or project change, a clear and a restart expire cursors and fence old handles',
      ),
      compiler(
        'declared-checks-test.js',
        'evidence does not cover a later source, generation, input or environment',
      ),
    ],
  },
  'AG-03-privacy': {
    proofs: [
      compiler(
        'diagnostic-privacy-test.js',
        'accepted private-only changes are indistinguishable in check, status and audit.compute',
      ),
      compiler(
        'metadata-privacy-test.js',
        'AC3: private entities and their metadata stay out of consumer outputs',
      ),
      compiler(
        'metadata-privacy-test.js',
        'R5: metadata diagnostics never show a private identity',
      ),
      compiler(
        'agent-context-violations-test.js',
        'a private id and an absent one fail alike',
      ),
      compiler(
        'candidate-operations-test.js',
        'candidate responses and logs do not depend on private declarations',
      ),
      compiler(
        'repair-operations-test.js',
        'neither answer nor log depends on a private declaration, its value or its size',
      ),
      compiler(
        'migration-operation-test.js',
        'no answer has a digest of private declarations',
      ),
    ],
  },
  'AG-12-provider-free': {
    proofs: [
      compiler(
        'provider-isolation-test.js',
        'AG-12.1 the deterministic suites need no provider',
      ),
    ],
  },

  'AG-10.1-integrated-recovery': {
    proofs: [
      compiler('agent-long-session-test.js', 'cancel of one request'),
      compiler('agent-long-session-test.js', 'cancel frames'),
      compiler('agent-long-session-test.js', 'session.close'),
      compiler(
        'agent-long-session-test.js',
        'an edit that nobody declared: the commit publishes the declared bytes under their identities, once',
      ),
      compiler(
        'agent-crash-recovery-test.js',
        'cut before any change on disk, an apply is known to the next owner, and is never done twice',
      ),
      compiler(
        'agent-long-run-test.js',
        'a long session on a large project keeps its bounds',
      ),
      compiler(
        'agent-publish-test.js',
        'P4: the next publication',
        'in one SDK session, a repeated call keeps the generation and writes nothing outside it',
      ),
      compiler(
        'agent-cli-test.js',
        'CLI cancellation after a standalone check prevents the requested audit write',
      ),
      compiler(
        'repair-apply-operation-test.js',
        'an expired proposal writes nothing',
      ),
      compiler(
        'transactional-generation-test.js',
        'BC-5: the transaction itself',
        'a crash between snapshot and commit is recovered by the next run',
      ),
    ],
  },
  'AG-11.2-distributed-workflows': {
    missing:
      'The scripted trials pass from the packed packages: see the workflow rows. The runs of independent agents are external, because they need a model: #31 records them, and no check of the CI repeats them.',
  },
  'AG-13.3-packed-closure': {
    proofs: [gate()],
    missing: `${ALIAS} ${NAMED_TESTS}`,
  },
  'AG-13-final-tarballs': { missing: RELEASE },
  'AG-02-transport-parity': {
    proofs: [
      compiler(
        'agent-mcp-test.js',
        'one conformance table through the SDK, the CLI and MCP',
      ),
      compiler(
        'agent-mcp-test.js',
        'a caller cannot widen what the launch fixed',
      ),
      compiler(
        'agent-cli-test.js',
        'packed protocol mapping has SDK parity for the operations sent to the owner',
      ),
      ...['SDK', 'CLI', 'MCP'].map((name) =>
        vite(
          'operational-workflows.test.mjs',
          `audit, migration with a gap, declared check and measurement through the ${name}`,
        ),
      ),
    ],
  },
  'AG-12-csp-runtime': {
    proofs: [
      compiler(
        'static-css-csp-test.js',
        'AG-12.1 static CSS under style-src self',
      ),
      step('pilot'),
    ],
    missing:
      'A consumer that an earlier release compiled, run with the packed core of this one.',
  },
  'AG-12-provider-evaluation': {
    missing:
      'Runs of models with a budget. No check can replace them, and the CI starts none (#35).',
  },
  'AG-12-final-review': {
    missing: 'The review of the exact candidate is a judgement (#37).',
  },
  'AG-12-final-qualification': {
    missing: 'The release tarballs do not exist yet (#36).',
  },
};
