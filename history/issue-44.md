# Issue #44: [CE-01.1] Define deterministic browser targets and feature-level capability outcomes

State: CLOSED. Labels: qualification, core-evolution. Opened 2026-10-18T13:24:23Z, closed 2026-10-21T22:09:57Z.

## Objective

Establish one compiler-owned browser/platform contract based on emitted features and actual target evidence.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-01**; execution task: **CE-01.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-26, CAP-37, CAP-38, CAP-39, CAP-40, CAP-41.
- Source obligations: CE-01 work-package bullets 1, 2, 3, 4, 6; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-00.3](https://github.com/lbframe/pandam-style/issues/42)
- ~~AG-00.3 (#7)~~ — cross-initiative edge removed on 2026-10-19 with the AG orchestrator's agreement: AG-00.3 evaluates the frozen, digest-bound `alpha1` archive (`benchmarks/core-evolution/epochs/alpha1/manifest.v1.json`), so CE changes on `main` cannot contaminate it. Conditions: CE never modifies `benchmarks/agentic/` without synchronization, never modifies the `alpha1` store or manifest (corrections go to a new versioned record), and expresses product evolutions as new epochs, never as edits to `alpha1` expectations.

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler design-system/snapshot target contracts; public compiler declarations; target/profile fixtures and support records

## Implementation deliverables

1. Define project targets and named profiles, including modern evergreen web, mobile Safari/iOS and embedded Chromium/WebView where announced. Record exact resolved versions, Browserslist/data versions and configuration provenance. IE and obsolete engines require an explicit incompatibility disposition; no broad promise follows from accepting old target syntax.
2. Freeze the default profile using the accepted project corpus and measured feature floor. Do not copy either upstream's headline browser numbers.
3. Add per-feature states: native, transformed with proof, equivalent fallback, incompatible, unknown. Separate compiler recognition and browser evidence.
4. Track property values, units, selectors, rule resources and combinations: layers, `:has`, container query kinds/units, `@property`, intrinsic sizes, `text-wrap` keywords, colors, masks, anchors, scopes and transition APIs.
5. Decide structured warning/error policy: an unavailable required capability without an approved equivalent fails the target profile. Optional progressive enhancement must be declared by the system author with a fallback policy.
6. Resolve target configuration and exact data versions deterministically; freeze the default profile from the accepted corpus, including mobile Safari/iOS and embedded engines where announced.
7. Distinguish native, transformed-with-proof, equivalent-fallback, incompatible and unknown outcomes per property value, selector, unit, rule resource and relevant combination.
8. A required unsupported capability without an approved equivalent fails its profile. Optional enhancement requires system-author policy; no dependency range or Playwright engine implies actual Safari/iOS support.

## Acceptance criteria

- [ ] Target resolution, provenance and schema are versioned and deterministic.
- [ ] Property support is not substituted for keyword/subfeature support; browser bugs and partial implementations remain visible.
- [ ] Warning/error and enhancement/fallback policies are exercised by positive and incompatible target cases.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Check target-resolution and capability-record fixtures, including layers, :has(), containers, text-wrap keywords, typed variables, colors, anchors, scopes and transition API distinctions.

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



