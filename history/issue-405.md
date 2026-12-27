# Issue #405: [AG-13.2 follow-up] Publish without a host: findings of the review of #402

State: OPEN. Labels: -. Opened 2026-12-26T15:41:37Z, closed -.

Follow-up of the independent review of #402 (operation `publish`, AG-13.2): approved. None of these blocks.

- [ ] 2 × 2 = 4, not introduced by #402. `packages/compiler/src/frontend/babel/compile-file.js`: with `--project` from another working directory, an unchanged project goes from generation 1 to generation 2, because the paths in `relayEdges` follow the working directory. `pms-build` does the same. The cause was read in the code and not confirmed. Expected: the working directory changes no published byte.
- [ ] 1 × 3 = 3. `packages/compiler/src/api/project.js`: in one session of the SDK, a second publication after a generated file was deleted keeps generation 1 but gives another `artifactDigest` (`build-report.json` differs). Expected: one generation has one digest, or the note says why not.
- [ ] 10 × 1 = 10, older than #402. The identity `revision.projectId` is the absolute path of the project by default, in the result of `publish` as in the envelope of each operation. The reader is the agent that works in that project, so nothing leaks to a new reader. Expected: the reference says so, or a decision to change the identity, for all the operations at once.
- [ ] One mutation survives: the MCP launch always forwards the grant `publish`. The tool stays refused, so the effect is nil. Expected: a test, or the reason in one line.

Refs #32

🤖 Generated with [Claude Code](https://claude.com/claude-code)

