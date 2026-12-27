# Issue #47: [CE-02.2] Enforce CSS grammar, finite numeric domains and safe value serialization

State: OPEN. Labels: core-evolution. Opened 2026-10-18T13:24:31Z, closed -.

## Objective

Validate approved values by property and context, preserving a closed finite consumer language.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-02**; execution task: **CE-02.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-01, CAP-02, CAP-20.
- Source obligations: CE-02 work-package bullets 2, 3, 4, 7; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-02.1](https://github.com/lbframe/pandam-style/issues/46)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

compiler property validators, registry validation, lowering value serialization and structured diagnostics

## Implementation deliverables

1. Validate values against property grammar and numeric/unit applicability. Normalize canonical spelling and numeric zero without treating every CSS numeric string as a token reference or every number as a pixel length.
2. Replace continuous/infinite opacity/flex ranges with explicit approved domains in the new contract; include their Alpha 1 source migration.
3. Define finite CSS-wide keywords, null/removal, unknown properties, vendor extensions, custom-property ownership and malformed definition diagnostics.
4. Qualify escapes, comments, CSS token boundaries, unsafe serialization, accidental `!important`, malicious-looking resource text and non-finite values. Build configuration authority does not excuse malformed CSS output.
5. Implement per-property numeric/unit applicability, canonical spelling and zero normalization; do not treat all numbers as pixels or every numeric string as a valid value.
6. Replace continuous/infinite opacity/flex ranges with approved domains and versioned Alpha 1 migration; validate CSS-wide keywords, null/removal and custom-property ownership.
7. Exercise negative lengths in offsets versus forbidden negative padding/width, wrong categories/private references, non-finite values, comments/escapes, malformed CSS boundaries and unexpected !important.

## Acceptance criteria

- [ ] Allowed and forbidden values behave consistently in every applicable authoring context, with source-located structured diagnostics.
- [ ] Definition authors cannot accidentally serialize malformed CSS; consumer casts or typecheck success cannot bypass compiler policy.
- [ ] Numeric-policy and value-shape breaks have executable before/after migration examples.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run positive/negative grammar, numeric, unit, serialization and authority fixtures; compare generated type acceptance with authoritative compiler outcomes.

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

