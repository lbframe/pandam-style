# Issue #12: [AG-03.1] Preserve validated semantic vocabulary metadata in the canonical registry

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:33:11Z, closed 2026-12-06T01:27:57Z.

## Objective

Make declared vocabulary meaning queryable without weakening the closed design-system policy.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-03**; execution task: **AG-03.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/design-system/ validators and registry/index.js; definition types

## Implementation deliverables

1. Add semantic role, concise description, usages, restrictions, relations, search terms, examples, deprecation and replacement metadata.
2. Cover tokens, recipes, slots, variants, patterns, conditions, themes and references to existing application components.
3. Preserve metadata through normalization and flattening, which currently discard descriptive information.
4. Distinguish enforced constraints from descriptive guidance; retain visibility, origin and identity.
5. Validate examples and replacement references/cycles; treat metadata as untrusted data, never instructions or authority; leave missing semantics explicitly absent.

## Acceptance criteria

- [ ] Each supported entity kind round-trips declared metadata without invented meaning.
- [ ] Invalid references, replacement cycles and invalid examples have structured diagnostics.
- [ ] Private values/entities do not leak to consumer views.
- [ ] Adding descriptive metadata cannot authorize an otherwise forbidden property/value or capability.

## Targeted verification

Use metadata round-trip, reference/cycle, example compilation, privacy and adversarial-description fixtures. Keep compiler authority and existing vocabulary validation intact.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

