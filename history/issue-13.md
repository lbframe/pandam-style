# Issue #13: [AG-03.2] Generate semantic projections with independent discovery and compilation hashes

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:33:20Z, closed 2026-12-06T07:45:12Z.

## Objective

Expose faithful metadata through canonical projections with precise invalidation semantics.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-03**; execution task: **AG-03.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/12 — AG-03.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/design-system/registry/snapshot.js; packages/compiler/src/artifacts/; generated types and context/index invalidation

## Implementation deliverables

1. Project metadata from the canonical registry into tooling manifests, operation results and generated declarations instead of maintaining a second registry.
2. Separate discovery metadata fingerprints from compilation-affecting fingerprints.
3. Define invalidation of search indexes, operation results, generated types and context references for descriptive and behavioral changes.
4. Skip CSS recompilation for metadata-only changes only where independence is established; invalidate affected discovery data immediately.

## Acceptance criteria

- [ ] All projections preserve identity, declared metadata and visibility consistently.
- [ ] Metadata-only changes refresh discovery without unnecessary CSS regeneration where proven safe.
- [ ] Behavioral changes invalidate every affected compilation/discovery projection.
- [ ] Generated artifacts are derived from authoritative definitions and are not manually edited.

## Targeted verification

Compare projection parity and identity across metadata-only, value, reference, visibility and definition changes; assert CSS/type/index/context invalidation behavior.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

