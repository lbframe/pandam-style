# Issue #383: Next webpack owner: the quiet audit write test sometimes times out before the write

State: CLOSED. Labels: -. Opened 2026-12-26T06:31:37Z, closed 2026-12-26T06:59:48Z.

`packages/next/test/webpack-owner.test.js`, "the opt-in audit write leaves webpack and its browser channel quiet", timed out twice in the job `pandamstyle-next-webpack-owner`, each time in the same wait (line 1594, `Next dev observation timed out`):

- run 51862369676, on `main`;
- run 51908679124, on the branch of #380, which changes nothing in `packages/next`.

About forty recent runs of this job were read; the others passed.

That wait needs four things together: no compilation running, an `hmr-published` event `serverComponentChanges` after the edit, a `built` message published after it, and every published message received on the socket. The log does not say which one was missing.

Score: frequency 3 × severity 3 = 9 for the delivery flow (a red check that asks for a second run), no effect on the product.

- [ ] Print the state of the four conditions when the wait expires.
- [ ] Fix the cause it shows, without weakening the final check that the audit write triggers no rebuild.

Refs #4

🤖 Generated with [Claude Code](https://claude.com/claude-code)

