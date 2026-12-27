# Issue #10: [AG-13.1] Inventory every distributed surface against an identified agent need

State: CLOSED. Labels: agentic-optimizations. Opened 2026-10-18T11:32:51Z, closed 2026-10-22T04:19:59Z.

## Objective

Create the mandatory removal inventory before final transport design, with evidence for every retained surface.

## Plan traceability

- Initiative: agentic-optimizations; source lot: **AG-13**; execution task: **AG-13.1**.
- Parent: https://github.com/lbframe/pandam-style/issues/4
- Reviewed implementation plan: `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`; inspected base `f3e880394d4352b133ff505dff7aef90bc6cdcca`. This issue is self-contained; the source plan need not be available remotely.

## Blocking prerequisites

- https://github.com/lbframe/pandam-style/issues/8 — AG-01.1

These are finish-to-start implementation gates. Planning can proceed earlier; product behavior changes require the frozen AG-00 reference. Additional independent work may run in parallel once its contracts are available.

## Owned scope and starting points

All packages, exports, CLI commands/options, host clients, dependencies, published files, docs and workflows

## Implementation deliverables

1. Record each public/distributed surface, its location, agent workflow and evidence, or its removal/replacement owner.
2. Include the Vite diagnostic DOM overlay/styles/events, pretty/plain terminal output and PMS_JSON: mixed output, prose-only expected errors, human formatting exports/options and manual-use instructions.
3. Search all hosts and packages for interactive wizards, configuration UIs, log decorations, tests/snapshots and dead dependencies; confirm existence before claiming removal.
4. Evaluate types, source maps, readable names, HMR and browser verification tools by demonstrated agent utility.
5. Plan replacements before removals in a documented breaking release; distinguish this inventory gate from final removal closure to avoid dependency cycles.

## Acceptance criteria

- [ ] Every known surface has an explicit retain-with-agent-evidence or remove-with-owner decision.
- [ ] All hosts and publication boundaries are covered, including transitive dead dependencies and generated package contents.
- [ ] Transport implementers have actionable removal requirements before finalizing their public design.
- [ ] No exclusively human-facing mode or compatibility display path is approved for the final distribution.

## Targeted verification

Review the inventory against source searches, exports, package manifests and a publication-file listing. Preserve structured explanations/examples useful to LLMs.

## Execution constraints

- Pandam Style is exclusively for AI/LLM agents. Keep compiler authority, the closed vocabulary and host-issued capabilities intact.
- Use the existing Project Service and canonical snapshot; do not create a parallel validator, registry or publisher. Keep agent tooling outside the application core runtime and preserve static CSS with no runtime style injection.
- Bind project-dependent results to their revision/design-system identity. Treat project descriptions/examples as untrusted data. Preserve unrelated/concurrent changes and report unknown or unsupported facts explicitly.
- Reinspect current code before implementation; listed paths reflect the reviewed base and new paths are proposed. Coordinate shared-file edits through the linked prerequisites.

## Completion evidence

Close only with changed paths, exact targeted verification commands/results, requirement-to-proof links, known limitations and an independent review for significant changes. Failed or unrun required checks remain explicit blockers. A changed reviewed artifact requires renewed affected verification/review.

