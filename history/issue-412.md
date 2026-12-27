# Issue #412: [AG-13.2 follow-up] Next: a host-failure test reads the status before the watcher reports the save

State: CLOSED. Labels: -. Opened 2026-12-26T17:36:17Z, closed 2026-12-26T19:07:25Z.

Test `a publication that fails is a state until the next one` (`packages/next/test/semantic-dev/host-failure.test.mjs`, added by #406) failed once in the CI: [job](https://github.com/lbframe/pandam-style/actions/runs/51982932061/job/160723358991), on #407, which changes nothing in `packages/next`. In that run it failed on Node 24 and passed on Node 22.

```
Expected values to be strictly equal: 'valid' !== 'invalid'
host-failure.test.mjs:138
```

**Cause, read in the code, not reproduced.** The test saves an invalid page, calls `settle()` and expects a rejection, then reads the status once. `settle()` is a loader request. It calls `watcher.flush()`, which only takes the events that the system has already delivered (`packages/next/src/coordinator.js`, `transform`). When the event of the save is late, the request works on the revision before it, whose publication still fails. The rejection comes from that older failure, `assert.rejects` accepts it because it names no reason, and the status is still `valid`. The event arrives a moment later.

So the adapter is not at fault here: the status gives the revision that the coordinator knows. The test does not wait for the fact that it needs.

Score: 3 × 3 = 9 for the test, because a false red costs a full CI run.

**Done when**

- [ ] the cause is reproduced on purpose, by holding back the event of the watcher;
- [ ] the test waits for the revision of the invalid page and names the reason of each rejection, without a fixed wait and without a weaker assertion;
- [ ] the other tests of #406 with the same pattern (a save, a request, one read) are corrected or shown to be safe;
- [ ] 20 passes in a row under load, on Node 22 and Node 24.

Refs #32, #406

🤖 Generated with [Claude Code](https://claude.com/claude-code)

