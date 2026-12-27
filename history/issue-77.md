# Issue #77: [CE-15.1] Prepare migration contracts and exact versioned release-candidate archives

State: OPEN. Labels: qualification, core-evolution. Opened 2026-10-18T13:25:45Z, closed -.

## Objective

Prepare concrete migration guidance and immutable package candidates before final host/project qualification.

## Plan traceability

- Initiative: **core-evolution**; source lot: **CE-15**; execution task: **CE-15.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/39
- Capability families: CAP-35, CAP-48.
- Source obligations: CE-15 work-package bullets 1, 2, 3, 4; these obligations are included below.
- Reviewed plan: `docs/architecture/core-evolution-plan.md`, SHA-256 `b2e6778082f30a11b8a45e08737f416fba97082f81d70db48d9a0dc2aa5b4a65`; accepted candidate `1261517dbf910ec758a194d5b4da503795284bdf`, source baseline `415e05539fcb5d36a78226112b5cf488b200b1aa`.
- Independent acceptance: `docs/architecture/core-evolution-review.md`, recorded in `6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f`, verdict **ship**. Plan preparation wording is historical; implementation remains unstarted.
- Published sources: [reviewed plan](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-plan.md), [coverage matrix](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/architecture/core-evolution-coverage.md), [independent review](https://github.com/lbframe/pandam-style/blob/6e2b3fe8225e9dfd4a41bf39339fdee180e26c1f/docs/architecture/core-evolution-review.md), [machine inventory](https://github.com/lbframe/pandam-style/blob/1261517dbf910ec758a194d5b4da503795284bdf/docs/research/core-evolution-inventory.json).
- Comparator: StyleX **0.19.1**, PandaCSS **2.2.0**, MDN BCD **8.1.6**, checked 2026-10-18. Refresh exact upstream identities/deltas at qualification; obsolete `@pandacss/core@1.12.1` is not the v2 comparator.

This English execution contract is self-contained; implementation does not depend on an unpublished remote plan link. Proposed APIs/paths must be frozen in their owning lot, not assumed to exist in Alpha 1.

## Blocking prerequisites

- [CE-12.3](https://github.com/lbframe/pandam-style/issues/76)
- [CE-09.2](https://github.com/lbframe/pandam-style/issues/67)
- [CE-10.3](https://github.com/lbframe/pandam-style/issues/70)

These are finish-to-start implementation gates and must match native blocked-by links. Planning may proceed earlier. Product behavior changes require the frozen CE-00 baseline/budgets. Execution order is a reading order; it cannot override dependency or external-evidence gates.

## Owned scope and starting points

release package manifests/internal pins, migration/reference documentation, clean archive installation and package evidence tooling

## Implementation deliverables

1. Produce migration notes for property-domain format, numeric literal policy, tokens/resources, generated imports, condition syntax, cascade/reset behavior, target defaults, declaration/manifest changes and any ABI/protocol changes.
2. Keep a before/after fixture for the already migrated Alpha 1 component. Regenerate compiler-owned output; never require manual edits to generated files.
3. Qualify clean installs, exports, dependencies, licenses, source maps and static assets using the exact tarballs intended for publication. Supported modes must use those archives, not source/workspace substitutions.
4. The initial requested Alpha 2 release uses exact **0.1.0-alpha.2** for all released `@pandamstyle/*` packages together, including exact internal pins. If the channel/version is already occupied, resolve a new release identity explicitly; never overwrite a published artifact or mix Alpha 1/2 packages.
5. Document property-domain/numeric/resource/condition/cascade/target and generated manifest/type/API/ABI/protocol changes; preserve a before/after fixture for the already migrated Alpha 1 component.
6. Prepare all released @pandamstyle/* together at exact 0.1.0-alpha.2 with exact internal pins. If occupied, resolve a new identity explicitly; never overwrite or mix Alpha 1/2 packages.
7. Qualify basic clean archive installation, exports/dependencies/licenses/maps/assets; pass these exact archives to CE-13/14. This is preparatory candidate work, not publication or closure of the CE-15 lot.
8. Every subsequent substantive fix refreshes candidate digests and invalidates affected qualification; final review/publication is gated separately.

## Acceptance criteria

- [ ] Migration examples and existing-component compatibility are concrete and compiler-owned files are regenerated rather than patched.
- [ ] Candidate archives have coherent exact versions, pins and installation/export/dependency/license/resource evidence.
- [ ] The candidate identity and refresh protocol are usable by archive-backed host/project gates; no release or full parity is claimed yet.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

## Targeted verification

Build/package the release candidate, inspect archive contents and clean isolated installs, and run focused before/after migration fixtures. Retain exact archive hashes and commands.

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

