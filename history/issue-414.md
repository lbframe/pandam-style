# Issue #414: [AG-02.3 follow-up] Next webpack: a late file event can stop publications until the next change

State: OPEN. Labels: -. Opened 2026-12-26T18:50:50Z, closed -.

A Next webpack development host can stop publishing until the next change of a file.

**Observed** on #413, while the tests of #412 were run with late file events: the loader takes a page before the watcher of the compiler reports the save. The event then opens another revision with the same bytes. The edge compiler does not start again for it, so the revisions of the compilers differ, and nothing is published until another change. With events 100 ms late: 3 of 3 runs. `hostFailure` tells it (`mixed-host-revisions`), so an attached agent sees it. The barrier that waits is older than #406.

Seen beside it, cause not found: with events 5 ms and 10 ms late, the `webpack-owner` case failed in 5 of 6 runs, and in some of them the host kept `host-compilation` after the refused link was removed. It may be another defect.

Not observed without artificial delays: the same case passes 20 times in a row under load, on Node 22 and Node 24.

Score: 2 × 6 = 12, estimated. A slow file system or a container can deliver events that late, and the page then stays old.

**Done when**

- [ ] a test delivers the events of the watcher late, and the host settles without another change;
- [ ] an event that brings the bytes of the current revision opens no new one, or every compiler gets it;
- [ ] the second observation has its cause, and its repair or its own issue;
- [ ] Turbopack and Rsbuild are checked with the same late events.

Refs #412, #413, #410

🤖 Generated with [Claude Code](https://claude.com/claude-code)

