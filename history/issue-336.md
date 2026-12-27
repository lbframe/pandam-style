# Issue #336: T3.6 counts the publication in its one-second close bound and fails on a slow runner

State: CLOSED. Labels: -. Opened 2026-12-25T18:05:56Z, closed 2026-12-25T19:14:48Z.

**For an agent that uses PandamStyle:** nothing changes. This test decides the verdict of every pull request, so it must fail only for the defect that it names.

## What happened

In `packages/next/test/webpack-owner.test.js`, "T3.6 build closes within one second with a dispatched request and an idle attachment" failed once on a GitHub runner with `Next build close exceeded 1000 ms` (run 51825363252, pull request #333, commit 8059aa0). The 26 other tests of the suite passed. The same test passed about 15 minutes earlier on the previous commit of that pull request (run 51824541898) and on `main` (run 51820301897). The commit between the two runs changes only `tools/pms` and the catalogue.

That runner was slower: 232 s for the suite, against 174 s and 213 s in the two other runs.

## Cause, read from the code and not yet measured

T3.6 of `docs/architecture/ag-02.3-next-webpack-owner.md` asks that the *close* settles within a stated bound. `withinBuildClose` starts its clock when the test writes the file `build-complete`. The held adapter then finds that file by polling, runs the whole `onBuildComplete`, publication included, and only then closes the bridge and the owner. The one second therefore covers the publication too.

## Proposed correction

- Keep the bound of one second and start it at the `committed` event, so that it measures the close.
- Report the measured close time, passed or failed, so that a slow close and a slow publication can be told apart.
- Prove that the test still rejects a close that waits for connections to drain.
- Look for the same pattern in the other bounded waits of this file.

Do not raise the bound and do not add a retry. #283 changes the same file: start after it.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

