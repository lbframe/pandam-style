# Issue #411: [AG-02.2 follow-up] Vite: a file moved before the first scan of the watcher stays unknown

State: OPEN. Labels: -. Opened 2026-12-26T17:31:53Z, closed -.

A file that moves right after the start of a Vite development server can stay unknown to PandamStyle until somebody saves it again.

**Observed** on #407 while the flaky test of #404 was reproduced: the first scan of `src` by Vite's watcher was held back for 1.5 s, and a file moved during that time. The watcher gives no event for it. A request for the new file then fails with `PMS_INVALID_REVISION` until that file is saved again (3 of 3). The adapter behaved the same before #407, which repairs the test only.

Score: 2 × 4 = 8. An agent can start a server and move a file at once, and the error does not say what to do.

**Done when**

- [ ] the adapter (`packages/vite/src/index.js`) serves the present set of files after such a move, without a second save, or refuses with a code and the recovery step;
- [ ] a test holds back the first scan and proves it;
- [ ] Rsbuild and Next are checked for the same case.

The event `ready` of the watcher is not a proof: it fired while `src` was still held.

Refs #404, #407

🤖 Generated with [Claude Code](https://claude.com/claude-code)

