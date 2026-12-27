# Issue #344: [CI] T4.12 compares descriptors with a baseline that may not be at rest

State: CLOSED. Labels: -. Opened 2026-12-25T20:20:47Z, closed 2026-12-25T22:32:56Z.

## Problem

`T4.12 Rsbuild dev returns to its pre-client fd count` (`packages/rsbuild/test/owner-dev.test.mjs`) failed once in CI, on pull request #340, whose changes do not touch the Rsbuild host or this test:

```
error: 'cycle 1: live fd increase'
verifyClientDescriptors (tools/pms/owner-lifecycle.mjs:358)
```

Run 51841163624, job `pandamstyle-packages`. The same step passed on #339 at about the same time.

## Likely cause (read from the code, not reproduced)

`verifyClientDescriptors` lists the descriptors of the host once, as soon as the host says it is ready, and uses that list as the baseline. It then requires `attached.length > baseline.length`. If the host still holds a short-lived descriptor at that moment, and closes it while the client connects, the new socket only compensates for it: the count is equal and the assertion fails, although the socket is there.

The next assertion already checks the exact fact (one new host-side socket). The final comparison with `baseline.length` would suffer from the same unstable baseline.

## Expected

- Establish the cause first: record which descriptors differ when the assertion fails.
- The baseline is taken once the host is at rest, with a bounded wait, and a failure prints both lists.
- The test still rejects a host that keeps one descriptor per client, and a host that opens no socket: prove both by mutation.
- Check the other callers of `verifyClientDescriptors` (Vite and any other host) for the same baseline.
- No retry, no wider tolerance on the count.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

