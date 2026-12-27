# Issue #37: [AG-12.4] Publish the reviewed release, changelog, migration and qualification evidence

State: OPEN. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:37:03Z, closed -.

## Objective

Close the initiative only after all lots and frozen delivery gates are satisfied by the exact published artifacts.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-12**; execution task: **AG-12.4**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/35 — AG-12.2
- https://github.com/lbframe/pandam-style/issues/36 — AG-12.3

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

Release metadata, package versions/internal pins, changelog/migration, registry publication and final proof matrix

## Implementation deliverables

1. Assemble every lot/workflow proof, AG-13 closure, frozen evaluation comparison, host/consumer/tarball evidence and independent final review.
2. Document every changed operation/protocol/output/export and breaking migration; version protocol/runtime ABI only according to actual semantic/format changes.
3. Prepare coherent package versions with exact internal dependencies, immutable candidate checksums and publication order/verification.
4. Publish the authorized release artifacts and changelog, then verify registry tarballs, installed entry points and reported versions match the reviewed candidate.
5. If any candidate changes after review, invalidate affected proofs and obtain fresh independent review before completion.

## Acceptance criteria

- [ ] All AG-00 through AG-13 tasks and their blocking findings are closed with evidence.
- [ ] Published artifacts match the qualified candidate and contain no exclusively human-facing surface.
- [ ] Changelog/migration and protocol/version decisions are explicit and usable by agents.
- [ ] Release is not declared complete on compilation alone, an unrun LLM gate or an unqualified host mode.

## Targeted verification

Read back registry/package/release metadata and verify archive checksums plus a clean installation. Record final independent verdict and requirement-to-proof matrix; leave the issue open if any required publication or verification remains.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

