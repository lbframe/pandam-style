# Issue #391: [AG-09.2 follow-up] Declared checks: the lone-signal test timed out once in CI

State: OPEN. Labels: -. Opened 2026-12-26T09:01:31Z, closed -.

`declared-checks-test.js`, test `a tool of the host that ends the server on a lone SIGTERM still does during a check`, failed once in CI with `timed out` at line 778, the last `until`. That is 1 of 590 tests of the step `pandamstyle-in-band`, in [this job](https://github.com/lbframe/pandam-style/actions/runs/51923791839/job/160537014534), on #388. That pull request changes neither the test nor `application-checks/`, so the cause is on `main`.

The host ended with 42 as expected. What timed out is the wait for the end of the processes named in the files `started` and `child`. The log does not say which of the two was still seen as alive.

Two causes fit, from reading the code. **Neither is reproduced.**

1. **The test reads an empty file.** Two tools write the same two files. `writeFileSync` empties a file before it writes. If the second tool is killed in between, the file stays empty, `alive('')` reads `/proc//stat`, which is the global `/proc/stat`, and answers `true` for ever.
2. **A process really survives.** When the server ends, `guardExit` in `application-checks/process.js` calls `killAll` once. It lists `/proc`, then reads each entry. A tool that starts a child after the listing and before its own kill leaves that child alive. The normal end of a check has no such gap, because `endAll` sweeps until nothing is left.

Score of the second one, if it is real: 1 × 3. It needs a child started in the few milliseconds of the sweep.

**Done when** a run on Linux says which cause happens, the test cannot read an empty file, and, if the second cause is real, the sweep at exit repeats, within a limit, until it finds nothing.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

