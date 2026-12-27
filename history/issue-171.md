# Issue #171: AG-03.1 follow-up: metadata validation copies shared children once per path (exponential time)

State: OPEN. Labels: -. Opened 2026-12-05T06:42:46Z, closed -.

Pre-existing behaviour, found during the #153 perf fix round (head `70350c6d`). It is not introduced by that PR and is outside the reuse key.

**Behaviour.** Metadata validation copies a shared child value once for every path that reaches it. A `meta` value made of 10 nested arrays, where each array holds the next one 4 times, takes about 2.1 s to validate on the XPS. The time grows about 4× per nesting level.

**Score.** Frequency 1 × severity 5 = 5, below the project threshold of 8. Only definitions written by the author can trigger it, and only with deliberately shared, deeply nested structures.

**Expected.** Validate each distinct object once (memoise by identity), or reject shared references in `meta` with a diagnostic. Total work should stay linear in the number of distinct nodes.
