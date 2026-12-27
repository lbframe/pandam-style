# Issue #23: [AG-07.1] Implement isolated candidates from immutable compiler-owned inputs

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:34:52Z, closed 2026-12-26T13:14:48Z.

## Objective

Provide the new side-effect-free candidate primitive required before implementing repair simulation.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-07**; execution task: **AG-07.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1
- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/api/project.js; packages/compiler/src/project/ candidate worker/source provider; canonical compiler rules

## Implementation deliverables

1. Do not use active sourceOverlays/applyChanges as candidates: they change revisions and revoke tickets. Accepted artifact snapshots are not editable candidates either.
2. Capture immutable sources and dependency read-set hashes, normalized configuration, validated definition and compiler identity from the owner.
3. Apply changes in an isolated worker using the same compiler rules, immutable source provider and memory-only outputs; reconstruct compiler references from authorized normalized serializable data without reexecuting configuration.
4. Do not acquire the application output lease or open a second publishing session. Preserve logical source/import identities; uncaptured reads make results incomplete rather than reading floating files.
5. Expose create/check/read/cancel/destroy with candidate identity, base revision and change hash; changed base/definition/dependencies require conflict plus recheck.

## Acceptance criteria

- [x] Successful, failed and cancelled simulation preserve active revision, validation, tickets, artifacts, audit state and watcher notifications.
- [x] Candidates cannot publish or mutate active state and cannot read uncaptured changing dependencies.
- [x] Definition/dependency changes and stale candidates are detected before application.
- [x] Resource cleanup and deterministic diagnostics retain original logical paths.

## Targeted verification

Capture full observable active-session state before/after pass/fail/cancel scenarios; include definition changes, dependency races and uncaptured reads. Independent review is required before downstream patch verification starts.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


