# Issue #33: [AG-13.3] Close the removal gate against final distributed package contents

State: CLOSED. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:36:27Z, closed 2026-12-26T22:52:11Z.

## Objective

Prove that removal holds at the publication boundary and block release until every decision is resolved.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-13**; execution task: **AG-13.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/32 — AG-13.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

AG-13 inventory; package file lists and release-candidate tarballs; migration and distributed docs

## Implementation deliverables

1. Build an evidence matrix linking each removed/retained surface to source and packed-file/export/dependency observations.
2. Inspect generated clients, bundled code, copied docs, optional dependencies and stale build outputs for leftover human-only surfaces.
3. Check that replacements and breaking-change migration are coherent across packages and hosts.
4. Record the exact candidate hashes; any later packaging/source change invalidates affected evidence and requires rechecking.

## Acceptance criteria

- [ ] Inventory is complete with no unresolved removal entry or unjustified retention.
- [ ] No human mode, legacy display path or dead display dependency ships in final tarballs.
- [ ] Machine replacements and migration cover all removed public formats/exports.
- [ ] AG-12 is explicitly blocked while this gate remains open; source-only deletion is insufficient.

## Targeted verification

Inspect freshly packed candidate contents/exports/dependency closures and clean installation behavior; rerun evidence when candidate hashes change.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

