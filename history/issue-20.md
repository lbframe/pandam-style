# Issue #20: [AG-05.1] Build task-scoped context with enforceable payload budgets

State: OPEN. Labels: agentic-optimizations. Opened 2026-10-18T11:34:26Z, closed -.

## Objective

Give an LLM the constraints and references needed for a task without serializing the whole project.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-05**; execution task: **AG-05.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/19 — AG-04.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ context operations; import/source region lookup and canonical contract projections

## Implementation deliverables

1. Accept file, region, diagnostic, entity references and task objective as context inputs.
2. Return resolved imports, relevant contracts, compilable examples, observed neighboring conventions, composition rules, capabilities, limits and verification steps.
3. Provide progressive summary, targeted contract, examples and detail retrieval; distinguish inferred conventions from enforced rules.
4. Enforce exact byte/item budgets; identify tokenizer/version for token estimates.
5. When essential constraints do not fit, return an explicit split/continuation outcome rather than a misleading complete response.

## Acceptance criteria

- [x] Context preserves all essential constraints and references its project/revision/design-system identities.
- [x] Budget behavior is deterministic and never hides a violated constraint behind truncation.
- [x] Untrusted descriptions remain data; private information and unavailable semantics are not fabricated.
- [ ] Context cost falls under the AG-00 comparison without a task-success regression.

## Targeted verification

Exercise tiny/boundary budgets, unresolved imports, ambiguous tasks and private entities; measure payload/context cost and success with frozen development tasks.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


