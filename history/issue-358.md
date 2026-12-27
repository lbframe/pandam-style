# Issue #358: Follow-ups of the verified repairs (#354)

State: CLOSED. Labels: -. Opened 2026-12-25T22:38:45Z, closed 2026-12-26T00:28:34Z.

Found by the independent review of #354. None is reachable by an agent today, because the repair operations are still `planned`.

- `packages/compiler/src/agent/repair/attempts.js`: when the page has a second error, the target of the comparison is `unknown` and the attempt is not recorded. The same edit then runs again, and the next step still says `choose-candidate`.
- `attempts.js`: 32 recorded failures refuse every later repair of the binding, even at a later revision. Expected: the bound stays, and entries that can no longer match are released.
- `packages/compiler/src/project/candidate/manager.js`: removing the second check of the candidate table, or of the whole base, before retention fails no test. Either add a case that needs it or remove it.
- `packages/compiler/src/agent/repair/apply.js`: the header comment says that the manager exposes no retained record. Correct it when #254 joins the two parts.

Refs #24

🤖 Generated with [Claude Code](https://claude.com/claude-code)
