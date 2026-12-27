# Issue #364: AG-07.3: follow-ups of the connected repair review

State: OPEN. Labels: -. Opened 2026-12-26T00:16:15Z, closed -.

Found by the independent review of #362 (verdict `approve`).

- [ ] `packages/compiler/src/project/candidate/manager.js`, before the retention of a repair: the comment that justifies the removed comparison is false. A throwing `applyChanges` changes the overlays at the same revision, so the promotion answers `retained` where it answered `stale` before. The apply still refuses with `base-diverged` and writes nothing. Restore the refusal or correct the comment, and correct the same claim in `agentdoc/agentdoc.config.yaml`.
- [ ] `packages/compiler/src/agent/repair/attempts.js`: after a release at the bound of 32, a source that returns to its older bytes lets a failed edit run once more.
- [ ] `docs/architecture/ag-07.1-isolated-candidates.md`: once the binding is gone, no request reports an interrupted write. Only `recover()` does, and no product code calls it.
- [ ] `verified-repairs-test.js`: a margin of 1 s fails under load. It was there before #362.
- [x] When a second error keeps the target of a repair unknown, propose a better next step.

- [ ] `manager.js`: no test rejects the removal of the `modulesDigest` comparison before a second retention (from #358).

Refs #25

🤖 Generated with [Claude Code](https://claude.com/claude-code)


