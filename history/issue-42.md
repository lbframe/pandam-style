# Issue #42: [CE-00.3] Preserve Alpha 1 baselines and freeze performance and output budgets

State: CLOSED. Labels: qualification, core-evolution. Opened 2026-10-18T13:24:19Z, closed 2026-10-19T01:28:02Z.

## Objective

Freeze comparable original artifacts and measurable non-regression gates before changing product behavior.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-00**; execution task: **CE-00.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-47.
- Source obligations: CE-00 work-package bullets 2, 6; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-00.2](https://github.com/lbframe/pandam-style/issues/41)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

existing benchmark/qualification tooling; proposed baseline manifests, immutable archives and core-evolution measurement outputs

## Implementation deliverables

1. Pin original package tarballs, repository commit, lockfiles, source corpora, browser engines, fonts, assets and host versions. Preserve an executable Alpha 1 baseline for AG-00 even if core evolution lands first. AG evaluation must still run against that unchanged artifact; compare epochs explicitly.
2. Freeze non-regression budgets before product changes: full/incremental time, memory, CSS/module bytes, rule/variant growth and runtime selection cost. Record hardware, repetitions and threshold rationale. Reuse existing tooling where its measurements fit; do not invent success numbers in the plan.
3. Pin original tarballs, commit, lockfiles, hosts, engines, fonts/assets and corpus inputs. Preserve an executable unchanged Alpha 1 artifact for AG-00 even if CE implementation lands first; name the baseline and evolved epochs separately.
4. Measure full/incremental compile time, memory, CSS/module bytes, rule and variant growth and finite runtime selection cost. Record hardware, repetitions, raw results and threshold rationale.
5. Coordinate with AG-00 issues #5–#7 without treating CE measurements as completion of the multi-model agent-efficiency baseline.

## Acceptance criteria

- [ ] Original package/source artifacts and environments can be reconstructed and are digest-bound.
- [ ] Budgets and methodology are versioned before product behavior changes; unsupported metrics remain unknown and retrospective gate weakening cannot pass a release.
- [ ] Later AG evaluation can still execute against the unchanged original artifact and report its separate epoch.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Replay the baseline from frozen inputs using relevant existing tooling; verify archive/input digests and repeated measurement consistency. Do not run unrelated broad gates without a reason.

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

