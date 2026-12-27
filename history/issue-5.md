# Issue #5: [AG-00.1] Define the agent evaluation corpus and independent task oracles

State: CLOSED. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:31:50Z, closed 2026-10-18T23:36:02Z.

## Objective

Define reproducible application tasks that measure the complete agent workflow before product behavior changes.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-00**; execution task: **AG-00.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- None. This is the first planning/instrumentation task.

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

benchmarks/agentic/ (new); existing compiler/host fixtures as reference only

## Implementation deliverables

1. Version task inputs, intended outcomes, permitted files, required capabilities, environments and independent success checks.
2. Cover discovery, composition, states, themes, slots, variants, repair, design-system extension, audit, installation, migration, measurement, recovery and concurrent edits.
3. Include multiple project shapes, ambiguous/impossible requests and adversarial policy or scope bypass attempts.
4. Classify expressible tasks, missing product capabilities and missing project vocabulary separately; reserve a held-out final set with an explicit access policy.

## Acceptance criteria

- [ ] Every workflow has positive, failure and boundary cases with independent expected outcomes.
- [ ] Compilation alone cannot satisfy an application task; rendered, behavioral and unmeasured outcomes remain distinct.
- [ ] The development/held-out split and capability-gap classification are versioned and reproducible.
- [ ] Task-specific file/capability restrictions can be checked independently of the evaluated agent.

## Targeted verification

Validate corpus schemas and oracle fixtures; manually trace one task per workflow to its expected evidence. Do not change product behavior or consume the held-out set while developing features.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

