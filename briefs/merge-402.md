Repository lbframe/pandam-style, one bounded task on your pull request #402: merge `main` into it.

START
Branch `claude/32-publish-operation`, head bf45a266798ea0052a943dc324d483bf558d765a. Merge commit 7f1af36092f1bccebb8205fe05617c29880c7844: `main` with #397 (coded errors of the SDK and the hosts) and #398 (removal of the human surfaces, first part). If your branch on GitHub has another head, stop and say so. Merge that exact commit, no rebase, no force push, whatever happens later on `main`.

1. THE MERGE
Conflicts: `CHANGELOG.md`, `docs/architecture/ag-13.1-surface-inventory.v1.json`, the imports of `packages/compiler/src/api/project.js`, and digests in `agentdoc/agentdoc.config.yaml` and `packages/*/agentdoc.yaml`.
- Before you resolve a file, read what each side did to it since f2e5f39c3a3f592e90a892b97e6a30565a18c735 (`git diff f2e5f39c <side> -- <file>`). The result holds both.
- `project.js`: keep `checkSessionPolicies` and `readPublishedGenerationMembers`.
- The inventory: `main` gives each `replace` and `remove` entry a field `removal` with a status and an evidence, and counts them. `publish` now exists, so the evidence of `CLI-pms-build` and of the entry on the receipt that says "its entry is `planned`" is false. State the fact as it is: the replacement is available (name the operation and its test), and the entry stays `open` because `pms-build`, `lib/cli.mjs` and their tests are still there; a later change of #32 removes them. If the entry on the receipt meets its removal condition, close it with its test; if not, say in one phrase what is missing. The Markdown, the JSON, the counts and section 10 agree.
- Files that merged without a conflict can still be wrong together. Check at least these three:
  a. `packages/compiler/src/agent/handlers/publish.js` keeps an error that `classifyError` knows, and turns only the others into `publication-failed`. #397 gives the output errors of the SDK a code (`PMS_INVALID_OUTPUT`, `PMS_INVALID_CONFIG`). State which reason and stage each failure of a write or of an output directory has now in the answer of `publish`, and hold it with a test. No answer contains an absolute path or the text of a file system error.
  b. A failed `initialize()` keeps its diagnostics on later calls since #397: `publish` on such a session gives the same refusal as `check`.
  c. `publish` against `pms-build`: the byte comparison still passes after the change of the engine options and of the errors.
- Search your files and your documentation for each removed export, event, option and `formatDiagnostic` of #398.
- Helpers of the coordinator, on the commit that holds this brief: `helpers/resolve-pins.py`, `helpers/repin-merged.py`, `helpers/repin-changed.py`. Copy them outside the working tree. Order: `git merge --no-commit --no-ff <commit>`; `resolve-pins.py agentdoc/agentdoc.config.yaml packages/*/agentdoc.yaml` (it prints what differs by more than a digest: resolve that by reading both sides); the other files; build; `node tools/agent/build-operation-reference.mjs` and `node tools/agent/build-agent-resources.mjs`, then both with `--check`; the types of the registry test with `PMS_UPDATE_AGENT_TYPES=1` if they changed; `git add -A`; `repin-merged.py HEAD MERGE_HEAD` (again after a later edit); `agentdoc validate`. For a cited section that changed, read it again before you replace its digest. Commit, then `agentdoc validate`, `agentdoc compile`, `agentdoc check --strict --require-clean`.
- Put nothing in this merge that is not needed to join the two changes. If they contradict each other on a behaviour, stop there and report it.

2. CHECKS
Run independent suites at the same time when the machine has the room. eslint, prettier and flow on the touched files; all the compiler suites (`tools/pms/run-compiler-tests.js`, both lanes); the Vite, Rsbuild and Next semantic-dev tests; `tools/pms/__tests__`; `tools/agent`. Then `git show --remerge-diff HEAD`: read it whole, and explain each hunk that is not a digest. The CI runs the rest. The four failures that you saw on the base in your container are not yours: name them again if they remain, and nothing else.

RULES
The rules of your first brief still hold: no new scope, no dropped or loosened test, public repository, commit trailer. If auto mode denies an action, do not do it another way: say it in the first line of your report. Write a result only after the command that gave it.

HANDOVER
Push the branch once, as a fast-forward, and check that `git ls-remote` gives your head. Do not touch the state or the text of the pull request, and comment nowhere. Push nothing after your report. Last message, in English, under 1300 characters: `CLOUD RESULT merge-402`, denials or `no denial`, head commit, each file resolved by hand with one phrase on the choice, the answer to a, b and c, checks with counts, what was not run.
