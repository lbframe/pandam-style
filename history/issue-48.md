# Issue #48: [CE-02.3] Normalize approved composites and canonical property conflict families

State: OPEN. Labels: core-evolution. Opened 2026-10-18T13:24:34Z, closed -.

## Objective

Lower finite approved composites to one validated IR without losing reset, direction or conflict behavior.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-02**; execution task: **CE-02.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-04, CAP-09, CAP-18, CAP-27, CAP-28.
- Source obligations: CE-02 work-package bullets 5, 6; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-02.2](https://github.com/lbframe/pandam-style/issues/47)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler engine/lowering and atomic preprocessing; property conflict metadata and source-location mapping

## Implementation deliverables

1. Normalize approved shorthands and bundles to validated longhands/IR while preserving all reset semantics. A refused free composite can still have a finite resource equivalent. Cover `flex: none`, approved flex tuples, border/background/font/animation/transition and side/logical variants.
2. Register property conflict families, aliases and direction behavior once; preserve source locations through expansion and report all relevant errors.
3. Cover flex none and approved 1 1 0% equivalence plus border/background/font/animation/transition and side/logical bundles.
4. Preserve all shorthand reset effects, source locations and applicable longhand validation; no free composite string becomes a bypass.
5. Register aliases, conflict families and logical/physical direction behavior once. Preserve property-specificity semantics unless a documented versioned migration changes them.

## Acceptance criteria

- [ ] Approved shorthand/resource forms and explicit longhands produce equivalent relevant computed behavior, including reset effects.
- [ ] Normalization cannot hide invalid nested values or discard diagnostic locations.
- [ ] Conflict metadata is shared by validation, lowering and reference composition.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run normalization and composition cases for order, reset, aliases and RTL/vertical logical properties; compare validated IR and emitted declarations.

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

