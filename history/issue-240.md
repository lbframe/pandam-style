# Issue #240: Stabilize Node 22 Turbopack semantic-dev qualification T36 and T37

State: OPEN. Labels: -. Opened 2026-12-06T06:51:42Z, closed -.

Observed in [pandamstyle job 145967114983](https://github.com/lbframe/pandam-style/actions/runs/47613132312/job/145967114983) on #228 (`612a1da7`, parent `284309b9`). Node 24 and row recovery passed.

- **T36** (estimated frequency 3/10 × severity 6/10 = 18). The intermediate publication omitted `opacity:.79`; the following revision restored it and recovered the original canonical identity. A local Node 22.22.0 A/B produced identical observations on both SHAs: an atomic fixture repair preserved identity and a split write temporarily exposing an empty file reproduced the intermediate change. CI did not capture the bytes the watcher read. Verify fixture writes are atomic and retain the identity assertion.
- **T37** (estimated 2/10 × 6/10 = 12). After fixture recovery, the browser retained `next-initial` with `Router action dispatched before initialization`. The DOM assertion timed out before the observed loader call. Local browser reproduction is outstanding. Isolate router/HMR initialization and preserve the assertion on the edited DOM.

Keep the Node 22 and 24 assertions enabled. Capture exact SHAs, runner inputs and paired results in any corrective PR.
