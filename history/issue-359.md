# Issue #359: Follow-ups of the Node 26 lane and the T4.12 baseline (#355)

State: OPEN. Labels: -. Opened 2026-12-25T22:38:47Z, closed -.

Found by the independent review of #355.

- `tools/pms/owner-lifecycle.mjs`: a host that leaks one descriptor every 600 ms or more slowly is accepted. It was already accepted before #355. Expected: state the limit, or measure over a longer window once.
- Same file: a descriptor, or an early client, that closes just after the 500 ms of rest still gives a false red.
- `tools/pms/join-next-qualification.mjs`: an experimental lane that stops after a few rows is green, and its warning omits the error and the unknown or missing rows. Expected: the warning names them.
- `tools/pms/qualify-next-semantic-dev.mjs`: a fatal error before the first row turns the lane red without naming its cause.
- No test fails when the `notRun` gate of the part, or the 5 s limit of the wait, is removed.

Refs #343, #344

🤖 Generated with [Claude Code](https://claude.com/claude-code)
