# Issue #14: [AG-02.2] Attach the Vite and Rsbuild plugin owners to agent operations

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:33:29Z, closed 2026-12-26T02:13:57Z.

## Objective

Expose private plugin-owned sessions through the common bridge in both development and production.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/vite/src/; packages/rsbuild/src/; host lifecycle fixtures

## Implementation deliverables

1. Register each plugin session with the bridge at the correct lifecycle boundary and unregister/close it with the host.
2. Preserve the same revision/validation/publication authority during build and agent requests.
3. Qualify Vite dev, Vite production, Rsbuild dev and Rsbuild production as separate cells.
4. Handle host restart, build completion, build concurrency, denied access, missing owner, stale descriptors and reconnect without silently rebuilding.

## Acceptance criteria

- [x] All four cells attach to the host session rather than opening an independent compiler.
- [x] Concurrent host and agent requests remain coordinated and capability checked.
- [x] A normally completed build exposes expected owner absence and artifact reads distinctly from unexpected endpoint loss.
- [x] Descriptors and handles are cleaned up, and stale context cannot survive a new session identity.

## Targeted verification

Run each host/mode lifecycle fixture separately, including shutdown/restart and overlapping requests. Confirm descriptor writes do not trigger host watchers.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


