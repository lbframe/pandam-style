# Issue #422: [AG-12.1 follow-up] Proof matrix: limits found by its review

State: OPEN. Labels: -. Opened 2026-12-26T22:35:54Z, closed -.

Follow-up of #34 (AG-12.1), from the independent review of #417. None of them blocked it.

- `agent-conformance.mjs:243`: 16 operation rows can pass "transport parity" with neither a transport proof nor a recorded gap. Breaking the CLI for four of them left the suites green.
- `agent-conformance-requirements.mjs:157`: "the deterministic suites" is too wide. Only the compiler and DX node suites run guarded; tooling, oracle and webpack-owner do not.
- `step-groups.js:75`: a `static` job that turns red after its upload leaves the `pandamstyle` job green.
- `agent-conformance-proofs.mjs:223`: a wrong mapping to an existing test is accepted (5 of 5). A renamed test names the row and the suite, but not the file to edit.
- `agent-conformance-proofs.mjs:272`: replacing `===` with `startsWith` is not caught by a test.
- `test-results.js:101`: an empty result file fails the job without naming the file or the row.

## Expected

- Each operation row has a transport proof or a recorded gap, and a test fails when one is missing.
- The wording of the deterministic requirement matches the suites that run guarded.
- The error messages name the file to edit.
- What a gate cannot detect, such as a wrong mapping, is written where the matrix is described.

Parent: https://github.com/lbframe/pandam-style/issues/4

🤖 Generated with [Claude Code](https://claude.com/claude-code)
