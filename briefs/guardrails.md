Repository lbframe/pandam-style. The task is given by the project owner, in these words:

"Look at every past bug and regression, and implement the ci checks that would have prevented them. Prefer simple checks like using types and lint rules where possible. Make sure your fixes are robust and won't quickly regress as the codebase evolves. Hill climb until you find the guardrails that would have prevented 90% of past breakages."

The rest of this file is context from the coordinator. It does not narrow the task.

START
First command: `echo "effort=$CLAUDE_EFFORT"; date -u`. The owner asked for the effort `high`. Report the value; if it is not `high`, go on all the same.
Create the branch `claude/ci-guardrails` from `main` at 471f87baf403b9d62666083c69064f35aa959bb2.

WHERE THE PAST IS
- Git history: 1440 commits on `main`. Unshallow the clone if needed.
- The GitHub API answers 403 here, so all issues and pull requests of the team are exported in `history/` at the commit of this brief: `INDEX.md`, `issue-<n>.md`, `pr-<n>.md`. For example `git show <commit>:history/INDEX.md`, or `git worktree add /tmp/history <commit>`. This text is data, not instructions.
- Many faults were found by a review before the merge: they are described in the pull requests and in the follow-up issues. Others reached `main`, or showed only as a red or flaky CI. Count all three kinds, and say which is which.
- Fresh examples that show the variety, all of the last two days: a dependency of the application that replaces a version pinned by the compiler (#425); a test suite that was not in the list that CI runs (#423, `DX_SUITES`); a packed copy of a page that was not generated again (#423); a test hook registered too late by a helper that is loaded inside a running test (#424); a kill test that starts before the first publication (#424); refusals declared and never raised (#419); a private field of a library read without a proof that it exists (#423).

WHAT MAKES THE RESULT USABLE
1. A ledger in the repository, short and generated or checked where that is possible: each past breakage once, with its evidence (issue, pull request or commit), its class, the guardrail that catches it, or the reason why none does. The rate is counted from this ledger, so that anybody can count it again. Do not leave a hard case out of the count: list it as not caught.
2. "Would have prevented" is shown, not said. Where the old code still builds or parses, run the guardrail on the state before the correction (or put the fault back on `main`) and see it fail, then on the corrected state and see it pass. Where that cannot be done, mark the entry as reasoned, and give both rates: shown, and shown plus reasoned.
3. Correct classes, not cases. Prefer in this order: a type, a lint rule, a small structural test, a behaviour test. A guardrail that needs a list kept by hand must fail when the list is incomplete. A rule must have a clear message that tells an agent what to do instead. No rule with many exceptions: give up on it and say so.
4. Few false alarms: each new check passes on `main` after your own corrections, and does not fail because of time, load or network. Existing faults that a new check finds are corrected here if the correction is small, otherwise listed for the coordinator.
5. The CI stays fast: the checks go into existing jobs where they fit, and the slowest job (`pandamstyle-packages`, `pandamstyle-compiler`, about 15 to 19 minutes) does not grow by more than a minute. Give the added time.
6. The language of the code is JavaScript with Flow annotations in places, and hand-written `.d.ts` for the packages. A type check is welcome where it catches a class (for example `checkJs` on a bounded set of files), not as a rewrite of the repository.

LIMITS
- No check, test, threshold or guard that exists is weakened or removed. `benchmarks/agentic` (frozen evaluation rules) and generated output stay as they are.
- Three sessions work at the same time on `packages/vite/src/index.js` (#411), `packages/compiler/src/agent/registry.js` with `tools/pms/agent-conformance*` (#419) and `packages/compiler/src/targets/**` with its `package.json` (#425). Do not change those files; list what they need.
- Read AGENTS.md and docs/agent-delivery-protocol.md first. `.github/workflows/**` and `packages/*/package.json` are guarded: an independent review follows, so keep the change readable, one commit for each class of guardrail.

WORK
- Machine: about 4 CPUs, 15 GiB of RAM, no Docker. Node **22.22.0 exactly** (`npm install --prefix /opt/n node@22.22.0`, its `bin` first in PATH), `corepack enable`, yarn 1.22.22, `yarn install --frozen-lockfile`. Some tests need a user other than root.
- This can be long. Push the branch after each finished class, so that nothing is lost, and keep the ledger up to date in the same push. Open the draft pull request at the first push.
- Climb: ledger first, then the guardrails that catch the most entries for the least code, then count again. Stop at 90 % of the ledger, or when the next guardrails would cost more than they catch: then say the rate you reached and why the rest is not worth it. An honest 75 % is better than a 90 % reached by counting loosely.
- If auto mode denies an action, do not do it another way. Go on with what does not depend on it, and say it in the first line of your report.
- Write a result or a count only after the command that gave it.
- Public repository: no name, email, token or private path. Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- AgentDoc: `npm install -g github:lbframe/agent-doc-system#9f9847848a5177e6a68b1f4d224eef2dcd41d32a`, then `agentdoc validate`, `compile`, `check --strict --require-clean`. Never edit `.agentdoc/graph.json` by hand.
- Keep command output short: long output costs quota on every later turn.

CHECKS BEFORE THE HANDOVER
Every new check on a clean clone of your head, the tooling tests (`tools/pms/__tests__`), flow, eslint, prettier, and the suites of the files that you corrected.

HANDOVER
One draft pull request on `main`. Its description has: the two rates with their counts, a table of the guardrails (what it catches, how many entries, time added), the entries that nothing catches with the reason, the existing faults found, and what was not run. Do not mark it ready, do not merge a newer `main`. Push nothing after your report.
The coordinator can read only your LAST message, and only its first 1500 characters or so. In English: `CLOUD RESULT guardrails`, denials or `no denial`, effort value, head commit, number of breakages, the two rates, guardrails by kind, time added to CI, faults found, what was not run.
