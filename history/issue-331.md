# Issue #331: Isolated candidates: follow-ups from the review of #326 (private token digests, limits, test hygiene)

State: OPEN. Labels: -. Opened 2026-12-25T16:55:11Z, closed -.

Follow-ups from the independent review of #326 (isolated candidates, #23) at `b88d2216687318ae5786ec24260824a4046f7e09`. Verdict: approve, five findings, none blocking. The first two are privacy points that already exist on `main`: settle them with #318, before #24 or #25 rely on these receipts.

- [x] **Medium, on `main` too: `codeSha256` changes with a private token** (`packages/compiler/src/project/candidate/target-data-entry.js:121`). When a theme overrides a value with a private token, the digest of the compiled module follows that value, and `payloadDigest` follows the digest. Someone who can create candidates can test guesses of the private value.
- [x] **Low, on `main` too: the `snapshot-limit` refusal reveals the size of the private definition** (`packages/compiler/src/project/candidate/manager.js:156,172`), when the base is close to the limit.
- [ ] **Low: a test title claims more than the test proves** (`candidate-operations-test.js:251`, "candidate responses and logs do not depend on private declarations"). Only unreferenced private declarations are tested. Rename it, or cover referenced ones once the first point is settled.
- [ ] **Low, on `main` too: each process test leaves a `pms-fixtures-*` directory** in the temporary folder (`pms-helpers.js:50-58`, 10 runs out of 10).
- [ ] **Low: the 1 s idle window depends on real time** (`candidate-operations-test.js:483`). It could fail on a slow machine. Not reproduced, including under CPU load.

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)



