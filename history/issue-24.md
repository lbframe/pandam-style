# Issue #24: [AG-07.2] Generate bounded AST repair proposals and verify them as isolated candidates

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:35:01Z, closed 2026-12-26T13:14:56Z.

## Objective

Offer explainable repairs with verifiable scope and explicit unresolved visual choices.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-07**; execution task: **AG-07.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/22 — AG-06.1
- https://github.com/lbframe/pandam-style/issues/23 — AG-07.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ repair planner; localized AST edits and candidate-operation adapters

## Implementation deliverables

1. Implement localized AST operations for imports, tokens, condition names, variants, slots and structural values.
2. Propose existing primitive reuse only when equivalence can be demonstrated.
3. Include source regions/digests, base revision, prerequisites, rationale, effects and alternatives in every proposal.
4. Keep propose and simulate separate from apply and publish; route verification through AG-07.1.
5. Leave ambiguous visual/intention choices explicit: valid CSS and a local edit are not proof of intended appearance.

## Acceptance criteria

- [x] Proposals edit only bounded authorized AST regions and preserve unrelated source.
- [x] Simulation never publishes, triggers application watchers or replaces the valid active session.
- [x] Unsupported and ambiguous repairs have structured next steps rather than fabricated certainty.
- [x] Repeated proposals are stable for the same revision and do not loop over the same root cause.

## Targeted verification

Exercise each AST repair class, import aliasing, multi-diagnostic causes, unresolved visual alternatives and denied regions; compare simulation results against candidate contracts.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


