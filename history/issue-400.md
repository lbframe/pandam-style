# Issue #400: [AG-07.1 follow-up] Candidates: four mutations of the loader proof and the filesystem seal survive

State: OPEN. Labels: -. Opened 2026-12-26T13:00:57Z, closed -.

Follow-up of the independent review of #377 (AG-07.1, #23). Neither finding blocks: each scores 1 × 2 = 2 (frequency × severity). No case let the worker load bytes that the record does not hold.

- `packages/compiler/src/project/candidate/loader-proof.js`: no test pins `bindResolvedFiles`. A copy without `isResolved`, without the refusal at replay or without the check of the parent passes the proof, graph, target-data and worker-job suites on Node 22.22.0, 24.24.0 and 26.15.1.
- `packages/compiler/src/project/candidate/seal-worker-fs.js`: no test pins the seal of `fs.Utf8Stream`. With its accessors left open, the same suites pass. A write was still refused on 24.24.0.

**Done when** each of these four mutations makes a test fail on a Node version that has the feature.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

