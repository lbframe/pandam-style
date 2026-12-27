# Issue #166: AG-07.1 residual: same-version dependency replacement before the candidate manifest is declared

State: OPEN. Labels: -. Opened 2026-12-05T02:42:11Z, closed -.

Residual accepted by the PO on PR #162 (Q8). If a compiler dependency file is replaced at the same version before the candidate worker's manifest is declared, the change cannot be detected from disk. Score: frequency 1 × severity 5 = 5, below the project threshold of 8, so the code is left alone. Possible later fix: a self-contained worker bundle with a build-time digest. Part of #23 follow-ups.
