# Issue #357: Follow-ups of the proof matrix (#352)

State: OPEN. Labels: -. Opened 2026-12-25T22:24:10Z, closed -.

Found by the independent review of #352. Neither gives a false proof today.

- `tools/pms/agent-conformance.mjs` accepts a named block of a compiler suite as soon as one of its tests passes. If the tests that carry the stated scope move elsewhere and one trivial test stays, the row is still `passed` with the same scope. Expected: the row pins what its scope needs, for example the names or the number of the tests, so that a reduction needs an explicit edit.
- No unit test rejects the removal of the comparison between the reported archives and the archives packed again from the checkout. Expected: a test that fails without it.

Refs #34

🤖 Generated with [Claude Code](https://claude.com/claude-code)
