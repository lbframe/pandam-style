# Issue #35: [AG-12.2] Run frozen multi-model qualification and search/context/repair ablations

State: OPEN. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:36:45Z, closed -.

## Objective

Demonstrate measured agent improvements against the original baseline without post-hoc threshold changes.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-12**; execution task: **AG-12.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/34 — AG-12.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

benchmarks/agentic/ frozen gates, held-out execution and final raw reports

## Implementation deliverables

1. Run development and reserved held-out tasks with exact model versions, budgets, parameters, repetitions and environments.
2. Compare task/model success, first-pass rate, repair cycles, tool calls, tokens, cost, p50/p95 time, fidelity and policy/scope outcomes to AG-00.
3. Isolate search, context and repair contributions through planned ablations while preserving comparable task conditions.
4. Publish raw failures, distributions, uncertainty and unavailable/estimated telemetry, not only average scores.
5. Keep capability-gap diagnosis separate from delivered application success and retain held-out access/run provenance.

## Acceptance criteria

- [ ] Every frozen critical success/non-regression/resource threshold is met with attributable evidence.
- [ ] No retrospective budget/threshold/model substitution is used to manufacture a passing result.
- [ ] Held-out and development results remain separately reported.
- [ ] The report states measured scope and limitations without universal LLM success or optimality claims.

## Targeted verification

Run the versioned evaluation commands within explicit provider budgets, independently audit threshold comparisons and inspect failing traces. A failed gate blocks release or requires a justified new comparable baseline.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

