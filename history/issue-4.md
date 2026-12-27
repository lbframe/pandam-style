# Issue #4: [Epic] Agentic optimizations — complete LLM-only workflows

State: OPEN. Labels: agentic-optimizations, epic. Opened 2026-10-18T11:31:42Z, closed -.

## Objective

Optimize Pandam Style exclusively for AI/LLM agents across discovery, understanding, composition, checking, repair, design-system extension, publication and result verification, plus installation, audit, migration, measurement, long sessions and concurrency.

Complete coverage means every workflow has a machine operation, verifiable outcome and explicit failure path. It does not imply universal LLM success; effectiveness is measured against frozen empirical gates.

## Source and authority

The independently reviewed implementation plan is `docs/architecture/agentic-optimizations-plan.md`, SHA-256 `25128f625a68b42d94371ab434aa67f97fa19e82992beeb41e9f667bfca8a41d`, inspected at main commit `f3e880394d4352b133ff505dff7aef90bc6cdcca`. The plan review accepted that exact artifact. The linked English execution issues carry the full actionable scope and do not depend on an unpublished document link.

## Architectural invariants

- One Project Service and canonical design-system snapshot govern validation, visibility and publication. Transports never maintain separate authority. The compiler remains authoritative even if types or an LLM accept an expression.
- The host owns capabilities. Request roles, metadata, examples and connection descriptors cannot grant authority. This boundary does not pretend to sandbox arbitrary external filesystem access.
- Project-dependent results carry revision/design-system identities; unavailable bootstrap identities remain absent. Missing capability, agent error, project vocabulary gap and stale state are distinct.
- Reads never mutate sources/outputs or silently execute arbitrary config. Static discovery is distinct from authorized host configuration loading.
- Attached clients use the existing owner. Standalone ownership is explicit and lease-protected. The exclusion socket is not RPC; failed attachment never creates a fallback writer.
- Repair checking uses new immutable-input candidates, not active source overlays or accepted-artifact snapshots. Candidates have no application lease/publication authority and do not reexecute config.
- Runtime application code only composes precompiled references. CSS stays static, compatible with CSP style-src self, with no runtime style injection. Agent transports/search/evaluation stay outside core.
- Every distributed surface must have a demonstrated agent need; exclusively human-facing code, modes, exports, output paths, docs and dead dependencies are removed before release. Useful structured LLM explanations remain.
- Browser capability claims describe actual emitted CSS/targets and evidence, including native/transformed/fallback/unqualified states. Upstream evidence uses the latest published versions at qualification, pinned with sources.

## Execution sequence

1. Define corpus/runner, run the original baseline, then freeze thresholds before product behavior changes (AG-00).
2. Establish canonical operations/effects and truthful audit semantics (AG-01). Inventory all distributed surfaces before finalizing transports (AG-13.1).
3. Add authenticated owner access and qualify Vite, Rsbuild, direct Next webpack and Turbopack paths; expose SDK/CLI/MCP (AG-02). Add canonical semantic metadata/projections (AG-03).
4. Build exact/lexical discovery, bounded context/deltas and actionable diagnostics (AG-04/05/06).
5. Qualify immutable isolated candidates before repair proposal/application/publication (AG-07); then extension, impact and result evidence (AG-08/09).
6. Qualify recovery/concurrency and operational workflows, then ship on-demand agent resources (AG-10/11).
7. Complete source and package removal gates (AG-13.2/13.3). Inventory and final closure are separate to avoid circular dependencies.
8. Require deterministic conformance, frozen multi-model/held-out evaluation, ablations, exact tarball/host/consumer qualification, migration/changelog and independent final review before publication (AG-12).

## Complete lot-to-issue map

