# Issue #100: [CE follow-up] Strengthen the weak c10000 peak-RSS budgets

State: CLOSED. Labels: core-evolution. Opened 2026-10-19T00:29:43Z, closed 2026-10-21T22:09:59Z.

Follow-up from CE-00.3 (#42, PR #99).

The two c10000 peak-RSS cells are bimodal: about 1.05 GB or about 2.3 GB in both epochs, probably from V8 heap growth. They fell back to paired-ratio budgets, with limits of 2.30 and 2.15 and noise ceilings of 2.20 and 1.90, so they detect only very large memory regressions.

Options to evaluate:
- pin the V8 heap configuration for that workload (`--max-semi-space-size`, `--max-old-space-size`), or force a GC before sampling, so peak RSS becomes unimodal;
- or measure the heap after GC instead of peak RSS.

Then freeze a v2 memory budget, with a new comparable baseline, following the CE-00.3 budget policy.

Parent epic: #39.
