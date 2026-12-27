# Issue #9: [AG-01.2] Separate audit read, pure computation and authorized materialization

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:32:43Z, closed 2026-10-22T16:23:55Z.

## Objective

Expose truthful audit effects, including useful audit results for an invalid revision.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-01**; execution task: **AG-01.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/api/project.js requestFullAudit(); session audit implementation; agent operation adapters

## Implementation deliverables

1. Inspect the current valid-revision-only requestFullAudit() path, which schedules or writes artifacts; do not wrap it as a read.
2. Provide a revision/design-system-checked read of an existing audit and a pure in-memory audit calculation.
3. Allow in-memory calculation for invalid revisions, reporting diagnostics, known coverage and explicit unknowns without requiring successful compilation.
4. Provide a separate capability-protected materialization operation with declared effects and a receipt.

## Acceptance criteria

- [ ] Read and compute preserve active revision, validation, tickets, outputs and publication intent.
- [ ] Invalid revisions return useful bounded results with limitations rather than requiring a successful build.
- [ ] Materialization requires mutation authority and produces a traceable receipt.
- [ ] Existing artifact freshness/identity is verified and stale or missing audits are explicit.

## Targeted verification

Compare complete observable session/output state before and after reads/computation on valid and invalid revisions; exercise denied and successful materialization separately.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

