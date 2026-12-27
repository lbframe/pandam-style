# Issue #29: [AG-10.1] Qualify long sessions, bounded state, reconnect and crash recovery

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:35:46Z, closed 2026-12-26T09:52:52Z.

## Objective

Keep the complete agent loop correct during interruption, replay and concurrent work.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-10**; execution task: **AG-10.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/14 — AG-02.2
- https://github.com/lbframe/pandam-style/issues/15 — AG-02.3
- https://github.com/lbframe/pandam-style/issues/16 — AG-02.4
- https://github.com/lbframe/pandam-style/issues/18 — AG-02.6
- https://github.com/lbframe/pandam-style/issues/21 — AG-05.2
- https://github.com/lbframe/pandam-style/issues/25 — AG-07.3
- https://github.com/lbframe/pandam-style/issues/26 — AG-08.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

Project Service lifecycle; owner bridge; candidate/context caches; source/artifact recovery; tests/agentic/

## Implementation deliverables

1. Complete reconnect/cancel/expiry/idempotence/stale-context/conflict semantics across attached and standalone modes.
2. Identify current owner, checked candidate, last published generation and invalid revision independently.
3. Bound caches, candidate resources and history; keep compact response size independent of project size/history.
4. Integrate source-journal and artifact-publication crash recovery without replacing the last valid generation.
5. Qualify interrupted operations, duplicate delivery, concurrent edits and owner restarts across extension/repair flows.

## Acceptance criteria

- [ ] Replay cannot double-apply a source mutation or double-publish a generation.
- [ ] Cancelled/expired requests release resources and preserve correct observable session state.
- [ ] Restart rejects stale identities and recovers source/artifact transactions with explicit receipts.
- [ ] Memory/history and compact payloads stay within declared bounds on long-running workloads.

## Targeted verification

Run deterministic fault-injection, reconnect/replay, concurrent-edit and bounded-resource scenarios for each mutation boundary. Robustness fixtures should also accompany the owner/candidate/extension work before this final integration gate.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

