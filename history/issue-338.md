# Issue #338: Session resolution keys: remaining cases where a change does not reach every importer (follow-ups of #328 and #327)

State: OPEN. Labels: -. Opened 2026-12-25T18:22:53Z, closed -.

**For an agent that uses PandamStyle:** in a long development session, a valid project can still be refused, or an answer can differ from a cold build, after some file moves. A full discovery repairs it.

Follow-ups of the independent reviews of #328 (second round, commit a1903e8) and #327 (bounded verification, commit 09f2afc). Neither blocks: both reviews approved. The points marked "same on `main`" were compared with `main` or with the commit before the correction by the reviewer.

## Resolution keys of the session (`packages/compiler/src/project/session/index.js`)

1. **Line 1225.** `resolveLocal` points a shared key to a new answer without telling the other importers. Scenario: a module is renamed on disk before the previous validation, and the rename is declared afterwards. The valid project is refused until a full discovery, in the `explicit` and `watcher` modes. Same on `main`.
2. **Line 1194.** A module restored or renamed but declared as `changed` is still refused. Same on `main`.
3. **Line 2842.** A request that a file no longer makes keeps its key while the file lives: 200 edits give 200 more keys. Same on `main`.
4. In `verified-explicit` mode, declaring a new file that repairs or shadows an import can leave hot answers of `impact` that differ from cold ones: 40 of 840 random steps, the same 40 before the correction of #327. None of 840 in the default mode. The line was not traced.

Points 1, 2 and 4 look like one class: an answer changes and not every reader is told, or the declared kind of change is trusted. Treat them together, and with #332.

## Tests of #328

5. Three of twelve mutations survive in the suite of skipped revisions: `requestedCssFallback` is never set, `requestedCssFallback` is never cleared, `pruneResolution` is off. Add one test for each.

## What the reviews did not run

The complete `verify-pms.sh`, and Node 22.22.0 (22.24.0 was used). CI covers both.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

