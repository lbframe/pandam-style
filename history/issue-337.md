# Issue #337: Turbopack dev can keep a transport error after the damaged member is restored (T32)

State: CLOSED. Labels: -. Opened 2026-12-25T18:18:16Z, closed 2026-12-25T20:32:47Z.

**For an agent that uses PandamStyle:** with Turbopack in development, an error read from a damaged published member can stay on screen after the member is healthy again, until something else changes. The agent then looks for a defect in its own source.

## Observed

Row T32 ("Transport interruption and corrupt member") of `tools/pms/qualify-next-semantic-dev.mjs` failed once on the Node 24 lane (run 51826917828, pull request #333, commit 2e1c999):

`Unobserved condition: HTTP 200 before intentional reload /; last=false`

T32 writes wrong bytes in the published `styles.css`, checks that its own loader call is refused with `PMS_TRANSPORT_CORRUPT`, restores the exact bytes, checks that its loader call succeeds, then waits for the page. In `dev-crash-recovery.log` of that run:

1. The page answers 200, with a compilation just before.
2. Turbopack evaluates the loader for `semantic/Broker.jsx` and gets `PMS_TRANSPORT_CORRUPT: Immutable member was changed: styles.css`.
3. `GET /` answers 500, 498 times in that log, for the 45 seconds of the wait, although the member was restored.

The 38 other rows of the lane passed. So did the Node 22 lane of the same run and the Node 24 lane of the two earlier runs of that pull request. #333 does not change the body of T32.

## Reading of the cause, not yet proven

Turbopack happened to run its loader while the member was damaged, and kept the failed result. Restoring the member invalidates nothing, because the failed evaluation did not declare a dependency that the restoration touches. The row normally passes because no evaluation falls into that short window.

## To establish

- Reproduce it on purpose: force an evaluation of the page while the member is damaged, then restore the member.
- Decide the contract: must a repaired member clear the error by itself, or is an explicit action expected? If it must, a failed loader evaluation has to declare what its recovery depends on, for each transport error code, not only this one.
- Then make T32 test that case on purpose, and keep it independent of a compilation that is still running when the damage starts.

Do not add a retry and do not raise the limit of the wait.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

