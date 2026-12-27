# Issue #257: Turbopack qualification: in-flight A/B load calls at owner close fail the run spuriously

State: OPEN. Labels: -. Opened 2026-12-06T10:38:53Z, closed -.

Found in the #223 review (AG-02.4, #16), score 3×4=12. In `tools/pms/qualify-next-turbopack-agent.mjs:578-583`, the A/B load clients accept only `owner-closed` as the end of the run. A call in flight when the supervisor socket closes can get another failure code, and that fails the qualification by mistake. Fix: classify every failure that happens after the close is observed as the end of the run.
