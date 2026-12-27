# Issue #216: Bound SDK transport rejection diagnostics for long paths

State: OPEN. Labels: -. Opened 2026-12-06T03:11:56Z, closed -.

Follow-up from the independent PASS review of #188 (F2, 1 × 3 = 3). The path passed to the SDK transport rejection helper can exceed the response budget or be copied into the response verbatim. Cover long paths with a bounded structured invalid-input outcome and verify the permitted diagnostic projection. Coordinate with #195; no scope is added to the merged PR.
