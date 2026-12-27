# Issue #78: [CE-13.1] Requalify existing host modes, SSR, hydration and CSS asset delivery

State: OPEN. Labels: qualification, core-evolution. Opened 2026-10-18T13:25:48Z, closed -.

## Objective

Prove the evolved compiler and exact candidate archives work in each announced host mode without alternate policy or duplicate ownership.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-13**; execution task: **CE-13.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-30, CAP-35, CAP-42, CAP-44.
- Source obligations: CE-13 work-package bullets 1, 4; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-15.1](https://github.com/lbframe/pandam-style/issues/77)
- [CE-12.2](https://github.com/lbframe/pandam-style/issues/75)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

packages/vite, next and rsbuild host lifecycle/asset routing; existing host qualification harnesses and SSR fixtures

## Implementation deliverables

1. Requalify Vite 8.3.1 dev/build, Rsbuild/Rspack dev/build, direct Next webpack dev/build, Turbopack semantic development and strict production individually. Pin their exact Node/OS/package combinations; do not widen support from peers.
2. Qualify SSR/RSC/hydration, lazy routes, code splitting, public base paths, external definitions, static site output and multiple compiler environments. Serve complete first-paint styles and eliminate stale/deleted resources.
3. Qualify Vite 8.3.1 dev/build, Rsbuild/Rspack dev/build, direct Next webpack dev/build, Turbopack semantic-dev and strict production separately with exact Node/OS/package pins.
4. Cover SSR/RSC/hydration, lazy routes, code splitting, non-root base paths, external definitions, static output and multiple compiler environments.
5. Use the candidate tarballs prepared in CE-15.1. Any substantive fix requires refreshed archives and affected qualification before final acceptance.

## Acceptance criteria

- [ ] Each announced mode has exact artifact/environment and lifecycle evidence, including complete first-paint CSS and no stale/deleted resources.
- [ ] SSR/hydration/module and CSS identities agree; manifest peers are not treated as qualification.
- [ ] Hosts retain one compiler owner and route assets/source lifecycle through public interfaces.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Run the exact archive-backed per-host dev/build/SSR/HMR matrices; retain startup, reload, hydration, CSS-load and asset identity outputs.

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

