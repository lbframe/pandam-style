# Issue #36: [AG-12.3] Qualify release tarballs, all host modes and existing consumers

State: OPEN. Labels: agentic-optimizations, qualification. Opened 2026-10-18T11:36:54Z, closed -.

## Objective

Verify what will actually be published across all advertised integrations and static-CSS constraints.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-12**; execution task: **AG-12.3**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/34 — AG-12.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

Release-candidate tarballs; package exports/dependencies; SDK/CLI/MCP and host compatibility fixtures; consumer migration fixtures

## Implementation deliverables

1. Install exact candidate tarballs in clean fixtures and inspect files, exports, executable resources and dependency closure, keeping core free from agent tooling dependencies.
2. Qualify SDK/CLI/MCP plus Vite dev/prod, Rsbuild dev/prod, Next webpack dev/prod, Turbopack semantic-dev and Turbopack strict production separately.
3. For each host mode, verify same-owner attachment, concurrent builds, denied access, absent owner, stale descriptor, reconnect/shutdown and completed-build artifact-only behavior.
4. Verify CSP style-src self with static emitted CSS and no runtime style injection; exercise existing consumer upgrade/migration.
5. Pin actual host/tool versions, including latest published upstream capabilities used as evidence; do not claim support based solely on another tool's option.

## Acceptance criteria

- [ ] All advertised host/mode and transport cells have clean-install evidence tied to exact tarball/environment hashes.
- [ ] Static-CSS/CSP guarantees and previous consumer migrations pass.
- [ ] Package versions are coherent and internal @pandamstyle dependencies are exact; published files contain the required agent resources only.
- [ ] Unknown/unqualified compatibility is explicit and cannot be advertised as supported.

## Targeted verification

Use the actual release-candidate archives rather than workspace linking; retain per-cell commands, versions, outputs, package inspections and migration evidence. Requalify affected cells after candidate changes.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

