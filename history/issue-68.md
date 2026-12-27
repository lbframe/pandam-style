# Issue #68: [CE-10.1] Extend recipes and slots with finite responsive selections and compound semantics

State: OPEN. Labels: core-evolution. Opened 2026-10-18T13:25:22Z, closed -.

## Objective

Use expanded vocabulary throughout recipes/slots/compounds and provide correct finite responsive variant behavior.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-10**; execution task: **CE-10.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-31, CAP-32, CAP-47.
- Source obligations: CE-10 work-package bullets 1, 2, 6; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-03.3](https://github.com/lbframe/pandam-style/issues/55)
- [CE-04.2](https://github.com/lbframe/pandam-style/issues/52)
- [CE-05.1](https://github.com/lbframe/pandam-style/issues/59)
- [CE-06.2](https://github.com/lbframe/pandam-style/issues/66)
- [CE-07.3](https://github.com/lbframe/pandam-style/issues/62)
- [CE-08.2](https://github.com/lbframe/pandam-style/issues/64)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler recipe validation/compilation, generated finite selectors and core recipe selection only where required

## Implementation deliverables

1. Make expanded domains available to existing recipes, slots and compounds; preserve defaults, boolean false, ordering, visibility and collision rules.
2. Add precompiled responsive variant selections using finite registered axes and conditions. Define compound interaction explicitly. The upstream Panda compound/responsive restriction is a minimum limitation to disclose, not a reason to silently produce wrong CSS. If the accepted corpus needs the combination, implement and prove its finite condition-state semantics.
3. Budget finite expansion and provide an actionable compile-time failure for excessive state spaces; never truncate variants silently.
4. Preserve defaults, boolean false, ordering, visibility and collision rules with expanded resource domains.
5. Define responsive compound interaction explicitly; Panda's restriction must be disclosed, and any corpus-required combination needs proven finite condition-state semantics.
6. Budget finite expansion and report excessive state spaces with actionable compile-time diagnostics; never truncate combinations.

## Acceptance criteria

- [ ] Recipe and slot selections preserve existing defaults and conflict semantics.
- [ ] Required responsive/compound cases are correct and fully precompiled; unsupported combinations cannot silently produce incorrect CSS.
- [ ] Expansion budgets and errors are measurable and generated types match compiler constraints.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run recipe/default/boolean/slot/compound and responsive intersection cases; inspect runtime finite selection, CSS completeness and expansion-bound failures.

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

