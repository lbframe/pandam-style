# Issue #329: Follow-ups from the review of the parallel CI verification (#325)

State: OPEN. Labels: -. Opened 2026-12-25T16:16:10Z, closed -.

Follow-ups from the independent review of #325 (the CI split) at `49a4a7112c946e124a799504c6c96d37b617ef0b`. Verdict: approve, no false green that the real pipeline can produce, no lost check.

- [ ] **The joiner ignores a skipped step that has no contract** (`tools/pms/join-groups.js:158`). A step added to `verify-pms.sh` but to neither `STEP_CONTRACTS` nor a group is filtered out everywhere and the joined verdict stays green. Today four tests of `tooling-verification-test.js` catch it. Report any row whose step is not in `STEP_CONTRACTS`.
- [ ] **Status and exit code are not cross-checked** (`tools/pms/join-groups.js:188`). A setup row recorded `failed` with code 0 in one group can be hidden by the row of another group. `record_step` cannot write such a row today.
- [ ] **Changes to the workflow file that no test rejects.** These mutations of `.github/workflows/tests.yml` survived the test suite: `if: false` on the floor check, `if: false` on the join step, `PMS_SKIP_PILOT` set for the packages job, `fetch-depth` removed from the packages job, `PMS_CHROMIUM` removed from the compiler job. A mutation of `run-summary.js` that stops counting failed rows survived too.

The review reported five findings. The log available to the coordinator cut its text after the second one; the third item above comes from the mutation results in that log.

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

