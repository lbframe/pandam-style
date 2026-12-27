# Issue #19: [AG-04.1] Implement deterministic, explainable vocabulary and usage discovery

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:34:17Z, closed 2026-12-12T02:41:51Z.

## Objective

Find compatible entities with precise reasons and bounded revision-consistent results.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-04**; execution task: **AG-04.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/13 — AG-03.2

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

packages/compiler/src/agent/ search operations; canonical registry domains; candidateTokens compatibility adapter

## Implementation deliverables

1. Extend discovery beyond candidateTokens to tokens, recipes, variants, slots, conditions, themes, patterns and existing component references.
2. Filter by property/category/entity kind, recipe/variant/slot, condition/theme, declared semantic role, deprecation and observed project usage.
3. Start with exact filters, lexical indexes and declared relations; explain matches and distinguish declared facts, observed usages and suggestions.
4. Enforce visibility and property/role compatibility, stable ordering, totals, limits and revision-bound pagination.
5. Evaluate any optional semantic extension separately only if measured need remains; do not add it as a compiler dependency.

## Acceptance criteria

- [ ] Reserved query evaluation measures relevance without tuning against held-out final task outcomes.
- [ ] Equivalent queries at the same revision are reproducible with stable continuation behavior.
- [ ] Private entities never leak, and suggested entities do not confer new policy permissions.
- [ ] Missing, incompatible and deprecated matches are represented explicitly.

## Targeted verification

Check deterministic pagination, filter combinations, privacy and property compatibility; record query relevance against the frozen evaluation method.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

