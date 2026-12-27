# Issue #16: [AG-02.4] Extend the Next Turbopack supervisor with authenticated agent operations

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:33:48Z, closed 2026-12-26T02:14:09Z.

## Objective

Expose agent operations through the existing authenticated Turbopack ownership path.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.4**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/next/src/ supervisor protocol, owner integration and Turbopack CLI; mode fixtures

## Implementation deliverables

1. Extend the supervisor protocol and operation allowlist through the canonical operation dispatcher.
2. Retain existing authentication and enforce host-issued capabilities for all new operations.
3. Specify revision access, publication and reconnect semantics separately for semantic-dev and strict production.
4. Keep Turbopack ownership/lifecycle separate from the direct webpack integration; clean up descriptors and attaches with the owner.

## Acceptance criteria

- [x] Turbopack semantic-dev and strict-production cells each have explicit passing evidence.
- [x] Agent operations cannot bypass strict production validation or promote an invalid revision.
- [x] Concurrent build/agent requests use the same authenticated owner.
- [x] Denied access, absent owner, stale descriptor, restart/reconnect and normal completed-build absence are structured and qualified.

## Targeted verification

Exercise both mode-specific owner paths, protocol rejection, capability denial and publication boundaries; check that semantic-dev behavior is not misreported as strict production support.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


