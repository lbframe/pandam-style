# Issue #21: [AG-05.2] Add revision-bound context caches, deltas and stale-context rejection

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:34:34Z, closed 2026-12-26T05:06:47Z.

## Objective

Support efficient long-running agent context updates without silently reusing invalid information.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-05**; execution task: **AG-05.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/20 — AG-05.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ context cache and delta schemas; metadata/compilation hash invalidation

## Implementation deliverables

1. Key context results by revision and relevant discovery/compilation hashes.
2. Return explicit added/updated/removed entities and invalidated references in deltas.
3. Reject or explicitly refresh stale context after source, definition, visibility or owner changes.
4. Bound cache/history size and define continuation expiry and recovery; preserve the same essential-constraint budget rules as full context.

## Acceptance criteria

- [x] Applying a valid delta yields the same relevant context as a fresh request.
- [x] Removed/private entities cannot persist through cache or delta responses.
- [x] Stale cursors, changed owners and metadata-only versus behavioral changes have explicit outcomes.
- [x] Long sessions remain bounded and compact responses do not grow with project history.

## Targeted verification

Compare fresh and delta results across source, metadata, value, visibility, removal and session-restart changes; exercise cache eviction and stale continuations.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


