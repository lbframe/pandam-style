# Issue #426: Agent operations: two refusals tell the agent the wrong thing, and the heap limit of a candidate can be off

State: OPEN. Labels: -. Opened 2026-12-27T00:14:44Z, closed -.

Found by the author of #424 (#419), which only makes the declared lists exact and changes no answer.

1. `extend.check` answers `internal-error` / `PMS_INTERNAL` / `revoked`, which it does not declare, when its binding is disposed or its session closes while its check is being kept. `repair.simulate` and `migration.plan` answer `denied-access` in the same state. Expected: the same answer for the three, declared.
2. While a candidate check runs, `repair.apply`, `extend.apply` and `migration.apply` answer `stale-revision` / `compiler-identity-mismatch`, and tell the agent to propose again. The compiler did not change: its only worker is busy. Expected: a refusal that says "busy, try again", with the retry policy that goes with it, so that the agent does not throw a good proposal away.
3. `candidateLimits.heapMb: 1` ends the whole owner process instead of the check, and `--max-old-space-size` in `NODE_OPTIONS` turns the heap limit of a candidate off. Expected: a minimum that is refused at the start, and a limit that holds or is reported as absent.

Each one needs a test that provokes the state through the operation. The tests of #424 that now expect `compiler-identity-mismatch` for a busy worker change with point 2.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

