# Issue #174: Flaky CI: agent-dirty-input-test asserts a 5 ms wall-clock bound on session_scan_ms

State: CLOSED. Labels: -. Opened 2026-12-05T07:43:28Z, closed 2026-12-05T23:32:54Z.

`packages/compiler/__tests__/pandamstyle/agent-dirty-input-test.js:148` asserts `expect(seen.durationsMs.session_scan_ms).toBeLessThan(5)`. That is a single wall-clock sample against a fixed 5 ms limit.

**Observed.** On #165 head `63ac3464`, attempt 1 failed on runner `gha-ikoula-4` (job 145571218338) with `Received: 7.271594`. The rerun on `gha-ikoula-9` passed, and so did the next head. No timeout was involved and the compiler code was unchanged, so this is noise on a shared 2 vCPU runner.

**Score.** Frequency 4 × severity 4 = 16, above the project threshold of 8. A random red on the required `pandamstyle` job blocks every PR.

**Expected.** Do not assert absolute wall-clock time in a correctness suite. Assert the work done instead: a scan count or the number of files visited. If a timing assertion is kept, it must use the paired-ratio method of the CE-00.3 perf gate.
