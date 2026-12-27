# Issue #181: perf gate: an A/B sample needs a valid counter for each per-call or CPU field (follow-up #167 B1a)

State: OPEN. Labels: -. Opened 2026-12-05T21:39:49Z, closed -.

Follow-up of #167 (CE-00.3 perf gate), accepted as a residual by the PO under the delegated residual policy.

The Codex check of the second micro-fix (`6c94568b`) closed B1b and B2. Five false greens remain in `tools/baselines/ci/perf-gate-report.mjs`. In A/B mode, the report calls a block complete when a sample is missing a required counter:

1. `renders` absent, `null` or `"0"` while the render time is positive. Gate mode already refuses the absent case.
2. `restoredToFullOutput: null`.
3. `afterFull.userCpuMs: null` while the CPU sum stays positive.

**Fix.** Any time per call or CPU field needs a valid non-negative integer counter. A `null` counter is accepted only where the shape declares it. Use the same rule in A/B mode and gate mode.

**Acceptance.** Each of the five cases exits non-zero in both modes. Every case gets one mutation the test catches.

**Score.** Frequency 2: our own harness writes these fields, so only a regression in the sample writer would produce them. Severity 4: an A/B report would look complete when it is not, but the budget gate itself still refuses the absent case. Score 2 × 4 = 8.

Review: the Codex check is in thread `mcp:launch:10bf70be…` on the XPS. Its comparison matrix covers 69 cases replayed on both SHAs.

