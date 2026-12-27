# Issue #178: CI: route every browser launch through one helper so the sandbox guard sees indirect launches

State: OPEN. Labels: -. Opened 2026-12-05T14:21:02Z, closed -.

Follow-up from the bounded verification of #159 (R2-1). The PO accepted it as a residual under the owner's delegation on 2026-12-05.

**Problem.** The CI guard that rejects a browser launched without the sandbox inspects direct Playwright launch calls. An indirect launch, through a wrapper or a helper module, is not detected.

**Proposal.** Route every browser launch in tests and tools through one helper. The helper owns the sandbox flags and the pinned `tools/pms/ci-browser.json` build. The guard then checks that no other launch site exists, and a planted indirect launch serves as its control.

Score: frequency 3 × severity 4 = 12.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

