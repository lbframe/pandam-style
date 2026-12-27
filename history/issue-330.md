# Issue #330: Follow-ups from the review of the Next dev stop qualification (#280)

State: OPEN. Labels: -. Opened 2026-12-25T16:16:11Z, closed -.

Follow-ups from the independent review of #280 (deterministic stops of `next dev --webpack`) at `ae0e3bc11ebabd87fdd49e5244ec5a8e2f792326`. Verdict: approve, no false proof. Refs #15.

- [ ] **The timing tolerance can accept a real change in the stop** (`packages/next/test/webpack-owner.test.js`, comparison of `T3.8(a,e)`). The tolerance is the spread of the disabled runs, so a noisy machine loosens it. In the published `SIGTERM` cell without connection it is larger than the median (57.68 ms against 42.39 ms on the server, 61.02 against 58.55 on the CLI): a faster stop can never fail there. A 20 ms block added to the agent's signal handler passed; 40 ms and 200 ms were rejected. Cap the tolerance, or state the smallest shift each cell can detect.
- [ ] **The note says that the comparison "applies equally to shorter and longer stops"** (section 6.2 of `docs/architecture/ag-02.3-next-webpack-owner.md`). That is not true for the cell above. Correct the sentence.
- [ ] **The cells with an open connection cannot show what the agent does inside the server**, because Next kills the server in both configurations. The note does not say so. A mutation that closes the connection only in the enabled configuration passed.

The log available to the coordinator cut the review text after the second finding; the last detail comes from the mutation results in that log.

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

