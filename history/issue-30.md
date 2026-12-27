# Issue #30: [AG-11.1] Implement operational installation, audit, migration and measurement workflows

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:35:57Z, closed 2026-12-26T09:21:58Z.

## Objective

Make operational adoption and maintenance executable through the same machine contracts as composition.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-11**; execution task: **AG-11.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/9 — AG-01.2
- https://github.com/lbframe/pandam-style/issues/18 — AG-02.6
- https://github.com/lbframe/pandam-style/issues/26 — AG-08.1
- https://github.com/lbframe/pandam-style/issues/28 — AG-09.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

Canonical agent operations and workflow orchestration; packages/agent/; project-declared migration/check integrations

## Implementation deliverables

1. Complete lifecycle/follow-up operations needed for installation, audit, migration and measurement, using the AG-01 registry rather than parallel command semantics.
2. Declare each workflow input, prerequisites, required capabilities, allowed writes, operation sequence, success evidence and failure/recovery outcomes.
3. Use static discovery before authorized configuration loading and report unsupported/unconfigured steps explicitly.
4. Route audit reads/computation/materialization to their distinct effect contracts; preserve migration scope and concurrent edits.
5. Provide measurable before/after outcomes, including non-expressible declarations with short justified gap lists, without inventing verification commands or weakening vocabulary.

## Acceptance criteria

- [ ] Each operational workflow runs through SDK/CLI/MCP-compatible operations and declared effects.
- [ ] Install/migrate mutations require task authority and preserve out-of-scope files.
- [ ] Invalid-project audits and unsupported capability gaps remain usable and explicit.
- [ ] Measurement distinguishes compiler/tool costs, application success and diagnosed gaps.

## Targeted verification

Exercise clean installation, invalid audit, bounded migration, measurement and interrupted/retried failure paths using isolated project fixtures and task-declared checks.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