| Source lot | Execution issues |
| --- | --- |
| AG-00 | [AG-00.1](https://github.com/lbframe/pandam-style/issues/5), [AG-00.2](https://github.com/lbframe/pandam-style/issues/6), [AG-00.3](https://github.com/lbframe/pandam-style/issues/7) |
| AG-01 | [AG-01.1](https://github.com/lbframe/pandam-style/issues/8), [AG-01.2](https://github.com/lbframe/pandam-style/issues/9) |
| AG-02 | [AG-02.1](https://github.com/lbframe/pandam-style/issues/11), [AG-02.2](https://github.com/lbframe/pandam-style/issues/14), [AG-02.3](https://github.com/lbframe/pandam-style/issues/15), [AG-02.4](https://github.com/lbframe/pandam-style/issues/16), [AG-02.5](https://github.com/lbframe/pandam-style/issues/17), [AG-02.6](https://github.com/lbframe/pandam-style/issues/18) |
| AG-03 | [AG-03.1](https://github.com/lbframe/pandam-style/issues/12), [AG-03.2](https://github.com/lbframe/pandam-style/issues/13) |
| AG-04 | [AG-04.1](https://github.com/lbframe/pandam-style/issues/19) |
| AG-05 | [AG-05.1](https://github.com/lbframe/pandam-style/issues/20), [AG-05.2](https://github.com/lbframe/pandam-style/issues/21) |
| AG-06 | [AG-06.1](https://github.com/lbframe/pandam-style/issues/22) |
| AG-07 | [AG-07.1](https://github.com/lbframe/pandam-style/issues/23), [AG-07.2](https://github.com/lbframe/pandam-style/issues/24), [AG-07.3](https://github.com/lbframe/pandam-style/issues/25) |
| AG-08 | [AG-08.1](https://github.com/lbframe/pandam-style/issues/26) |
| AG-09 | [AG-09.1](https://github.com/lbframe/pandam-style/issues/27), [AG-09.2](https://github.com/lbframe/pandam-style/issues/28) |
| AG-10 | [AG-10.1](https://github.com/lbframe/pandam-style/issues/29) |
| AG-11 | [AG-11.1](https://github.com/lbframe/pandam-style/issues/30), [AG-11.2](https://github.com/lbframe/pandam-style/issues/31) |
| AG-12 | [AG-12.1](https://github.com/lbframe/pandam-style/issues/34), [AG-12.2](https://github.com/lbframe/pandam-style/issues/35), [AG-12.3](https://github.com/lbframe/pandam-style/issues/36), [AG-12.4](https://github.com/lbframe/pandam-style/issues/37) |
| AG-13 | [AG-13.1](https://github.com/lbframe/pandam-style/issues/10), [AG-13.2](https://github.com/lbframe/pandam-style/issues/32), [AG-13.3](https://github.com/lbframe/pandam-style/issues/33) |

Native sub-issues track completion; native blocked-by links and each issue's prerequisite section express the execution DAG. Project ordering is a reading order, not permission to bypass prerequisites. All implementation tasks start unassigned and unstarted; only the baseline corpus task is initially ready.

## Mandatory delivery gates

- [ ] Every AG-00 through AG-13 issue is complete with linked implementation and verification evidence.
- [ ] Frozen critical-task success, non-regression, context cost, repair and p50/p95 resource gates pass; provider unknowns/estimates and per-model failures remain explicit.
- [ ] All expected errors, including bootstrap/config failures, use structured contracts with SDK/CLI/MCP parity.
- [ ] Owner/capability/revision boundaries, candidate isolation, audit effects, concurrency and crash recovery are verified.
- [ ] All workflows are executable by independent agents using shipped resources; compilation is not substituted for application/visual/behavior success.
- [ ] AG-13 is closed against final tarballs: no exclusively human-facing surface, dormant human mode or dead display dependency remains.
- [ ] Vite dev/prod, Rsbuild dev/prod, Next webpack dev/prod, Turbopack semantic-dev and Turbopack strict production each pass the ownership/lifecycle/permission matrix.
- [ ] Clean tarball installation, exports/dependencies, exact internal package pins, static-CSS/CSP and existing consumer migration are qualified.
- [ ] Changelog, semantic/format changes, protocol/runtime ABI version decisions and migration are published with exact candidate evidence.
- [ ] No blocking independent review finding remains; changed artifacts have fresh affected verification/review; published archives match the reviewed candidate.

## Evidence policy

Every task records changed files, exact commands/results, requirement-to-proof links and limitations. Normal CI covers deterministic contracts; explicitly budgeted real LLM runs are separate. Any retrospective gate change requires a justified versioned policy and a new comparable baseline. Unsupported/unrun checks remain blockers and are never recorded as passing.

