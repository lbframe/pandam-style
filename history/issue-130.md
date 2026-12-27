# Issue #130: [CE follow-up] Recover session peak-RSS headroom before CE-02 (c1000/c10000)

State: CLOSED. Labels: -. Opened 2026-10-22T00:01:36Z, closed 2026-10-22T04:53:50Z.

Follow-up from the CE-01.2 (#45, PR #117) performance gate. Parent epic: #39.

The admissible gate run of CE-01.2 at \`01a556b\` against budgets v3 (#122) gives **109 pass, 1 fail**:

| Cell | Candidate | Limit | Over |
|---|---|---|---|
| \`synthetic-c1000-t200-r20-s307 session.maxRssBytes\` (median) | 395,421,696 B | 393,282,560 B | +0.54% |

- **Cause:** a real increase, not noise.
  - The alpha1 control is steady (356.6–358.7 MB).
  - CE-01.2's normal-mode median is 392–395 MB, against 390.1 MB for CE-01.1.
- **Remaining headroom:**
  - The c10000 session minimum also rose by about 6 MB: 1,336,188,928 B against a 1,347,615,948 B limit.
  - Cumulative CE-01.x growth on the session cells is now about +10% over alpha1, so it has used up the 10% budget.
- **Upcoming pressure:** CE-02.1 PR A (#126) adds about +1.8 MB RSS at import.

## Scope
1. Find where the session peak-RSS growth over alpha1 comes from in CE-01.1 and CE-01.2: retained heap, eagerly loaded tables, caches, duplicated structures.
2. Recover it with behaviour-preserving changes: lazy loading, sharing, dropping retained intermediates. All generated outputs (CSS, modules, `.d.ts`, manifest, diagnostics) must stay byte-identical.
3. Prove the gain by measurement:
   - locally, with heap and RSS deltas per change;
   - with the CE-00.3 gate on the perf host.

Out of scope: budget relaxation. CE-12.3 (#76) still owns the global perf qualification.
