# Issue #26: [AG-08.1] Implement capability-separated design-system extension requests and publication

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:35:18Z, closed 2026-12-26T07:39:32Z.

## Objective

Complete the consumer-agent to authorized design-system-agent extension loop without policy self-escalation.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-08**; execution task: **AG-08.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2
- https://github.com/lbframe/pandam-style/issues/25 — AG-07.3

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ extension operations; design-system validation; host capabilities and vocabulary delta integration

## Implementation deliverables

1. Define requests with intent, missing concept, affected usages, examined alternatives, gap type, proposal and expected verification.
2. Let an authorized agent propose, validate, apply and publish a design-system change through existing authority/candidate mechanisms.
3. Check host-issued capabilities at proposal, application and publication; selecting a request role cannot increase access.
4. Return a validated vocabulary delta and traceable result to the requesting agent.
5. Keep incompatible or ambiguous requests unresolved with reasons; do not invent arbitrary tokens merely to silence diagnostics.

## Acceptance criteria

- [ ] Consumer agents cannot expand their own policy or apply/publish unauthorized definition changes.
- [ ] Valid authorized requests complete request/proposal/check/publication/delta with linked identities and evidence.
- [ ] Ambiguous/incompatible requests retain status, alternatives and explicit reasons.
- [ ] Concurrent definition changes trigger conflict/recheck and invalidate affected context/results.

## Targeted verification

Exercise denied/authorized roles at every mutation stage, stale definitions, ambiguous requests and complete requester handoff; verify metadata cannot grant capabilities.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

