# Issue #75: [CE-12.2] Prove resource-aware identities and full versus incremental output equivalence

State: OPEN. Labels: qualification, core-evolution. Opened 2026-10-18T13:25:41Z, closed -.

## Objective

Seal one correct canonical generation for the complete evolved language and prove incremental output matches clean output.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-12**; execution task: **CE-12.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-28, CAP-35, CAP-41, CAP-44, CAP-46.
- Source obligations: CE-12 work-package bullets 3, 4, 5; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-12.1](https://github.com/lbframe/pandam-style/issues/74)
- [CE-00.4](https://github.com/lbframe/pandam-style/issues/43)
- [CE-04.3](https://github.com/lbframe/pandam-style/issues/56)
- [CE-05.1](https://github.com/lbframe/pandam-style/issues/59)
- [CE-05.2](https://github.com/lbframe/pandam-style/issues/60)
- [CE-05.3](https://github.com/lbframe/pandam-style/issues/61)
- [CE-05.4](https://github.com/lbframe/pandam-style/issues/53)
- [CE-06.2](https://github.com/lbframe/pandam-style/issues/66)
- [CE-07.3](https://github.com/lbframe/pandam-style/issues/62)
- [CE-08.2](https://github.com/lbframe/pandam-style/issues/64)
- [CE-09.2](https://github.com/lbframe/pandam-style/issues/67)
- [CE-10.3](https://github.com/lbframe/pandam-style/issues/70)
- [CE-11.1](https://github.com/lbframe/pandam-style/issues/71)
- [CE-11.2](https://github.com/lbframe/pandam-style/issues/72)
- [CE-11.3](https://github.com/lbframe/pandam-style/issues/73)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler project/session/cache/graph, artifact metadata/publication and CSS/source-map finalization

## Implementation deliverables

1. Include policy/domain/target/transform/resource inputs in semantic hashes, caches, dependency graphs, accepted snapshots and artifact-set identity. Invalidate changes to resource references, conditions, fonts/assets and themes.
2. Prove clean/full output equals incremental output for definition/source edits, additions, deletion, rename, target changes and failed revisions. Prevent stale rules, ghost resources, namespace collisions and cross-project cache leakage.
3. Transform final CSS before sealing artifact digests; preserve traceable source maps and host final-asset identity. Stable semantic IDs must not depend on local checkout paths or request ordering.
4. Hash policy/domain/target/transform/resource inputs and invalidate condition/theme/font/asset/keyframe/external-definition dependencies.
5. Exercise edits/add/delete/rename, target changes, invalid revisions, project isolation and failed publication without ghost rules or stale resources.
6. Apply complete-candidate transformations before final CSS/publication digests; preserve source maps and host final-asset provenance independent of checkout paths/request order.

## Acceptance criteria

- [ ] Clean and incremental modules/types/manifests/CSS/maps agree for every required mutation class.
- [ ] No cross-project leakage, stale resource, namespace collision or invalid-revision artifact is published.
- [ ] Canonical and host final-asset identities have a verified documented relationship.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run full/incremental metamorphic and publication/failure matrices across all capability slices, including transformed targets and asset/resource deletion.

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

