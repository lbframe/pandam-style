# Issue #332: Project session: four differences with a cold build found by random edit sequences (roots, coverage, overlays)

State: OPEN. Labels: -. Opened 2026-12-25T16:56:13Z, closed -.

Found by the independent review of #328 (style changes lost when a revision is skipped, #321), with random edit sequences compared to a cold build. These four also fail on `main`, so #328 does not cause them. Reviewed commit: `d7d958f3879631e54824cec53c53762462e687f6`.

- [ ] **A source root that is enabled again keeps its old file list** (`packages/compiler/src/project/graph/coverage.js:323`): the published CSS lacks a file added in the meantime.
- [ ] **A change of `roots` and a removal in the same transaction are wrongly refused** (same place; the cause is not verified).
- [ ] **`sourceDigest` is `null` after a file comes back into the covered set.** Line not located.
- [ ] **A new file that exists only as a source overlay is not covered.** Line not located.

Each one needs a reduced sequence as a regression test first.

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

