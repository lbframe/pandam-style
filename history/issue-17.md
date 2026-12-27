# Issue #17: [AG-02.5] Ship the compiler agent SDK and machine-only CLI package

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:33:57Z, closed 2026-12-26T02:14:14Z.

## Objective

Let an agent discover, query and check projects through supported SDK and CLI entry points without custom integration.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.5**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/11 — AG-02.1
- https://github.com/lbframe/pandam-style/issues/10 — AG-13.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler agent subpath/types/exports; packages/agent/ (new); package manifests and executable entry points

## Implementation deliverables

1. Expose the SDK via a compiler subpath and add @pandamstyle/agent for CLI/MCP tooling, keeping tooling dependencies outside core.
2. Implement CLI calls over AG-01 operations and owner attachment/explicit standalone semantics; pin transport/schema dependencies exactly.
3. Use one machine envelope for success, expected errors and bootstrap failures, with bounded redacted technical logs on a separate channel.
4. Support operation/schema/capability discovery, compact/detail selection, cancellation and declared mutation effects.
5. Replace mixed pretty/plain/PMS_JSON: paths when the equivalent machine contracts are available; do not add a human mode.

## Acceptance criteria

- [x] SDK and CLI return semantically equivalent validated results for the same revision/capabilities.
- [x] Every expected failure, including pre-session errors, is parseable without interpreting prose or stack traces.
- [x] Discovery is read-only and failed attachment cannot spawn an implicit owner/build.
- [x] Application core runtime receives no compiler transport, evaluation or search dependency.

## Targeted verification

Run SDK/CLI parity and process-level stdout/stderr/exit-code checks on malformed input, bootstrap failure, denial, stale state, cancellation and success; inspect exports and dependency graphs.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


