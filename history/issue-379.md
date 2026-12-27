# Issue #379: Follow-ups of #376: repair.apply in development servers

State: OPEN. Labels: -. Opened 2026-12-26T05:32:58Z, closed -.

From the independent review of #376 (approved after one correction). None of these blocked the merge.

- [ ] **The owner of a file changes** (2 x 2 = 4, `packages/compiler/src/agent/repair/source-disk.js`). Steps: a source owned by root, a server run as another user that can write in the directory, then `repair.apply`. Expected: the owner stays, or the edit is refused. Observed: the file belongs to the user of the server. The mode is kept.
- [ ] **Vite can serve older CSS after a save that follows an apply** (1 x 2 = 2, `packages/vite/src/index.js`). Steps: save the file 30 to 60 ms after the apply gives it its name, wait 2.5 s, request `/__pandamstyle.css`. Expected: the CSS of the save. Observed: the CSS of the repair until the page module is requested. The save stays on disk. Two saves 10 to 40 ms apart do the same without `repair.apply`.
- [ ] **A store failure names no file** (1 x 1 = 1, `packages/compiler/src/agent/handlers/repair.js:339`). Steps: after `repair.simulate`, move `src` outside the project and put a symbolic link in its place, then apply. Expected: `files` names the path. Observed: `source-store-failed`, next step `review-files`, `files: []`.

Reported by the author of #376, not checked again:

- [ ] The Vite watcher drops saves that follow each other closely (also before #376).
- [ ] The Vite development server does not start on an invalid page (also before #376).
- [ ] A source root that contains the output directory cannot be simulated.

Not done, by choice: `publish` stays planned, and there is no create, delete or overlay edit.

Part of #4. Refs #25.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
