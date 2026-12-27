# Issue #7: [AG-00.3] Run the untouched baseline and freeze qualification thresholds

State: CLOSED. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:32:25Z, closed 2026-10-21T21:28:17Z.

## Objective

Establish the mandatory reference and freeze measurable delivery gates before any product behavior changes.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-00**; execution task: **AG-00.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/6 — AG-00.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

benchmarks/agentic/ baseline records, threshold policy and comparison tooling

## Implementation deliverables

1. Run the initial implementation at the inspected base with isolated instrumentation and retain exact commit, environment and raw results.
2. After observing the baseline, freeze success/non-regression targets, critical-task gates, context cost, repair budgets, p50/p95 latencies, exact model configurations and statistical method.
3. Version the thresholds and state how repetitions, uncertainty and failed runs are handled.
4. Require a justified versioned policy change plus a new comparable baseline for threshold changes; prohibit retrospective weakening to pass a release.

## Acceptance criteria

- [ ] Reference evidence is reproducible and includes failures and capability gaps.
- [ ] Thresholds and budgets are frozen before downstream product changes start.
- [ ] Held-out tasks remain reserved for final qualification.
- [ ] The baseline and gate record distinguish application success from successful missing-capability diagnosis.

## Targeted verification

Inspect raw runs against runner accounting and task oracles; obtain independent review of the frozen gate record. Block product implementation if required reference evidence cannot be collected.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

