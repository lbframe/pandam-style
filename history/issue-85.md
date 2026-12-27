# Issue #85: [CE-15.2] Accept the complete capability proof matrix and independent final release review

State: OPEN. Labels: qualification, core-evolution. Opened 2026-10-18T13:26:05Z, closed -.

## Objective

Require complete accepted core-evolution scope and fresh independent review before publication.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-15**; execution task: **CE-15.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-01, CAP-36, CAP-41, CAP-42, CAP-45, CAP-46, CAP-47, CAP-48.
- Source obligations: CE-15 work-package bullets 5, 7; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-14.3](https://github.com/lbframe/pandam-style/issues/84)
- [CE-13.4](https://github.com/lbframe/pandam-style/issues/81)
- [CE-00.4](https://github.com/lbframe/pandam-style/issues/43)
- [CE-15.1](https://github.com/lbframe/pandam-style/issues/77)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

release requirement-to-proof matrix, final immutable candidate and independent acceptance review records

## Implementation deliverables

1. An intermediate Alpha 2 may ship a fully qualified compatibility slice only if its scope and remaining CE work are explicit. It does not close this plan or assert complete upstream parity. Full core evolution closes only when the completion contract and all accepted capability/profile gates pass.
2. Keep core evolution distinct from AG delivery: no claim that agent operation transports or human-surface removal are complete because CSS coverage shipped.
3. Reconcile all CE-00–15 predecessors, CAP-01–CAP-48, original-request cases, accepted profiles and frozen budgets with exact candidate evidence.
4. An intermediate qualified Alpha 2 slice cannot close this full-scope gate or assert complete upstream parity; any staged release needs its own explicit scope/evidence and leaves remaining CE work open.
5. Keep AG operations, efficiency evaluation and human-surface removal claims separate; shared CSP fixes need their own linked evidence.
6. The reviewer is independent and fresh; corrections require renewed affected verification/review and matching final archive digests.

## Acceptance criteria

- [ ] All required implemented profiles/capabilities have sound current proof, zero in-profile expressibility gaps and no unresolved blocking review findings.
- [ ] No skipped/unexecuted/quarantined/expected-failing required check is treated as a pass.
- [ ] The exact final archives and release claims match the reviewed candidate; full CE closure is distinct from any staged release.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Audit the complete proof DAG and archive identities; execute required affected release gates and obtain a fresh independent final verdict on the immutable candidate.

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

