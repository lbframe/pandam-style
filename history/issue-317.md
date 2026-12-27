# Issue #317: AG-02.3 · Follow-ups from the review of webpack build signals (#272)

State: OPEN. Labels: -. Opened 2026-12-25T04:42:55Z, closed -.

Follow-ups from the independent review of #272 (head `4fc14a36d`, merged tree `259aa598d64d00ccd607697784fb51270676fbc3` on `main` `a76cc0e33`; verdict: approve, no blocking finding). Lines are in `packages/next/test/webpack-owner.test.js`. Refs #15.

- [ ] **A control build that ignores the signal hangs the run** (`:794-835`). The control is launched directly, so it is not in `hosts` and `afterEach` does not clean it. When it does not exit, the test times out, the detached build leaks and Jest never exits (still running after 418 s with signals swallowed). `run()` in `tools/pms/qualify-next.mjs:82` has no timeout, so the qualification would hang instead of failing.
- [ ] **Signal cells do not check the output directory** (`:785-790`, `:827`). A mutant that leaves a torn `styles.css` with no event and no state file passes all four signal cells.
- [ ] **Wire checks ignore `revisionId`** (`:693-712`). They compare `projectId` and `sessionId` only, while `docs/architecture/ag-02.3-next-webpack-owner.md:1934-1935` says "the revision". A mutant with a wrong `revisionId` passes the signal and C4 cells. Compare the full revision or narrow the sentence.

