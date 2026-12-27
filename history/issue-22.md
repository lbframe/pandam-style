# Issue #22: [AG-06.1] Make every public diagnostic actionable and track causes conservatively

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:34:43Z, closed 2026-12-26T07:17:34Z.

## Objective

Provide precise bounded next steps without suggesting policy violations or concealing incomplete validation.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-06**; execution task: **AG-06.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1
- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/protocol/diagnostics-result-v1.js; diagnostic producers; agent diagnostic queries

## Implementation deliverables

1. Inventory public diagnostic codes and add precise cause, expected domain, compatible alternatives, prerequisites, ambiguity and next operation.
2. Distinguish composition mistakes, missing project vocabulary, missing compiler capability, browser-target incompatibility and stale state.
3. Replace generic replace-with-token advice when a structural keyword or another correction is required.
4. Add stable diagnostic identities and cause/consequence relations; match across revisions conservatively when source changes.
5. Expose all diagnostics through paginated detail queries; keep verdict/completeness independent of compact presentation.

## Acceptance criteria

- [ ] Each public code has a machine contract and appropriate examples of actionable and ambiguous outcomes.
- [ ] Suggestions respect property/category/role constraints and cannot create implicit permissions.
- [ ] Truncating a result cannot change the validation verdict or hide diagnostic availability.
- [ ] Changed source does not falsely merge unrelated causes or trigger repeated incorrect repairs.

## Targeted verification

Use per-code contract fixtures, enum-versus-token cases, cause cascades, changed-source matching and large diagnostic sets; compare compact/detail verdict parity.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

