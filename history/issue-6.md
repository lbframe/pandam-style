# Issue #6: [AG-00.2] Implement the reproducible multi-model evaluation runner and telemetry

State: CLOSED. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:32:16Z, closed 2026-10-19T15:38:24Z.

## Objective

Produce attributable raw evaluation evidence with explicit model configuration and resource accounting.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-00**; execution task: **AG-00.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/5 — AG-00.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

benchmarks/agentic/ runner, provider adapters and result schemas; CI entry points for explicitly budgeted evaluation

## Implementation deliverables

1. Record exact model IDs, provider/version information, parameters, budgets, repetition count, prompts, task revision and execution environment.
2. Measure task success, first-pass success, repair cycles, tool calls, input/output tokens, cost, elapsed time, visual fidelity, vocabulary compliance and scope violations.
3. Separate compiler, tool and agent costs; keep unavailable provider metrics unknown and label estimates with their method.
4. Persist raw traces and failures with bounded, redacted logs; distinguish deterministic local checks from provider-backed LLM runs.

## Acceptance criteria

- [ ] A recorded run can be replayed or compared with its exact inputs/configuration identified.
- [ ] Missing billing/token telemetry is never silently recorded as zero or presented as an observation.
- [ ] The report preserves distributions and per-task/model failures, including policy/scope breaches.
- [ ] Instrumentation is isolated and documented so the reference remains comparable to the original implementation.

## Targeted verification

Use controlled adapter fixtures for accounting/cancellation/errors, then a bounded authorized baseline smoke run. Record actual provider requirements and costs; never fabricate unavailable measurements.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

