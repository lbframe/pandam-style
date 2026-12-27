# Issue #151: [AG CI follow-up] Docker daemon-wide races left after #145 (runner-digest-covered) and channel-audit timing

State: OPEN. Labels: -. Opened 2026-10-22T08:11:30Z, closed -.

Follow-ups from #145 (docker-test image race on the shared CI Docker daemon). #145 fixed the race in test code only (per-run image tags, a daemon-wide lock whose lifetime is the holder process, classification of refused attempts on `'close'`), keeping the runner tree digest `27092b35…` bound by the frozen baseline gates unchanged. The items below need digest-covered runner code or are out of #145's scope.

- [ ] **`dockerSubnets()` list-then-inspect race** (`benchmarks/agentic/runner/src/docker.mjs`, digest-covered): it lists every network, then inspects them all in one call and throws if one disappeared in between. #145 serializes docker-test suites, but Docker users that don't take the lock (smoke/provider-backed runs, other projects on the same daemon) can still trigger it. Minimal fix: inspect per ID and skip vanished networks. Needs a runner digest change → plan it with the next baseline/epoch, not alone.
- [ ] **First creation of `pms-agentic-egress`** uses inspect-then-create; two runs on a fresh daemon can race (digest-covered; only before the network exists).
- [ ] **Channel-audit timing under heavy concurrent load**: `channelAudit.cliNonDumpable === null` when a single blocking `docker run` audit sample misses the fixture CLI's ~6 s lifetime (`samples: 1`). Not seen in CI; reduced by #145's serialization. Test-only mitigation: longer `sleep`/`holdStream` in the docker-test scenarios.
- [ ] **CI wait time**: concurrent `agentic-corpus` jobs now serialize their Docker phase (bounded wait 45 min, then a failure naming the holder). Watch job durations on the CI host.

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

