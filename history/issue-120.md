# Issue #120: [AG-00.3 follow-up] Runner and gate-method follow-ups from #7

State: OPEN. Labels: -. Opened 2026-10-21T15:17:24Z, closed -.

Follow-ups noticed during AG-00.3 (#7) phase 2 and its reviews (PR #114, #119). None blocks the #7 baseline; each was recorded by the implementer or the independent Codex review as `follow-up`.

**Runner (benchmarks/agentic/runner)**
- [ ] **Forged-stream provider halt (measurement denial).** An agent-spawned process holding the CLI's stdout can write a structured `rate_limit` error and halt the provider. Cells become `missing`, never a false success; the repetition is contested on resume. A possible mitigation is to refuse the halt when the channel audit saw another holder of the CLI's stdout.
- [ ] **Repeated limits exhaust attempts.** A repetition that hits the rate limit on three successive resumes reaches `maxAttempts` and becomes `attempts exhausted`.
- [ ] **Pair order in interleaved controls.** The runner does not yet counterbalance which of candidate and control runs first in each latency pair, and `gates check` cannot verify that the two matrices were interleaved.
- [ ] **Fresh worktrees fail the runner tests** until `yarn build` has run (missing `packages/compiler/lib` causes `evaluate-error`). Add a precondition or a clear message.

**Gate method and tool (benchmarks/agentic/baseline)**
- [ ] **Residual: outcome-correlated reference contamination.** It is bounded by the per-gate cap (at most 1/10 of reference repetitions dropped), not eliminated. In stress simulation at the cap, the false-block rate is 0.0298 for success gates and 0.0855 for repair, and contamination concentrated on successes loosens a gate. Dropped repetitions are listed in the gate record for the freezing review.
- [ ] **The 10 % cap and the 2-of-3 per-task minimum** are policy choices, not derived values.
- [ ] **Recorded cell exclusions.** An uncollectable cell cannot yet be excluded from a gate record by a recorded decision.
- [ ] **Absent gates.** There is no rule yet for declaring a gate "absent" when a provider has a gap.
- [ ] **Latency without a baseline median.** A task with no clean baseline latency fails closed.
- [ ] **Unverified record fields.** `gates check` does not verify `minimumDetectable` or `recollectCells`. It does not use them.
- [ ] **Stale comment.** `stats.mjs` still describes the tool as "planned under #7".
- [ ] **Detection power.** At 3 repetitions, a success gate blocks only after about 10 lost successes: about 13 % of the application tasks and about 43 % of the 7 report tasks. The user kept 3 repetitions on 2026-10-21.

