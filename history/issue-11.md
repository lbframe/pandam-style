# Issue #11: [AG-02.1] Implement authenticated access to the existing compiler owner

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:33:02Z, closed 2026-12-06T00:08:17Z.

## Objective

Let agent clients use the session already owned by the host without creating another publishing authority.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-02**; execution task: **AG-02.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1
- https://github.com/lbframe/pandam-style/issues/10 — AG-13.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/api/ owner bridge and discovery descriptor; output-lease.js exclusion semantics

## Implementation deliverables

1. Add an owner-controlled bridge that dispatches operations through the existing Project Service with serialized coordination, identity/revision checks and host-issued capabilities.
2. Keep the output-lease socket exclusively for writer exclusion: it is not an RPC endpoint.
3. Publish a project/session/endpoint/protocol descriptor in an unwatched cache separate from canonical artifacts; add authenticated handshake, local access control, bounded requests and stale-descriptor cleanup.
4. Treat the descriptor as discovery data, not authentication; prevent clients from assigning their own capabilities.
5. Specify attached and explicitly requested standalone-owner modes; standalone acquires the normal lease and loads configuration only under task authority.
6. Discovery never launches a compiler. Without an owner, label observable artifact freshness and return owner-required for live operations; failed attachment never starts a fallback writer.

## Acceptance criteria

- [ ] Attached requests reach the same session/validation/publication authority as host compilation.
- [ ] Unauthorized, stale, malformed, oversized and incompatible-protocol requests fail structurally.
- [ ] Read-only discovery does not execute configuration or open a compiler; standalone ownership is explicit and lease-protected.
- [ ] Descriptor lifecycle, endpoint permissions, shutdown and reconnection preserve identity and prevent a second writer.

## Targeted verification

Exercise simultaneous host/client operations, lease contention, forged capability/descriptor data, absent/dead owners, reconnect and cleanup. Verify no canonical artifact/watcher pollution from discovery descriptors.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

