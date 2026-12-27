# Issue #323: AG-05.2 · Follow-ups from the review of private context retention (#203)

State: OPEN. Labels: -. Opened 2026-12-25T13:50:06Z, closed -.

Follow-ups from the independent review of #203 at `d90dfa626e40cc69c1f5e9061143ae485b4bfa8e` (verdict: approve, no blocking finding). Main file: `packages/compiler/src/agent/context/store.js`. Refs #21.

To settle in the PR that connects the store to a public operation:

- [ ] **`bind` accepts an older revision after a newer one.** A late bind of R1 after R2 makes R1 active again: its cursor resumes as `current` and the R2 cursor reads `stale`. Reject a lower `revisionId` within a session, or bind in the same step as the read.
- [ ] **The store does not check its callers' input.** `remember` accepts offsets `undefined`, `-1` and `'x'`; two equal strings count as the same owner; `inputDigest` can be any string.
- [ ] **Task, view, budget and audience are not separated yet.** The input digest must cover everything the answer depends on: task, level, page window, view, view limits and remaining budget. Test each one.

Lower priority:

- [ ] Two mutations of the byte accounting survive: not subtracting freed bytes, and not removing the old record on a repeated `put`. Add a repeated-key test and a long-run test. The current code is correct on 360,000 random operations.
- [ ] There is no AG-05.2 design note, although the delivery protocol asks for one when a task has a privacy surface.

