# Issue #15: [AG-02.3] Expose the direct Next webpack owner through the common bridge

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:33:39Z, closed 2026-12-26T02:14:02Z.

## Objective

Support agent attachment for direct Next webpack invocation and its shared client/server owner.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/next/src/index.js; packages/next/src/state.js; direct webpack dev/build fixtures

## Implementation deliverables

1. Register the owner created in index.js and lazily initialized in state.js with the common bridge.
2. Specify bridge startup after initialization, sharing across client/server compilations and shutdown with the owner.
3. Support direct next dev --webpack and next build --webpack without routing through the Turbopack supervisor or CLI.
4. Cover concurrent compilations, agent requests, capability checks, no owner, stale descriptor, reconnect and completed-build behavior.

## Acceptance criteria

- [x] Webpack development and production have separate passing attachment evidence.
- [x] Client/server compilation shares the correct owner and does not publish competing generations.
- [x] Lazy initialization and close/restart cannot leave a stale usable endpoint.
- [x] No Turbopack-only supervisor assumption is introduced into the webpack path.

## Targeted verification

Use direct webpack invocations in both modes, including lazy startup and client/server overlap. Verify identity/revision consistency and absence of a fallback owner.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


