# Issue #361: AG-11.1: follow-ups of the operational workflows review

State: OPEN. Labels: -. Opened 2026-12-25T23:13:10Z, closed -.

Found by the independent review of #356 (verdict `approve`).

- [ ] `packages/compiler/src/agent/handlers/install.js`, publication of the new file: the bytes of the staging file are not read again just before it gets its final name. A concurrent edit or a symbolic link swap of that file is published while the receipt keeps the planned digest. Correct it or document the limit.
- [ ] `audit.read --check` on an invalid revision exits 0 and does not show the failed check, only `canonical: null`. This is documented; decide whether the exit status should say it.
- [ ] `agent-install-test.js`: no test rejects the removal of the checks on `yarn.lock`, the version in the lockfile, the installed version, the project identity and the owner of the staging file, nor of the verdict of `--check`.
- [ ] `docs/agent-install.md`: the text on a repeated call is wrong when the inputs changed. The call is then stale, and the second name of the file stays.
- [ ] No hard links, a full disk, a read-only project and a missing project all give `install-io-failed`. An agent cannot tell them apart.

Refs #30

🤖 Generated with [Claude Code](https://claude.com/claude-code)

