# Issue #98: [AG-00.1 follow-up] Oracle false rejects for canonical links and fetchPriority images; protocol guard wording

State: CLOSED. Labels: -. Opened 2026-10-18T23:36:14Z, closed 2026-10-19T19:34:35Z.

Follow-up of AG-00.1 (#5, PR #88), parent epic #4. Non-blocking items recorded by the independent review under `docs/agent-delivery-protocol.md` (bounded verification → follow-up issue).

## Oracle false rejects (inherited, not regressions)
- A non-stylesheet `<link rel="canonical" href="…">` rendered by agent code fails the style-channel scan; only stylesheet/preload links should be style channels.
- A plain `<img src="…" fetchPriority="high">` fails (resource-handling rule); it should pass unless it carries a style channel.

Reproductions: reviewer script `/tmp/ag001-review-r5-regressions.mjs` cases `link-canonical`, `img-preload` (re-create as fixtures `good-link-canonical`, `good-img-fetch-priority`).

## Documentation
- `docs/agent-delivery-protocol.md` (Publication): the AG held-out guard is described as landing with AG-00.1 (PR #88). PR #88 is merged (33c10d0) — reword it as an existing guard (`node benchmarks/agentic/bin/pms-agentic.mjs heldout guard`).

## Acceptance criteria
- Both cases graded `pass` with good fixtures; no existing bad fixture changes verdict; determinism 3 reps; corpus patch bump with custody entry; CI green.
- Protocol sentence updated; AgentDoc `check --strict` passes.

Must land before AG-00.3 (#7) freezes thresholds, or be explicitly deferred with the corpus version recorded in the baseline.


## To evaluate before the AG-00.3 freeze (from the AG-00.2 smoke runs, 2026-10-19)
- [ ] In two of six real composition attempts (claude-sonnet-5-5 in r2, gpt-6.1-sol in r3) the agent deleted the compiler's generation state file `..pandamstyle.pms-state.json`, which `generated-untouched` then grades as a failure. The file shows up as untracked in the fixture (not covered by the fixture's `.gitignore`), which invites "cleanup". Decide whether this is (a) a genuine agent error the baseline should measure, or (b) a fixture defect (a real consumer project following the PandamStyle docs would ignore it) — and if (b), fix the fixtures (corpus patch bump, custody entry) before thresholds are frozen. Evidence: `benchmarks/agentic/runner/smoke/2026-10-19/` (PR #112) and DESIGN §9.4.

