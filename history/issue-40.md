# Issue #40: [CE-00.1] Freeze the capability inventory, property dispositions and project profiles

State: CLOSED. Labels: qualification, core-evolution. Opened 2026-10-18T13:24:14Z, closed 2026-10-18T16:48:54Z.

## Objective

Turn the pinned 1,108-entry research inventory and 48 capability families into an auditable scope contract for real project profiles.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-00**; execution task: **CE-00.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-01, CAP-42, CAP-45.
- Source obligations: CE-00 work-package bullets 1; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- None. This is the first scope/evidence task; it does not change product behavior.

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

docs/research/core-evolution-*; proposed tests/core-evolution/ inventory/profile specifications; existing compiler policy and upstream sources as read-only evidence

## Implementation deliverables

1. Expand the research inventory into a versioned property/capability registry with the dispositions in the coverage matrix. Inspect extraction and emitted CSS as well as type declarations; missing type keys are not automatic gaps.
2. Classify every entry as a canonical property, normalized alias, system resource, scoped platform extension, deprecated/experimental entry, non-CSS syntax or incompatible runtime requirement.
3. Inspect real upstream extraction/emission as well as types. Retain StyleX 0.19.1, PandaCSS 2.2.0 and BCD 8.1.6 evidence; refresh current tags with full timestamped observations and review deltas rather than silently replacing the comparator.
4. Name accepted web, desktop renderer, content, forms, data, RTL, SVG/media, SSR and reusable-package profiles. Do not derive a support percentage from type occurrence counts.

## Acceptance criteria

- [ ] All inventory entries and CAP-01–CAP-48 have explicit dispositions, owners and proof-fixture requirements; none disappear from the denominator.
- [ ] Stable in-profile missing capabilities remain required implementation work; runtime-unbounded requirements and unsupported platforms remain visible limitations.
- [ ] The scope contract identifies source-format and browser-profile decisions that subsequent lots must close.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Validate the inventory/profile schema; reconcile source keys, aliases and counts with pinned sources; trace every CAP family to its expected proof record. No product behavior changes in this task.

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

