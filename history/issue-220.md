# Issue #220: Order Turbopack terminal events for a late unadvertised handle

State: OPEN. Labels: -. Opened 2026-12-06T03:32:17Z, closed -.

F7, 2 × 1 = 2. A late handle that closes cleanly can emit closed before stopped despite no prior started event. Pin the intended event ordering without changing lifecycle state.

Follow-up from the independent PASS review of #190: https://github.com/lbframe/pandam-style/pull/190#issuecomment-7450731670
