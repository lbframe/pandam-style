Repository lbframe/pandam-style, one bounded task on your pull request #398: merge the other half of #32 into it.

START
Branch `claude/32-human-surface-removal`, head f1165054ee67856e46bb2aef0faffeca3ffe6218 (approved by an independent review). Merge commit 97f0b8d4be39fbfc0657a8721b15f4097b57b685: it is the head of #397 (coded errors of the SDK and the hosts), it contains `main` at c80f01fe, and it goes into `main` first. If your branch on GitHub has another head, stop and say so. Merge that exact commit, no rebase, no force push, whatever happens later on `main`.

1. THE MERGE
Conflicts: `CHANGELOG.md`, `docs/architecture/ag-13.1-surface-inventory.md`, `packages/compiler/__tests__/pandamstyle/agent-standalone-test.js`, `packages/compiler/src/protocol/diagnostics.js`, `packages/vite/src/index.js`, `tools/pms/verify-dx-runtime.mjs`, and digests in `agentdoc/agentdoc.config.yaml` and `packages/*/agentdoc.yaml`.
- Before you resolve a file, read what each side did to it since f2e5f39c3a3f592e90a892b97e6a30565a18c735 (`git diff f2e5f39c <side> -- <file>`). The result holds both: what your change removes stays removed, and what #397 adds stays: `hostFailure` with its open events in Vite, the codes, the `PmsError` refusals.
- Vite: #397 added `eventsTaken` and `refreshSucceeded` around the observation events that you removed. Keep the first, drop the second.
- An error that your change throws (a refused engine option, `onDiagnostics`) follows the form of #397: a `PmsError` with a code, a rule and a context that names the option.
- Files that merged without a conflict can still be wrong together: search for each removed export, event, option and `formatDiagnostic` in what #397 added, and for a `TypeError` that a test of yours still expects.
- The inventory: counts, tables, the field `removal` and section 10 hold the entries of both pull requests. `packages/compiler/src/api/engine-options.js` and the new sites of errors are in the list of #397 if that list covers them.
- The entry `ERR-display-source` is not finished: `compile()` on an unresolved and on a dynamic import still gives `file: null`. Mark it open with that fact. A later change repairs it (#401). Do not repair it here.
- Helpers of the coordinator, on the commit that holds this brief: `helpers/resolve-pins.py`, `helpers/repin-merged.py`, `helpers/repin-changed.py`. Copy them outside the working tree. Order: `git merge --no-commit --no-ff <commit>`; `resolve-pins.py agentdoc/agentdoc.config.yaml packages/*/agentdoc.yaml` (it prints what differs by more than a digest: resolve that by reading both sides); the other files; build; `node tools/agent/build-operation-reference.mjs` and `node tools/agent/build-agent-resources.mjs`, then both with `--check`; the types of the registry test with `PMS_UPDATE_AGENT_TYPES=1` if they changed; `git add -A`; `repin-merged.py HEAD MERGE_HEAD` (again after a later edit); `agentdoc validate`. For a cited section that changed, read it again before you replace its digest. Commit, then `agentdoc validate`, `agentdoc compile`, `agentdoc check --strict --require-clean`.
- Put nothing in this merge that is not needed to join the two changes. If they contradict each other on a behaviour, stop there and report it.

2. CHECKS
eslint, prettier and flow on the touched files; all the compiler suites (`tools/pms/run-compiler-tests.js`, both lanes); the Vite tests; the Next semantic-dev tests; the tests of `packages/core`; `tools/pms/__tests__`; `tools/agent`. Then `git diff <first parent> HEAD` against `git diff f2e5f39c 97f0b8d4b`, file by file for the files of the list above: say what differs and why. The CI runs the rest.

RULES
The rules of your first brief still hold: no new scope, no dropped or loosened test, public repository, commit trailer. If auto mode denies an action, do not do it another way: say it in the first line of your report. Write a result only after the command that gave it.

HANDOVER
Push the branch once, as a fast-forward, and check that `git ls-remote` gives your head. Do not touch the state or the text of the pull request, and comment nowhere. Push nothing after your report. Last message, in English, under 1300 characters: `CLOUD RESULT merge-398`, denials or `no denial`, head commit, each file resolved by hand with one phrase on the choice, checks with counts, what was not run.
