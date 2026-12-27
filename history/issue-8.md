# Issue #8: [AG-01.1] Define the canonical agent operation registry and machine protocol

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:32:34Z, closed 2026-10-22T06:39:15Z.

## Objective

Make one operation contract authoritative for all agent entry points and transports.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-01**; execution task: **AG-01.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/7 — AG-00.3

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ (new); packages/compiler/src/protocol/; packages/compiler/types/; packages/compiler/src/api/

## Implementation deliverables

1. Define discover/query/describe/context/check/repair/extend/impact/publish plus session and installation/audit/migration/measurement operations, their inputs, outputs, preconditions, effects, capabilities, cancellation and retry behavior.
2. Generate runtime validation, types and tool descriptions from the same registry; inventory existing API side effects before adapting them.
3. Specify protocol/operation/request identities, available project/session/revision/design-system identities, result, diagnostics, references and revision-bound pagination.
4. Represent success, invalid input, constraint violation, unsupported capability, denied access, stale revision, cancelled and internal error, including bootstrap/configuration failures.
5. Define compact/detail projections, payload limits, capability negotiation and operation-schema discovery; keep validation completeness independent of presentation truncation.

## Acceptance criteria

- [ ] Every registered operation has a validated schema, explicit effects and expected error contracts.
- [ ] Project-dependent results identify their revision/design system; unavailable bootstrap identities stay absent rather than invented.
- [ ] Host-issued capabilities are enforced; a role string or project metadata cannot confer authority.
- [ ] Consultations do not mutate sources or generated outputs, and do not silently execute arbitrary configuration code.
- [ ] Equivalent operations have one meaning across SDK/CLI/MCP; compiler validation remains authoritative over types and LLM output.

## Targeted verification

Add targeted schema-generation/parity, bootstrap-error, capability-denial, compact/detail and malformed-input contract checks. Review the operation/effect inventory independently.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

