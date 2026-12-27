# Issue #41: [CE-00.2] Build the project proof corpus and recover the declaration classifier

State: CLOSED. Labels: qualification, core-evolution. Opened 2026-10-18T13:24:17Z, closed 2026-10-18T20:58:26Z.

## Objective

Create reproducible positive/negative application fixtures and a declaration measurement that cannot confuse expressibility with rendered fidelity.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-00**; execution task: **CE-00.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-45.
- Source obligations: CE-00 work-package bullets 3, 4, 5; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-00.1](https://github.com/lbframe/pandam-style/issues/40)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

proposed tests/core-evolution/ fixtures and tools/coverage/ classifier; existing consumer integration evidence and semantic fixtures

## Implementation deliverables

1. Recover the declaration classifier described by the integration note, or reconstruct a parser-based classifier and calibrate it against the original 343/1,559 inputs. Keep the existing visual/CSP badge comparison separate. If generated inputs cannot be recovered, report the baseline as unavailable and freeze replacement inputs; do not relabel new counts as a reproduced run.
2. Include application shells, forms, notices/empty states, dense data grids, content/marketing, RTL/vertical text, SVG/media, SSR and component libraries. Cover pointer, touch, keyboard, error/loading/disabled and high-contrast states.
3. Define success per fixture: accepted vocabulary, expected CSS, computed geometry, text wrapping, state behavior, accessibility and CSP expectations. Preserve negative fixtures for wrong categories, private resources, unknown selectors, raw styles, runtime values and mixed design systems.
4. Recover the policy-classifier script or reconstruct and calibrate a parser-based replacement. The versioned pandamstyle-compare.mjs is a badge rendering/CSP comparison, not that classifier.
5. Retain reported baseline accounting: 343 = 212 directly expressible + 37 composite rewrites + 94 gaps; 1,559 = 1,111 + 124 + 324. If original generated inputs are unavailable, disclose that and pin replacement inputs without claiming reproduction.
6. Define independent layout, text, state, keyboard, accessibility and CSP oracles; keep compiler acceptance, vocabulary gaps and unsupported behavior separate.

## Acceptance criteria

- [ ] The corpus covers the named project profiles and interaction/accessibility states, with immutable inputs and independently checkable expected outcomes.
- [ ] Every declaration is accounted for, including composites; arbitrary raw values, private resources, unknown selectors and mixed-system references have negative fixtures.
- [ ] Classifier provenance and calibration limits are explicit; rendered/behavioral proof remains a separate gate.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run focused classifier/parser fixtures and reconcile all baseline categories; inspect one positive, boundary and negative case per project profile and oracle class.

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

