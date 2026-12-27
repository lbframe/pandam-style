# Issue #27: [AG-09.1] Expose usage provenance, change impact and emitted-CSS capability facts

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:35:28Z, closed 2026-12-26T02:14:19Z.

## Objective

Explain composition and change consequences from compiler facts, including the limits of browser support.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-09**; execution task: **AG-09.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2
- https://github.com/lbframe/pandam-style/issues/22 — AG-06.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ impact operations; compiler graph/provenance; canonical property/policy/browser capability projections

## Implementation deliverables

1. Expose usages, dependencies, source regions, declaration/composition provenance and shared-definition impact from existing compiler facts.
2. Mark unknown/incomplete impact explicitly rather than implying full coverage.
3. Connect agent discovery/diagnostics to the shared property/policy/browser capability contract.
4. Tie native, transformed, fallback and unqualified support to actual emitted CSS and declared targets, with unknowns preserved.
5. When relying on upstream behavior, inspect the latest published versions at qualification and pin versions plus primary evidence; an upstream option alone does not prove Pandam Style support.

## Acceptance criteria

- [x] Impact results identify the exact source/definition/revision and explain their completeness limits.
- [x] Shared-definition changes report their affected scope and provenance.
- [x] Capability gaps remain distinct from agent mistakes and project vocabulary gaps.
- [x] Browser claims match generated output and qualification evidence; missing capability diagnosis is not counted as a delivered application interface.

## Targeted verification

Trace known and partially analyzable graphs, source mappings and shared changes; verify capability statuses against emitted-CSS fixtures and pinned primary sources, without expanding policy through discovery.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


