# Issue #82: [CE-14.1] Migrate the pinned project corpus and prove declaration expressibility

State: OPEN. Labels: qualification, core-evolution. Opened 2026-10-18T13:25:57Z, closed -.

## Objective

Account for every original declaration and validate actual migrated source against exact candidate packages.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-14**; execution task: **CE-14.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-45.
- Source obligations: CE-14 work-package bullets 1, 2; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-13.4](https://github.com/lbframe/pandam-style/issues/81)
- [CE-12.3](https://github.com/lbframe/pandam-style/issues/76)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

pinned core-evolution project migration fixtures, classifier outputs and approved design-system definitions; downstream edits only when separately authorized

## Implementation deliverables

1. Rerun the calibrated classifier against final archives and pinned project inputs. Report direct expressions, tokenization, semantic rewrites, missing vocabulary, unsupported compiler capability and target/runtime limitations. Every original declaration is accounted for; composites remain in the total.
2. A potential token binding is not a successful migrated declaration. Validate the actual authorized definition, generated code and emitted CSS. Missing project vocabulary and missing compiler support remain distinct failures.
3. Rerun the calibrated classifier and report direct expressions, tokenization, semantics-preserving rewrites, missing vocabulary, compiler gaps and target/runtime limitations.
4. Keep composites in the denominator and distinguish a potential token binding from a real authorized definition plus generated CSS.
5. Require zero unexpressible in-profile declarations across the accepted varied corpus, not only one consumer.

## Acceptance criteria

- [ ] All original declaration totals reconcile with immutable inputs and explicit categories.
- [ ] Actual migrated definitions/source compile and emit the intended CSS; missing vocabulary is distinct from compiler or target gaps.
- [ ] No workaround or profile reclassification silently removes a required stable capability.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Execute classifier and archive-backed migrations on pinned inputs; compare source-to-generated declarations and report every remaining gap as a blocker or explicit architectural limitation.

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

