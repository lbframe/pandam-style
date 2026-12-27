# Issue #394: [AG-10.1 follow-up] Long sessions: one untested cancel, two bounds missing from the note, one short leak

State: OPEN. Labels: -. Opened 2026-12-26T09:52:50Z, closed -.

Four points from the independent review of #390 (#29), at `cee961be`. None blocked the merge: score = frequency × severity, and a point blocks from 5. The last three lines are follow-ups that the author named.

| Score | Point | Where |
| --- | --- | --- |
| 1 × 3 | A client that disappears in the 2 ms or so when a `candidate.create` finishes leaves its place held for 10 minutes. The design note allows it. Seen 2 times of 2. | `agent/bridge/server.js:438` |
| 1 × 3 | No test rejects a late cancel that aborts the active request. The code is right. | `agent/bridge/server.js:464` |
| 1 × 1 | A cancel sent before its request is accepted, and cancels that request later. Section 2 of the note does not say so. | `agent/bridge/server.js:459` |
| 1 × 1 | Up to 8 migration plans outlive their 10-minute records. The table of section 4 does not list them. | `agent/migration/operations.js:32` |
| – | One client can hold all four candidate places. | `project/candidate/manager.js` |
| – | Audit documents on the disk have no retention limit. | `audit.materialize` |
| – | `extend-apply.test.mjs` on Rsbuild failed once with `stale-revision`. Cause unknown, not reproduced. | `packages/rsbuild/test` |

Source paths are under `packages/compiler/src`. The note is `docs/architecture/ag-10.1-long-sessions.md`.

**Done when** a test rejects the late-cancel mutation, the note states the early cancel and the plans, and the first point is corrected or stays an accepted limit in the note.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

