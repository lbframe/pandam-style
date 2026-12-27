# Issue #318: AG-07.1 · Follow-ups from the review of isolated candidate checks (#213)

State: OPEN. Labels: -. Opened 2026-12-25T05:02:58Z, closed -.

Follow-ups from the independent review of #213 at `7d5d87ab06dd3a80bdb8e737be0e1d5062ac7622` (verdict: approve, no blocking finding). Paths are in `packages/compiler/src/` unless stated. Refs #23.

To settle before #24 or #25 relies on a candidate verdict:

- [x] **A design-system definition file inside a source root can be part of a candidate** (`project/candidate/target-data-entry.js:121`, `project/candidate/manager.js:278`). A candidate edit that renames a public token returns `success`, `ok`, `complete`, although the design note says a definition change is not a candidate input. In that layout `codeSha256`, `mapSha256`, `evidenceDigest` and `payloadDigest` also cover bytes of private values. The documented layout keeps the definition outside the source roots, and `main` already serves that file's `identity.sourceDigest`. Either refuse such an edit or make the verdict and the digests say what they do not cover.
- [ ] **The planned `proposalDigest`** (design notes ag-07.1 and ag-07.2) would bring back a fingerprint of private input. Settle its input first: a digest is served only if every byte of its input is visible to the consumer.

Lower priority:

- [ ] The schema allows texts of 262,144 characters, but texts over 4,096 are refused (`agent/registry.js:520,530`, `agent/snapshot.js:23`).
- [x] `snapshot-limit` can reveal the length of private values (`project/candidate/manager.js:158,174`), only close to the 16 MiB limit.
- [ ] Untested behaviours: the final evidence check (`project/candidate/project-view.js:144`), `unconsumedChanges` (`project/candidate/project-view.js:147`), `session.close()` waiting for its workers (`api/project.js:1306`).
- [ ] Four fixtures end `candidate-incomplete` where the owner reports diagnostics. Never a false success.
- [ ] Divergence answers lack the paths and the `candidate.create` reference promised by the design note (`project/candidate/manager.js:258`).

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)


