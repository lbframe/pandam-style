# Issue #149: [CE follow-up] Host qualification flakes under load

State: OPEN. Labels: -. Opened 2026-10-22T07:43:13Z, closed -.

Parent epic: #39.

Three qualification flakes observed on a loaded host while working on #143 (PR #148). None of them is in #148's code path; each is filed here with its evidence and a minimal scope. Each item is independent.

## 1. `start()`'s HTTP readiness poll in `tools/pms/qualify-next.mjs` times out on a loaded host

**What it is.** `start()` spawns `next dev|start`, then polls `until(fetch(url, { signal: AbortSignal.timeout(10000) }).status === expectedStatus)`; `until` gives up after 45 s. No browser is involved.

**Evidence (local, 2026-10-22).** Several local runs failed with this timeout, all before any browser read:

| Run | Version | Failed step | Host |
|---|---|---|---|
| loaded A/B, after-1 | #148 | `Timeout: dev-failure-prepare` | 8 busy loops pinned with the run on 4 CPUs |
| full run | #148 | `Timeout: dev-failure-commit` | load average about 20 to 38 from other sessions |
| full run | #148 | `Timeout: dev-restart` | same |
| full run | #148 | `Timeout: dev-server` | load average about 9 to 16 |
| comparison | **unmodified main** (`43d04e4`) | `Timeout: dev-failure-prepared-mutation` | same window as the full runs |

There are two symptoms in the dev-server logs:
- requests answered after about 10 s, so every probe aborts (`GET / 500 in 10.0s`, `10.4s`, `9.1s`);
- a server that prints `Ready in 315ms` and then logs no request and no compilation for 45 s.

**Minimal scope.**
- Determine whether the timeout is only too short for a cold dev compile on a loaded host, or whether the dev server stops answering (second symptom).
- Make a failure name which of the two happened: last probe status or abort, elapsed time, server log tail.
- Any change to the bounds is a separate, explicit decision; nothing here is changed by #148.

## 2. Semantic-dev value assertions time out with the elements present (#136 T35, #137 T10/T11)

**What it is.** These are value-level waits in `tools/pms/qualify-next-semantic-dev.mjs`, not element readiness: the elements exist, and the observed values or canonical files differ from the expected ones. #148's readiness fix does not apply.

**Evidence (CI, 2026-10-22, about 04:05 to 04:17 UTC, concurrent jobs).**

- #136, `tests` run 39720192664 attempt 1, node24 **T35** "Unauthorized author CSS import": `Unobserved condition: semantic failure and retained canonical set; last={"error":"Invalid source changed canonical files ..."}`.
- #137, `tests` run 39720202296 attempt 1, node22 **T10** "Historical accepted snapshot" and **T11** "Burst edits across two modules". From the run's `browserMismatches`:
  - T10: `#historical-style` expected `opacity 1, padding 0px, color rgb(0, 0, 0)`; last observed `opacity 0.351, padding 16px, color rgb(17, 34, 51)` at `/historical`, `readyState: complete`.
  - T11: `#counter` expected `opacity 0.75, text burst-client-15`; last observed `opacity 0.73, text client-initial 0`, while the server text was already `burst-server-15`.
- Both runs passed on attempt 2.

**Minimal scope.**
- For each row, decide from the retained evidence whether this is a harness timing bound being exceeded under load or a product-level stale publication.
- For T35, determine why an invalid source changed the canonical set; that may be a real retention defect rather than a flake.
- Report per row. Value expectations stay unchanged unless a defect is established.

## 3. Vite pilot: 1 000 ms wait for the transform event while the server closes

**What it is.** In `tools/pilot/qualify-vite.mjs`, the "server close with transform pending" case runs a delayed transform and `server.close()` together. If the transform completed, it waits for its `pandamstyle:transform` event with `nextTransform(events, closeCursor, 'src/pages/App.jsx', 1000)`.

**Evidence.** This case did not fail locally: 0 failures in 31 runs under CPU load (8 busy loops on 4 CPUs), plus 3 full pilot runs. It is filed from review only: this is the pilot's shortest explicit event bound, and it runs while the HMR server shuts down. Whether the event can be sent after the client socket is gone is unverified.

**Minimal scope.**
- Establish, by executing, whether a transform fulfilled during `close()` always emits its event before the HMR socket closes.
- Then either keep the bound with that guarantee documented, or classify "completed without event during close" explicitly instead of timing out.
- No timeout change without that evidence.

