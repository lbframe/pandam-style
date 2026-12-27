# Issue #74: [CE-12.1] Generate canonical property, resource, target and diagnostic projections

State: OPEN. Labels: core-evolution. Opened 2026-10-18T13:25:39Z, closed -.

## Objective

Project the expanded language from one authority without handwritten type/manifest alternatives or premature agent transports.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-12**; execution task: **CE-12.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-36, CAP-46.
- Source obligations: CE-12 work-package bullets 1, 2, 7; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-02.3](https://github.com/lbframe/pandam-style/issues/48)
- [CE-03.3](https://github.com/lbframe/pandam-style/issues/55)
- [CE-07.1](https://github.com/lbframe/pandam-style/issues/54)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler canonical snapshot, artifact JS/types/manifests, public SDK declarations and structured diagnostics

## Implementation deliverables

1. Project all property unions, public/private resources, conditional shapes, finite recipe/pattern selections and target facts from the canonical snapshot.
2. Update generated JavaScript, `.d.ts`, manifests, diagnostics and public SDK declarations together. Types must reject forbidden values; compiler rejection remains authoritative over casts and typecheck success.
3. Expose facts through existing compiler boundaries for future AG tooling. Version schema/ABI only according to actual structural or behavioral changes.
4. Generate mixed property domains, visibility/resource kinds, conditional shapes, finite recipe/pattern domains and target outcomes from the snapshot.
5. Update generated JS, .d.ts, manifests and public declarations together; each later feature slice must extend these same projections and include affected conformance checks.
6. Expose canonical facts through existing compiler boundaries for AG-03/04/05; no second agent service/session. Version schema/ABI only for actual changes.

## Acceptance criteria

- [ ] All then-implemented domains/resources have sound generated projections and located diagnostics; future feature slices have one explicit extension/conformance contract.
- [ ] Compiler-invalid values remain rejected despite type casts or permissive external typings.
- [ ] Projection and AG ownership boundaries are documented and versioned consistently.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run generated declaration/manifest/diagnostic conformance and compiler-negative fixtures; compare all projections to canonical snapshot facts.

These checks are required future execution evidence, not results already obtained by creating this issue. Select relevant existing commands after inspecting the repository; do not invent supported commands or run broad unrelated suites by default.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep approved finite keywords, token/resource domains and compiler enforcement. Consumer tasks cannot authorize new vocabulary, private references, raw selectors or unrestricted CSS strings/numbers.
- Use one canonical Project Service/snapshot and revision-bound publication. Validate all applicable contexts through the same catalog; preserve source locations and property-specificity/reset semantics unless an explicit migration changes them.
- Keep application runtime limited to authenticated references and finite selections. Emit static CSS/assets; no runtime style injection, inline-style/custom-property transport or hidden global CSS workaround is an acceptable coverage repair.
- Browser claims attach to actual emitted/transformed CSS and exact target/subfeature evidence. Accepted syntax, generated CSS, computed behavior, host operation and clean archive installation are separate evidence classes.
- Preserve unrelated/concurrent changes and reviewed planning artifacts. Reinspect current source; listed new paths and definition fields are proposals. Coordinate shared-file edits with linked prerequisites.
- AG owns agent transports, task-efficiency evaluation and the exhaustive removal gate. CE supplies styling capabilities and canonical facts. Coordinate shared snapshots/CSP slices without claiming unrelated AG issues complete.

## Completion evidence

Close only with changed paths, exact commands/results, requirement-to-proof links, package/engine/revision identities, remaining limitations and an independent review for significant changes. Compilation alone does not prove an application outcome. Required skipped/quarantined/unexecuted or expected-failing checks remain blockers. Substantive changes to reviewed candidates invalidate affected verification/review and archive evidence.

