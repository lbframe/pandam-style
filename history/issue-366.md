# Issue #366: AG-09.2 · Test gaps left by the review of the check collector (#363)

State: OPEN. Labels: -. Opened 2026-12-26T00:48:06Z, closed -.

Follow-up from the independent review of #363 at `17ab3370129e9e709cb38fd7eb877bafc06d749d`. Refs #28.

- [ ] **Frequency 1 × severity 2 = 2.** Two single changes in the application check collector are not rejected by `agent-checks-test.js` and `agent-evidence-test.js`:
  - `packages/compiler/src/agent/checks.js`, `observedBinding`: the check ID and the snapshot ID can be left out of the bound input digest.
  - `packages/compiler/src/agent/evidence.js`, `openCheckEvidenceCapture`: the capture can stay open after `close()`.

No wrong result was shown for either. Below the blocking threshold, so the code of #363 is unchanged.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

