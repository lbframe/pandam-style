# Issue #25: [AG-07.3] Apply source proposals with conflict checks, journaling and verified publication

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:35:10Z, closed 2026-12-26T05:33:02Z.

## Objective

Apply a checked candidate without overwriting concurrent work or claiming global filesystem atomicity.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-07**; execution task: **AG-07.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/24 — AG-07.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ repair application; source locks/CAS/journal; existing artifact publication transactions

## Implementation deliverables

1. Separate apply and publish operations and require current source digests, base revision, dependency identity and task capabilities.
2. Implement source locking, compare-and-swap checks, bounded multi-file journals and deterministic crash recovery.
3. Reject sources changed since proposal/simulation and require fresh checking when candidate inputs change.
4. Reuse existing artifact transactions for publication; preserve the last valid generation on failure.
5. Define idempotent retries and receipts for partial/interrupted source application; document the actual recovery boundary rather than claiming global atomicity.

## Acceptance criteria

- [x] Concurrent edits and unrelated user changes are preserved; stale proposals cannot apply.
- [x] Only validated, current, authorized candidates publish artifacts.
- [x] Retries and crash recovery cannot double-apply edits or double-publish.
- [x] Interrupted multi-file source changes have a traceable recoverable state and explicit outcome.

## Targeted verification

Inject failures at source-write/journal/publication boundaries, edit sources/dependencies concurrently, replay requests and verify state/receipts plus last-valid artifact preservation.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


