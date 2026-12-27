# Issue #102: [AG-00.2 follow-up] Visual-fidelity oracle for the agentic corpus

State: OPEN. Labels: -. Opened 2026-10-19T05:29:03Z, closed -.

Follow-up of AG-00.2 (#6), parent epic #4.

Issue #6 lists **visual fidelity** among the metrics to measure. The AG-00.1 oracles (`benchmarks/agentic/`, merged in #88) grade rendered DOM structure, compiler-emitted classes/styles, presented text and interactions in jsdom; they have no pixel/visual oracle, and jsdom has no layout. Per the agent delivery protocol (no scope added during a task), AG-00.2 records visual fidelity as `unmeasured` and this issue tracks a visual oracle.

## Scope to define
- A deterministic visual-fidelity oracle (real browser rendering, e.g. the pinned Chromium of the Alpha 1 archives) for tasks where layout/appearance is part of the contract, with explicit tolerance and `unmeasured` when not decidable.
- Corpus change: which tasks gain visual expectations, bound to epoch `alpha1`; good/bad fixtures; determinism over 3 repetitions; corpus version bump and custody entry.
- Coordinate with core-evolution rendered-evidence work (CE-00.2 coverage verifier) to avoid a parallel validator.

## Constraint
Not required for the AG-00.3 (#7) baseline: the baseline records visual fidelity as `unmeasured`. If this lands later, comparisons across epochs must treat the metric as newly available, not as a regression or improvement.

