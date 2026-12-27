# Issue #108: [AG-00.2 follow-up] Runner hardening before smoke and before installation tasks

State: OPEN. Labels: -. Opened 2026-10-19T10:41:57Z, closed -.

Follow-ups of AG-00.2 (#6, runner merged in #105 / b4c8661), parent epic #4. Non-blocking items from the independent review (docs/agent-delivery-protocol.md: follow-ups are filed, not added to the delivered scope).

## Required before the authorized smoke run
- [x] **Self-test host binding churn** (fixed in #109): the isolation self-test binds the host address set, including IPv6 link-local addresses. On a busy host (containers restarting replace veth interfaces) preflight rejects a valid self-test (observed locally: B5 Docker test). Drop link-local addresses from the binding (they are already skipped as probe targets); keep fail-closed behaviour for routable addresses.

## Before enabling installation tasks / second grading pass (G2)
- [ ] Memory-limit check in the self-test and hostile host-build tests (F41/F42).
- [ ] Preserve executable bits in grader staging (currently normalised 0755 → 0600).
- [ ] Local pinned package mirror for the 3 installation tasks (currently refused).

## Telemetry completeness
- [ ] Claude control-socket audit (currently `null`) and anomaly thresholds on proxy/audit counts (missing data stays `null`).
- [ ] Aggregate memory bound on the adapters' accumulated event/usage structures (per-line and raw-stream caps exist).

## Accepted residual (no action)
Run records are not tamper-evident against the machine operator (DESIGN.md §11.2 item 17), by maintainer decision.



## Found during the smoke run (2026-10-19)
- [ ] A `selftest` process killed mid-run (e.g. its parent session dies) leaves its `pms-st-*` containers and networks behind; the runner's recovery does not track self-test resources. Register them like attempt resources, or clean stale `pms-st-*` at the next start.

- [ ] Flaky Docker test `channel audit … a tool child holding the stream is a foreign holder` (`foreignStreamHolders >= 1`): failed once on PR #113's CI (no runner change in that PR), passed on re-run. Make the sampling deterministic (e.g. the test child signals readiness before the audit samples) instead of timing-dependent.
- [ ] React DOM `preload(href, { as: 'image' })` called directly by agent code writes to `<head>` outside a rendered element and is rejected; consider grading non-style resource hints like rendered hoisted elements (corpus change → separate decision).

