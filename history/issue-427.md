# Issue #427: Next: a known file changed while the development server starts stays old until it is requested

State: OPEN. Labels: -. Opened 2026-12-27T00:16:03Z, closed -.

Found by the author of #423 (#411), which corrects the same window for Vite.

A **known** source file that changes between `initialize()` and the moment when the watcher follows it is not taken by the Next adapters (webpack and the Turbopack coordinator). The old CSS stays until something requests the file, or until its next save. Rsbuild takes every case. Observed by the author with the start of the watch held back; not yet confirmed in a real Next application with Turbopack.

Expected: a change saved during the start is served without another save, as for Vite after #423, with a test that holds the start of the watch.

Related: #414 (a lone new symlink never reported in the webpack owner suite).

Also seen: the race of one Vite test, "dev audit grant excludes writes from the real Vite watcher" (`packages/vite/test/agent-owner.test.mjs`), 2 failures in 340 runs on `main` under load.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

