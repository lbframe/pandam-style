# Issue #18: [AG-02.6] Implement the MCP adapter from the canonical operation registry

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:34:06Z, closed 2026-12-26T03:42:03Z.

## Objective

Expose discoverable LLM tools with identical authority and semantics to the SDK and CLI.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.6**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/17 — AG-02.5

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/agent/ MCP adapter, schemas, pinned transport dependencies and integration fixtures

## Implementation deliverables

1. Generate tool names/descriptions/input schemas and effect declarations from AG-01 rather than hand-maintaining parallel contracts.
2. Use the same attachment, request identity, revision/capability checks and cancellation behavior as the SDK/CLI.
3. Pin the actual MCP protocol/SDK versions and document the supported transport modes.
4. Handle negotiation, invalid arguments, denied mutations, payload limits, internal errors and redacted logs without response-channel contamination.

## Acceptance criteria

- [x] SDK, CLI and MCP pass one shared conformance suite for equivalent requests.
- [x] Tool discovery describes real implemented operations, prerequisites and effects.
- [x] Untrusted metadata/tool arguments cannot widen capabilities or trigger arbitrary configuration loading.
- [x] Disconnect/cancellation cleans up request resources without unintended publication.

## Targeted verification

Qualify each shipped MCP transport using pinned implementations and malformed/denied/stale/cancelled requests; compare normalized results with SDK/CLI.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.


