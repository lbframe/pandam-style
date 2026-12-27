# Issue #49: [CE-03.1] Bind typed size, opacity, stacking and other scalar token categories

State: OPEN. Labels: core-evolution. Opened 2026-10-18T13:24:37Z, closed -.

## Objective

Make approved typed tokens usable across complete property families while retaining current paths, visibility and category guarantees.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-03**; execution task: **CE-03.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-03, CAP-06, CAP-09, CAP-15, CAP-16, CAP-18, CAP-20.
- Source obligations: CE-03 work-package bullets 1, 2, 5; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-02.3](https://github.com/lbframe/pandam-style/issues/48)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler design-system tokens/registry/themes, property category bindings and token lowering

## Implementation deliverables

1. Bind `sizes`, `zIndices`, `opacities`, `borderWidths`, ratios, transforms, filters, gradients, assets and remaining required categories. Retain current category names such as `fontFamilies`; do not rename them to match Panda.
2. Support dimension tokens in px/rem/em/ch, percentages and approved modern viewport/container units. System definitions may contain validated `calc`/`min`/`max`/`clamp`/`minmax`/`repeat` compositions; consumer agents select their finite references. Validate nested references and dependencies.
3. Handle explicit defaults, `currentColor`, transparent/system colors and inherited variables with grammar-aware checks. A color accepted as text remains subject to target support for its actual color syntax.
4. Add sizes, zIndices, opacities, borderWidths, ratios and required transform/filter/gradient/asset domains without renaming existing fontFamilies or other established categories merely to match Panda.
5. Cover 6px and 12–18px icons/dots, 220px QR, 46ch/62ch/420px widths and all min/max/logical size bindings. Dimension expressions and modern units remain system-approved finite choices.
6. Validate explicit defaults, currentColor, transparency/system colors and nested calc/min/max/clamp/minmax/repeat references against property grammar and target facts.

## Acceptance criteria

- [ ] All original size/z-index/opacity cases compile through approved tokens in direct, state and recipe contexts.
- [ ] Wrong categories, invalid units/ranges and private consumer references fail; approved existing scalar shapes retain their meaning.
- [ ] Token identity and dependencies remain stable and target-aware.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run category/reference/value fixtures and exact original-request cases; inspect generated unions, variables and computed size/opacity/stacking behavior.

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

