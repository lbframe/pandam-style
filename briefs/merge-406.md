Repository lbframe/pandam-style, one bounded task on your pull request #406: merge `main` into it, and give the README back to its owner.

START
Branch `claude/32-host-refusals`, head 4749f6fcf48ee1edd2a95300e91f030c85f7c28a. Merge commit 13bfa7222bff47685ac6b70796b120e3b887fa38: `main` with #402, the operation `publish` for a project without a host. If your branch on GitHub has another head, stop and say so. Merge that exact commit, no rebase, no force push, whatever happens later on `main`.

1. BEFORE THE MERGE, ONE COMMIT
The root `README.md` is the landing page of the product owner. Restore it as it is on `main`, the block "Paste this into your coding agent" included. Put `DOC-readme-human` back to `open`: it waits for the decision of the product owner, as `DOC-readme-banner` does. Correct the counts, the tables, section 10 and the changelog. If a check or a test of yours depends on the new text, say so.

2. THE MERGE
Conflicts: `CHANGELOG.md`, `docs/architecture/ag-13.1-surface-inventory.md`, and digests in `agentdoc/agentdoc.config.yaml` and `packages/*/agentdoc.yaml`.
- Before you resolve a file, read what each side did to it since 7f1af36092f1bccebb8205fe05617c29880c7844 (`git diff 7f1af360 <side> -- <file>`). The result holds both.
- The inventory: `main` states that the replacement of `pms-build` is available; its entries stay open until another pull request removes the command. Yours closes other entries. The Markdown, the JSON, the counts and section 10 agree.
- Files that merged without a conflict can still be wrong together. Check at least these two:
  a. Since your change, `compile()` throws the diagnostics of `agentResult()` and a refused syntax is `PMS_COVERAGE_GAP`. `publish` (`packages/compiler/src/agent/handlers/publish.js`, `api/project.js`) maps an invalid revision to `revision-invalid` with a reference to `check`, and an output refusal to `publication-failed`. Both still hold for an unresolved import, a dynamic import and a syntax error, on a new process and on an open session. One test for each that `agent-publish-test.js` does not have.
  b. `publish` against `pms-build`: the byte comparison still passes.
- Helpers of the coordinator, on the commit that holds this brief: `helpers/resolve-pins.py`, `helpers/repin-merged.py`, `helpers/repin-changed.py`. Copy them outside the working tree. Order: `git merge --no-commit --no-ff <commit>`; `resolve-pins.py agentdoc/agentdoc.config.yaml packages/*/agentdoc.yaml` (it prints what differs by more than a digest: resolve that by reading both sides); the other files; build; `node tools/agent/build-operation-reference.mjs` and `node tools/agent/build-agent-resources.mjs`, then both with `--check`; the types of the registry test with `PMS_UPDATE_AGENT_TYPES=1` if they changed; `git add -A`; `repin-merged.py HEAD MERGE_HEAD` (again after a later edit); `agentdoc validate`. For a cited section that changed, read it again before you replace its digest. Commit, then `agentdoc validate`, `agentdoc compile`, `agentdoc check --strict --require-clean`.
- Put nothing in this merge that is not needed to join the two changes. If they contradict each other on a behaviour, stop there and report it.

3. CHECKS
Run independent suites at the same time when the machine has the room. eslint, prettier and flow on the touched files; all the compiler suites (`tools/pms/run-compiler-tests.js`, both lanes); the Vite, Rsbuild and Next tests, `webpack-owner.test.js` included; `tools/pms/__tests__`; `tools/agent`. Then `git show --remerge-diff HEAD`: read it whole, and explain each hunk that is not a digest. The CI runs the rest. The failures that you saw on the base in your container are not yours: name them again if they remain, and nothing else.

RULES
The rules of your first brief still hold: no new scope, no dropped or loosened test, public repository, commit trailer. If auto mode denies an action, do not do it another way: say it in the first line of your report. Write a result only after the command that gave it.

HANDOVER
Push the branch once, as a fast-forward, and check that `git ls-remote` gives your head. Do not touch the state or the text of the pull request, and comment nowhere: the coordinator writes the text. Push nothing after your report. Last message, in English, under 1500 characters: `CLOUD RESULT merge-406`, denials or `no denial`, head commit, each file resolved by hand with one phrase on the choice, the answers to a and b, checks with counts, what was not run. Then five short answers, each with a command, a path or `file:line`, `not done` or `not applicable`: (1) the change itself ran, with the changed tests and those of the touched modules, including those that the CI does not run; (2) each added test fails with the fault that it is for; (3) the search that lists what is left of what you removed; (4) the documents that the change touches, and the sentences that it made false elsewhere; (5) what was not run.
