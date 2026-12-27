# Issue #31: [AG-11.2] Publish on-demand agent skills and generated operation/workflow references

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:36:06Z, closed 2026-12-26T11:17:47Z.

## Objective

Let independent agents complete every supported workflow using only shipped resources.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-11**; execution task: **AG-11.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/19 — AG-04.1
- https://github.com/lbframe/pandam-style/issues/21 — AG-05.2
- https://github.com/lbframe/pandam-style/issues/22 — AG-06.1
- https://github.com/lbframe/pandam-style/issues/25 — AG-07.3
- https://github.com/lbframe/pandam-style/issues/26 — AG-08.1
- https://github.com/lbframe/pandam-style/issues/28 — AG-09.2
- https://github.com/lbframe/pandam-style/issues/29 — AG-10.1
- https://github.com/lbframe/pandam-style/issues/30 — AG-11.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

.agents/skills/pandamstyle/; docs/agent-*; generated operation references; distributed agent resources

## Implementation deliverables

1. Generate operation references from actual schemas and update skills/contracts to real entry points and versions.
2. Document composition/usage, repair, installation, audit, migration, extension, measurement and recovery with inputs, capabilities, operations, success and failure outcomes.
3. Route by intent and load details on demand; avoid requiring full-project/full-doc reading.
4. Verify compilable examples, links and executable commands; remove duplicated or contradictory rules.
5. Replace manual-use instructions with agent workflows while retaining structured explanation/reason/example data useful to LLMs; do not add interactive or human presentation paths.

## Acceptance criteria

- [ ] Independent agents can execute every workflow from published resources alone, without undocumented help.
- [ ] No fictional command, stale schema or contradictory policy appears in distributed entry points.
- [ ] References stay synchronized with schemas and examples compile under their documented capabilities.
- [ ] Documentation changes satisfy the AG-13 surface inventory and supported migration contract.

## Targeted verification

Run link/command/example checks and bounded independent-agent workflow trials from packaged resources; record failures and exact resource versions.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

