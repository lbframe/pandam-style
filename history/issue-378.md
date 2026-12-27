# Issue #378: Follow-ups of #374: context violations and deltas

State: OPEN. Labels: -. Opened 2026-12-26T05:06:45Z, closed -.

From the independent review of #374 (verdict on the product: no defect found) and from local runs. None of these blocked the merge.

- [ ] **No test for an error without a line in a region task** (`packages/compiler/src/agent/context/violations.js:31`, 2 x 2 = 4). The shipped code is right. But a mutation of that branch leaves the context suites green (51 of 51), and it hides an unresolved import: `inScope` is 0 and the state is `complete`.
- [ ] **A valid request was refused twice, cause unknown.** Seen on macOS only, with several suites in parallel, once each:
  - `agent-protocol-test.js`, "a definition without a usable systemId": `invalid-input` in place of `constraint-violation`;
  - `agent-context-test.js`, "file and region continuations": `PMS_INVALID_REQUEST` / `unsupported-value` in place of `PMS_INVALID_REVISION`.

  `unsupported-value` comes from `packages/compiler/src/agent/snapshot.js`: a value of an unsupported type, or any unexpected error, which the last `catch` hides. It did not come back in more than 20 later runs of these two suites, nor in CI on Linux. To find it: record the hidden error in the built package (`lib`), as the suites test the package and not `src`.

Part of #4. Refs #20, #21.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

