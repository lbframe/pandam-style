# Issue #334: Source journal: settle before repair.apply uses it (follow-ups of #235 and #217)

State: OPEN. Labels: -. Opened 2026-12-25T17:46:56Z, closed -.

Follow-ups from the independent review of #235, which contains #217 (private source journal and write adapter, #25), at `edf1251508db91e4fa4558dafc5bdb559f329204`. Verdict: approve, because nothing public calls this code yet. **Settle the first five before `repair.apply` or any host uses it.**

J is `packages/compiler/src/agent/repair/source-journal.js`, W is `source-write-adapter.js`.

- [x] **Two paths that name one file** (J:260): the first edit is lost and the receipt still says `applied`.
- [x] **No second check just before each write** (J:267): an edit made by a writer that ignores the lease is overwritten and the receipt says `applied`.
- [x] **Errors can carry source text** (J:153, 269), through a foreign journal or an error thrown by the host.
- [x] **A corrupt journal blocks its slot** (J:153) and no way out is documented.
- [x] **A host callback that never settles keeps the lease** (J:269). The other writers get `EADDRINUSE`, which does not say why.
- [ ] A journal that is a symbolic link (W:44) gets a second lease, and the link is replaced.
- [ ] A lone surrogate in the content is written as U+FFFD without a word (J:66).
- [ ] 5 of 19 mutations survive in `source-journal-test.js`: real path, digest, size and two state checks.

Not run by the review: the lease on macOS and Windows, and Node 22.22.0 (22.24.0 was used).

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)


