# Issue #221: Prove Turbopack does not advertise an owner after a pre-start stop

State: OPEN. Labels: -. Opened 2026-12-06T03:32:17Z, closed -.

F2, 2 × 3 = 6. The code checks the stop state before importing and starting the bridge. Add a test that detects removal of those checks while preserving the separately verified late-handle behavior.

Follow-up from the independent PASS review of #190: https://github.com/lbframe/pandam-style/pull/190#issuecomment-7450731670
