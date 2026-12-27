# Issue #416: [Tests] Rsbuild extend.apply test reads a revision that the host replaces before the check

State: CLOSED. Labels: -. Opened 2026-12-26T20:32:07Z, closed 2026-12-26T22:02:16Z.

## Fault

`packages/rsbuild/test/extend-apply.test.mjs`, test "one agent asks for a token, another one extends the definition, the first one uses it", line 96, failed once in the CI job `pandamstyle-packages` of #415: https://github.com/lbframe/pandam-style/actions/runs/52002840063/job/160786892701

The test saves the page, waits for the new CSS, reads the revision with `session.status`, then calls `check` with it. Between the two calls the host published one more revision (expected 3, current 4), so `check` answered `stale-revision` with `retry: after-refresh`. That is the contract of the protocol. The test asks once and expects `success`.

#415 does not change the Rsbuild host nor this test. In the failed runs of the tests workflow among the last 40, this is the first failure of this test.

`packages/vite/test/extend-apply.test.mjs` has the same two calls, after `settledAfter`.

## Expected

- The cause of the second revision is known: two file events for one save, or something else.
- The test waits for a fact, or refreshes and asks again as the protocol says. It still requires `success` at the end, and no assertion gets weaker.
- The same pattern in the other host tests is either safe, with the reason, or repaired.

Parent: https://github.com/lbframe/pandam-style/issues/4

🤖 Generated with [Claude Code](https://claude.com/claude-code)

