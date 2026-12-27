# Issue #32: [AG-13.2] Remove exclusively human-facing code, exports, options and documentation

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:36:17Z, closed 2026-12-26T19:07:20Z.

## Objective

Complete the mandatory removal after equivalent agent contracts and workflows are available.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-13**; execution task: **AG-13.2**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/10 — AG-13.1
- https://github.com/lbframe/pandam-style/issues/14 — AG-02.2
- https://github.com/lbframe/pandam-style/issues/15 — AG-02.3
- https://github.com/lbframe/pandam-style/issues/16 — AG-02.4
- https://github.com/lbframe/pandam-style/issues/18 — AG-02.6
- https://github.com/lbframe/pandam-style/issues/31 — AG-11.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

All removal entries from AG-13.1, including Vite overlay, CLI output/formatters, public exports/options, host docs and dead dependencies

## Implementation deliverables

1. Delete the diagnostic DOM overlay and its exclusively display-serving styles/events/dependencies.
2. Delete pretty/plain terminal paths, mixed PMS_JSON: output, prose/stack-only expected error interfaces and exclusively human formatting exports/options.
3. Remove superseded manual instructions and every other confirmed exclusively human-facing surface in the inventory across all hosts.
4. Remove obsolete tests/snapshots, configuration flags and dependencies; keep agent-useful explanations structured and retain utility-backed types/maps/HMR/browser tooling.
5. Document breaking format/export/behavior changes and agent migration; do not leave a human mode or dormant legacy display path.

## Acceptance criteria

- [ ] Every inventory removal entry is closed with source evidence and its agent replacement where required.
- [ ] Expected errors remain fully machine-readable, including bootstrap/configuration failures.
- [ ] No exclusively human display path or dead dependency remains in source exports or package manifests.
- [ ] Retained surfaces have specific agent-use evidence, not presumed developer convenience.

## Targeted verification

Search all inventory signatures and public entry points; inspect dependency changes and targeted replacement conformance. Obtain an independent review of removal completeness.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

