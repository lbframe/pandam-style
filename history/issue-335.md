# Issue #335: Idle webpack dev stops: follow-ups from the review of #283

State: OPEN. Labels: -. Opened 2026-12-25T17:46:57Z, closed -.

Follow-ups from the independent review of #283 (idle stops of `next dev --webpack`, #15) at `e64cdb9368a5c13ee8d0cb3265f30e72e5a5e065`. Verdict: approve. The figures were recomputed from the raw file and match.

- [ ] **The idle oracle does not check the sample size** (`packages/next/test/webpack-owner.test.js:1861`): 1 pair, or 67 against 67, passes, and an odd number gives `NaN` medians that skip the timing gates. The live loop cannot reach this.
- [ ] **The timing tolerance is too wide** (`:1780`): the `SIGTERM` data shifted by 53 ms still passes, for a median of 28 ms. No replay covers the trimmed ranks. Same class as the first point of #330.
- [ ] **The note describes the old probe socket in the present tense** (`docs/architecture/ag-02.3-next-webpack-owner.md:2099`) and never says that the recorded session came before `-p 0`.
- [ ] **The shortened catalogue `reason` lost two facts** (`agentdoc/agentdoc.config.yaml:181`): the cells are opt-in, and the baseline is `agent: false`.

The full session of 88 pairs was not run again.

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

