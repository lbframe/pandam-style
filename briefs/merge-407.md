Repository lbframe/pandam-style, one bounded task on your pull request #407: merge the change of #406 into it, and close the last two inventory entries.

START
Branch `claude/32-remove-pms-build`, head f23185d0a4691634c9b4a1af38f8bfae635fd6bc. Merge commit 144ece46fe0579614f2ca0406ae91996dc62e1c9: the head of #406 (the refusals of the development hosts in `hostFailure`, the position of compile failures), which contains your base 13bfa722. #406 is in review and will reach `main` first. If your branch on GitHub has another head, stop and say so. Merge that exact commit, no rebase, no force push, whatever happens later on `main` or on #406.

1. THE MERGE
Conflicts: `CHANGELOG.md`, `docs/architecture/ag-13.1-surface-inventory.md`, `ag-13.1-surface-inventory.v1.json`, and digests in `agentdoc/agentdoc.config.yaml` and `packages/*/agentdoc.yaml`.
- Before you resolve a file, read what each side did to it since 13bfa7222bff47685ac6b70796b120e3b887fa38 (`git diff 13bfa722 <side> -- <file>`). The result holds both.
- The inventory: #406 closes its own entries and retains `OPT-host-callbacks` (`onEvent`); yours closes the eight on `pms-build`. All are closed or retained together. The Markdown, the JSON, the counts, section 10 and your corrected check A.8 agree.
- Files that merged without a conflict can still be wrong together. Check at least these two:
  a. #406 adds tests to `agent-publish-test.js`, `removed-surfaces-test.js` and the host suites, and edits `docs/reference/compiler-api.md`. None uses `pms-build`, `BUILD_BIN` or `PMS_JSON`, and none names the command as present. Your search of answer c gives the same list as before, plus reasons for anything new.
  b. Since #406, `compile()` throws the diagnostics of `agentResult()`: paths in the project, and `PMS_COVERAGE_GAP` for a refused syntax. Your tests that moved to the public SDK (`tests/support/build-project.mjs`), `collect-regression-cases.js` and `package-qualification.js` still state the exact diagnostics: update an expectation only where #406 changed the behaviour on purpose, and list each one.
- Helpers of the coordinator, on the commit that holds this brief: `helpers/resolve-pins.py`, `helpers/repin-merged.py`, `helpers/repin-changed.py`. Copy them outside the working tree. Order: `git merge --no-commit --no-ff <commit>`; `resolve-pins.py agentdoc/agentdoc.config.yaml packages/*/agentdoc.yaml` (it prints what differs by more than a digest: resolve that by reading both sides); the other files; build; `node tools/agent/build-operation-reference.mjs` and `node tools/agent/build-agent-resources.mjs`, then both with `--check`; the types of the registry test with `PMS_UPDATE_AGENT_TYPES=1` if they changed; `git add -A`; `repin-merged.py HEAD MERGE_HEAD` (again after a later edit); `agentdoc validate`. For a cited section that changed, read it again before you replace its digest. Commit, then `agentdoc validate`, `agentdoc compile`, `agentdoc check --strict --require-clean`.
- Put nothing in this merge that is not needed to join the two changes. If they contradict each other on a behaviour, stop there and report it.


2. AFTER THE MERGE, ONE COMMIT
- The product owner decided that the root `README.md` keeps its banner and its block "Install with your agent": https://github.com/lbframe/pandam-style/issues/32#issuecomment-8097482680. `DOC-readme-banner` and `DOC-readme-human` become retained, with that reason and that link, in the form that #406 uses for `onEvent`. The README itself does not change. Correct the counts, the tables, the check A.8 if it needs it, section 10 and the changelog.
- Section 6 of the inventory still lists `onEvent` as to be replaced. Correct that sentence, or say beside it that section 10 changed the decision.
- After this commit, no entry of the inventory waits for a removal. Print the count that shows it.

3. CHECKS
Run independent suites at the same time when the machine has the room. eslint, prettier and flow on the touched files; all the compiler suites (`tools/pms/run-compiler-tests.js`, both lanes); the Vite, Rsbuild and Next tests, `webpack-owner.test.js` included; `tools/pms/__tests__`, `candidate-archives.test.mjs` and `collect-regression-cases.js`; `tools/agent`; `node tools/pms/package-qualification.js <out>` once at the final head. Then `git show --remerge-diff` of the merge: read it whole, and explain each hunk that is not a digest. The CI runs the rest. The failures that you saw on the base in your container are not yours: name them again if they remain, and nothing else.

RULES
The rules of your first brief still hold: no new scope, no dropped or loosened test, public repository, commit trailer. If auto mode denies an action, do not do it another way: say it in the first line of your report. Write a result only after the command that gave it.

HANDOVER
Push the branch once, as a fast-forward, and check that `git ls-remote` gives your head. Do not touch the state or the text of the pull request, and comment nowhere: the coordinator writes the text. Push nothing after your report. Last message, in English, under 1500 characters: `CLOUD RESULT merge-407`, denials or `no denial`, head commit, each file resolved by hand with one phrase on the choice, the answers to a and b, the counts of the inventory, checks with counts, what was not run. Then five short answers, each with a command, a path or `file:line`, `not done` or `not applicable`: (1) the change itself ran, with the changed tests and those of the touched modules, including those that the CI does not run; (2) each added test fails with the fault that it is for; (3) the search that lists what is left of what you removed; (4) the documents that the change touches, and the sentences that it made false elsewhere; (5) what was not run.
