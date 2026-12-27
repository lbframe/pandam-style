# Issue #404: [AG-13.2 follow-up] Vite: the rename test races with the first scan of the watcher

State: CLOSED. Labels: -. Opened 2026-12-26T15:14:17Z, closed 2026-12-26T19:07:23Z.

Test `a moved file reaches the compiler as one rename, not as a removal and an addition` (`packages/vite/test/rename-pairing.test.mjs`, added by #398) failed once in CI with `timed out waiting for the rename`, after 8 s with no transaction at all: [job](https://github.com/lbframe/pandam-style/actions/runs/51964652419/job/160665518204), on #402. That pull request does not change `packages/vite/src` or this test, and the same test passed on #398. So the cause is on `main`.

Likely cause, from reading the code, **not reproduced**: the test renames the file right after `server.listen()` and one `transformRequest`. It does not wait for the `ready` event of the watcher. A file that moves while the first scan runs gives no event, so the wait can only time out.

Score: 3 × 3 = 9 for the test, because a false red costs a full CI run.

**Done when**

- [ ] the test waits for a fact that proves that the watcher runs, and not for a fixed time, and passes 20 times in a row on a loaded machine;
- [ ] a rename made before `ready` is reproduced once on purpose. If the adapter then keeps serving the old set of files, say so and give it its own score: a developer or an agent can save a file in the first moments of a server. If it catches up, a test holds it.

Refs #32

🤖 Generated with [Claude Code](https://claude.com/claude-code)

