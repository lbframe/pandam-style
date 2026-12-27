# Issue #28: [AG-09.2] Collect revision-bound application evidence through authorized project checks

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:35:37Z, closed 2026-12-26T07:32:41Z.

## Objective

Give agents reliable proof of result beyond compiler success.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-09**; execution task: **AG-09.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/27 — AG-09.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ evidence schemas/adapters; existing project-declared verification integrations

## Implementation deliverables

1. Define evidence for compilation, typecheck, DOM, accessibility, screenshots and visual comparison, including inputs, outputs, exit status and limitations.
2. Execute only checks declared by the project and authorized for the task; do not invent commands or implicitly broaden execution rights.
3. Bind evidence to sources, generation, environment and tool/browser versions.
4. Distinguish compiled, rendered/visually verified, behavior verified and unmeasured outcomes.
5. Reject stale evidence; record browser verification tooling as an identified agent need in the removal inventory.

## Acceptance criteria

- [x] Unconfigured/unauthorized checks return explicit unavailable/denied results.
- [x] Evidence cannot be reused for changed sources, generations or environments without verification.
- [x] Successful compilation cannot be presented as visual, accessibility or behavioral success.
- [x] External tool failures and incomplete checks retain raw bounded evidence and limitations.

## Targeted verification

Use declared-check fixtures for all evidence kinds, denial, missing tools and failure exits; change sources/environment to prove stale evidence is rejected.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


