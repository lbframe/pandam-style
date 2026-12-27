# Issue #62: [CE-07.3] Qualify ordered fallbacks, reset semantics and complete cascade resolution

State: OPEN. Labels: qualification, core-evolution. Opened 2026-10-18T13:25:09Z, closed -.

## Objective

Make composed output deterministic and semantically correct across fallbacks, resets, logical properties, conditions and layer modes.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-07**; execution task: **CE-07.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-02, CAP-22, CAP-27, CAP-28, CAP-41.
- Source obligations: CE-07 work-package bullets 5, 6; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-07.2](https://github.com/lbframe/pandam-style/issues/58)
- [CE-03.3](https://github.com/lbframe/pandam-style/issues/55)
- [CE-01.2](https://github.com/lbframe/pandam-style/issues/45)
- [CE-02.3](https://github.com/lbframe/pandam-style/issues/48)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler fallback/resource lowering, atomic conflict and layer ordering; complete-candidate transformation fixtures

## Implementation deliverables

1. Add system-owned ordered fallback values; validate each alternative against grammar/categories and targets. Do not confuse parse-time fallback with an invalid custom-property value at computed-value time.
2. Complete conflict/reset behavior across shorthand/longhand, logical/physical, pseudo conditions, source composition, globals and native/lowered layers. Decide explicit `!important` policy, including its reversed layer precedence; refusing arbitrary suffix strings must not leave required system rules unclear.
3. Add system-owned ordered alternatives, validating each member and distinguishing parse-time fallback from invalid custom-property values at computed-value time.
4. Qualify shorthand/longhand, logical/physical, pseudo/environment conditions, source composition, globals and native/lowered layers under the chosen property-specificity contract.
5. Decide !important and reversed layer precedence, null/removal versus CSS resets, and all-property conflict effects if all is admitted.

## Acceptance criteria

- [ ] Native and transformed computed cascade agree for required fixtures, including inheritance and !important.
- [ ] Fallback order and invalid-value behavior are proven; no silent truncation or reset loss occurs.
- [ ] All applicable authoring contexts use the same conflict and condition semantics.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run focused composed-reference and computed-cascade matrices for direction, overlap, shorthand reset and layered/unlayered modes.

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

