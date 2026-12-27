# Issue #161: Session change detection misses three definition edits (stale artifacts)

State: CLOSED. Labels: agentic-optimizations. Opened 2026-12-04T22:29:14Z, closed 2026-12-06T07:45:13Z.

Found while reviewing the AG-03.2 design note (PR #160, round 1). Each was reproduced on main `8e0145e` by the review and again by the author (see §7 of `docs/architecture/ag-03.2-semantic-projections.md` on `agentic/ag-03.2-design`).

| # | Case | Observed | Freq × sev |
|---|---|---|---|
| 1 | A token value edited from `NaN` to `Infinity` | The session runs no build; all five generated artifacts stay stale, while a fresh build differs. | 1 × 7 |
| 2 | A `token()` mark edited to the literal string `token-ref:<path>` | Stays valid in the live session; a fresh build rejects it. | 1 × 6 |
| 3 | A definition supplied as `applyChanges({ config: { definition } })` | Does not rebuild the design system; artifacts stay stale on a token value edit, while the top-level `definition` route matches a fresh build. | 4 × 7 |

Root class: the change detection compares an encoding that collapses distinct definitions (cases 1 and 2), and the second ingress route never reaches it (case 3).

Plan: AG-03.2 PR 3a (version, routes and binding; #13) introduces the typed encoding and fingerprints the effective merged definition on both routes, which closes this class. This issue tracks it so the fix lands with a regression test for each case, even if PR 3a is re-split.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

