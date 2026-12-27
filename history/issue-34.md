# Issue #34: [AG-12.1] Integrate deterministic agent conformance and the complete evidence matrix

State: OPEN. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:36:35Z, closed -.

## Objective

Make every plan requirement traceable to an implementation, check and delivery proof.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-12**; execution task: **AG-12.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/29 — AG-10.1
- https://github.com/lbframe/pandam-style/issues/31 — AG-11.2
- https://github.com/lbframe/pandam-style/issues/33 — AG-13.3

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

tests/agentic/; deterministic CI; requirement-to-proof matrix spanning AG-00 through AG-13

## Implementation deliverables

1. Map all lots, workflows, operation outcomes, capability boundaries and host/mode cells to automated checks or explicitly justified external evidence.
2. Run protocol/schema/determinism, SDK/CLI/MCP parity, privacy, stale-state, candidate isolation, recovery and source/output effect checks in normal CI.
3. Keep provider-backed LLM evaluations in separate reproducible budgeted commands with raw outputs.
4. Include static CSS/CSP style-src self compliance and preservation of the precompiled application runtime; no runtime style injection.
5. Require independent reviews for significant lots and the exact final candidate; changes invalidate prior affected review/evidence.

## Acceptance criteria

- [ ] No plan requirement or workflow is absent from the proof matrix.
- [ ] Deterministic checks run without external LLM provider access or hidden spend.
- [ ] All operation success/failure/effect contracts and the mandatory AG-13 closure are gated.
- [ ] There are no unresolved blocking review findings; exact reviewed artifacts and commands/results are recorded.

## Targeted verification

Execute the targeted conformance matrix in CI and inspect coverage links against the frozen plan; record unsupported cells explicitly rather than marking them passing.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

