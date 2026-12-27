# Issue #419: [AG-12.1 follow-up] Declare for each operation the refusals that it can raise, and test each one

State: OPEN. Labels: -. Opened 2026-12-26T21:02:13Z, closed -.

Follow-up of #34 (AG-12.1), found by the proof matrix of #417. The matrix records these gaps; it does not close them.

- `session.status`, `checks.list` and `extend.result` declare the refusal `not-initialized`, and succeed on a session that is not initialized. An agent reads a case that does not exist.
- Eight operations (`candidate.*`, `repair.*`, `extend.*`, `migration.*`) share one list of candidate refusals. Several may never raise most of them, for example `candidate.read` or `candidate.cancel`.
- 27 of the 43 implemented operations have at least one declared refusal or effect without a test that provokes it. The list is in the description of #417 and in `tools/pms/agent-conformance-operations.mjs`.

## Expected

- The registry declares for each operation the refusals that it can raise, and no other. The generated reference and types follow.
- Each declared refusal has a test that asserts the reason in the answer of that operation, or a recorded reason why no test can provoke it.
- No refusal disappears that an agent can really receive: check it in the code before removing it from a list.

Parent: https://github.com/lbframe/pandam-style/issues/4

🤖 Generated with [Claude Code](https://claude.com/claude-code)

