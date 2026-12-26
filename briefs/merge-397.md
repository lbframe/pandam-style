Repository lbframe/pandam-style, one bounded task on your pull request #397: repair one test, then merge `main`.

START
Branch `claude/32-coded-errors`, head 61c8f4be08ac3ae699d454c9285233b0c619649c. The coordinator pushed commits after yours: fetch, and work from that exact head. `main` is c80f01fed78d090c1d0bedfb82a7c370ea0a54e6. If the branch on GitHub has another head, stop and say so.

1. THE TEST
`packages/vite/test/agent-owner.test.mjs`, `a definition that does not load stays a host failure until it is taken`, fails about one time in two on Linux. Cause, measured by the independent review: chokidar drops a change of a path less than 50 ms after the change before (`_throttle(EV_CHANGE, path, 50)` in the watcher of Vite). The test saves the file again too early, and Vite never sees that save. The product is right.
- Before a test saves the same file again (the corrected definition; `added.js` in `a failed watcher refresh is a coded state that an attached agent reads`), let that window pass, with a short comment that gives the reason.
- `cssRevision()` returns a new object each time, so `(await cssRevision(server)) !== before` is always true and waits for nothing. Compare `revisionId`, in both tests.
- Change no product file. Weaken no assertion. If the corrected wait shows that the product is wrong, do not hide it: stop and report it.
- Evidence: the two tests pass 20 times out of 20, alone and with the whole file, and each still fails when `eventsTaken` or `refreshSucceeded` does nothing.

2. THE MERGE
Merge `main` at c80f01fe (no rebase, no force push). Expected conflicts: `CHANGELOG.md` (keep both sides), `agentdoc/agentdoc.config.yaml` and `packages/*/agentdoc.yaml` (digests).
- Helpers of the coordinator, on the commit that holds this brief: `helpers/resolve-pins.py`, `helpers/repin-merged.py`, `helpers/repin-changed.py`. Copy them outside the working tree.
- Order: `git merge --no-commit --no-ff <main>`; `resolve-pins.py agentdoc/agentdoc.config.yaml packages/*/agentdoc.yaml` (it prints what differs by more than a digest: resolve that by reading both sides); the texts; build; `node tools/agent/build-operation-reference.mjs` and `node tools/agent/build-agent-resources.mjs`, then both with `--check`; the types of the registry test with `PMS_UPDATE_AGENT_TYPES=1` if they changed; `git add -A`; `repin-merged.py HEAD MERGE_HEAD` (again after a later edit); `agentdoc validate`. For a cited section that changed, read it again before you replace its digest. Commit, then `agentdoc validate`, `agentdoc compile`, `agentdoc check --strict --require-clean`.
- After a commit without a merge, `repin-changed.py` before the commit does the same for the files of that commit.
- Read the result of the merge for each file that both sides changed: nothing of either side is lost.

3. CHECKS
eslint, prettier and flow on the touched files; the Vite owner tests; the Next `host-errors.test.mjs`; `diagnostic-contracts-test.js`, `sdk-errors-test.js`, `candidate-loader-proof-test.js`, `agent-registry-test.js`; `tools/pms/__tests__`. The CI runs the rest.

RULES
The rules of your first brief still hold: no new scope, no dropped or loosened test, public repository, commit trailer. If auto mode denies an action, do not do it another way: say it in the first line of your report. Write a result only after the command that gave it.

HANDOVER
Push the branch once, as a fast-forward, and check that `git ls-remote` gives your head. Do not touch the state or the text of the pull request, and comment nowhere. Push nothing after your report. Last message, in English, under 1200 characters: `CLOUD RESULT merge-397`, denials or `no denial`, head commit, the 20 runs, mutations, conflicts resolved by hand, checks with counts, what was not run.
