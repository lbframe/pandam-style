# Issue #81: [CE-13.4] Close browser, embedded-engine and restrictive-CSP qualification gates

State: OPEN. Labels: qualification, core-evolution. Opened 2026-10-18T13:25:55Z, closed -.

## Objective

Prove advertised profiles and CSS delivery under style-src self without runtime style transport or unsupported engine claims.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-13**; execution task: **CE-13.4**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-36, CAP-37, CAP-38, CAP-39, CAP-40, CAP-41, CAP-42, CAP-44.
- Source obligations: CE-13 work-package bullets 5, 6, 7; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-13.1](https://github.com/lbframe/pandam-style/issues/78)
- [CE-13.2](https://github.com/lbframe/pandam-style/issues/79)
- [CE-13.3](https://github.com/lbframe/pandam-style/issues/80)
- [CE-12.3](https://github.com/lbframe/pandam-style/issues/76)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

cross-browser/mobile/Electron and dev/build CSP fixtures; affected host clients only through coordinated AG-13 scope

## Implementation deliverables

1. Exercise production and development CSS delivery under `style-src 'self'`, with style-src-attr/style-src-elem behavior where applicable. Detect violations and any CSSOM/inline-style writes; do not silently relax CSP or add a nonce requirement to make a fixture pass.
2. Test actual Electron/Chromium and mobile WebKit profiles where announced. Playwright's WebKit is useful coverage but not proof of every Safari/iOS version. Retain evidence for actual claimed engines or mark them unqualified.
3. Keep application style delivery separate from AG-13 overlay removal while ensuring inherited development clients cannot invalidate the CSP claim. A violating development display path blocks that host's CSP gate until its removal/replacement is delivered and linked to AG-13; its ownership is not permission to ignore the failure. Other CE work can proceed independently.
4. Observe dev and production style-src/style-src-attr/style-src-elem behavior, violations and CSSOM/inline writes. No relaxed CSP or added nonce requirement can make a fixture pass.
5. Use actual announced Electron/Chromium and Safari/iOS evidence; Playwright WebKit is useful but not proof of every Safari/iOS release.
6. External conditional gate: inherited display/client CSP violations block the affected host until the exact removal/replacement slice is accepted and linked to AG-13 (#32). Coordinate that slice without requiring or claiming completion of the entire unrelated AG initiative.

## Acceptance criteria

- [ ] Every advertised browser/profile/host combination has native, verified equivalent or explicit incompatible outcomes and no unknown required support.
- [ ] CSP passes in valid and relevant failure/reload paths with static linked CSS/assets and no runtime style injection.
- [ ] Any inherited client/display violation has resolved linked AG-13 evidence before the corresponding host can be qualified.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run exact browser/embedded-engine behavior and restrictive-CSP matrices for all required lifecycle/state paths; retain securitypolicyviolation and style-write observations.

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

