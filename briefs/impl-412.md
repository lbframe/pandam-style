Repository lbframe/pandam-style, one small bounded task: a test that you wrote in #406 races with the file watcher (issue #412).

START
Create the branch `claude/next-host-failure-race` from `main` at 4f11b78c82e530b95ec549da8b1e9007024a777b (`main` with #406).

FACTS
- In the CI, `a publication that fails is a state until the next one` (`packages/next/test/semantic-dev/host-failure.test.mjs:138`) read `valid` where it expects `invalid`, on Node 24; the same run passed on Node 22. The change under test did not touch `packages/next`.
- Reading of the coordinator, not reproduced: `settle()` is a loader request; `transform` calls `watcher.flush()`, which only takes the events already delivered. When the event of `h.save('const = ;')` is late, the request works on the earlier revision, whose publication still fails. `assert.rejects` accepts that rejection because it names no reason, and the single `read()` gives the earlier state.

GOAL
1. Reproduce the cause on purpose, by holding back the event of the watcher, and check the reading above. If the adapter is wrong instead (a state that never settles, or a wrong `hostFailure`), stop and report it: do not repair the adapter here.
2. Make the test wait for the fact that it needs, for example the validity of the revision of the saved page, and name the reason of each expected rejection. No fixed wait, no longer timeout, no weaker assertion: "the failure of the publication stays while the page is invalid" must still be proved.
3. Look for the same pattern (a save, a request or an event, then one read; a rejection without a reason) in the other tests that #406 added: `host-failure.test.mjs` of Next and of Rsbuild, `mixed-revisions.test.mjs`, the new cases of `webpack-owner.test.js`. Correct those that can race, and say why the others cannot.
4. 20 passes in a row of each changed file under load (busy processes on all CPUs), on Node 22.22.0 and on Node 24. The fault that each changed assertion is for is still rejected: put it back once.

Only tests change, plus the digests of the AgentDoc catalogue if they cite a changed file.

RULES
- Machine: about 4 CPUs, 15 GiB RAM, no Docker daemon. Use Node 22.22.0 exactly (some tests skip themselves on another version), `corepack enable`, yarn 1.22.22, `yarn install --frozen-lockfile`. If a host is blocked or a tool is missing, note the exact error and go on.
- Work alone, without subagents. Nobody will answer questions: when unsure, take the most conservative choice and report it.
- If you change an operation schema or the registry, regenerate: build the compiler, `PMS_UPDATE_AGENT_TYPES=1 yarn jest -i packages/compiler/__tests__/pandamstyle/agent-registry-test.js -t regenerated`, `node tools/agent/build-operation-reference.mjs`, then its `--check` and `node --test tools/agent/operation-reference.test.mjs`. Keep `strictInputs` and the expected answers of `tools/pms/qualify-next-turbopack-agent.mjs` in step.
- The published bundle must stay one-byte text: write a non-ASCII character of a source string as an escape.
- If auto mode denies an action, do not do it another way: not with a script, another tool or smaller steps. Go on with what does not depend on it, and put the denial and what it blocked in the FIRST line of your report.
- Write a result, a count or a measurement in a document, a commit or a pull request only after the command that gave it. Never write an expected result in advance.
- No new scope. Anything outside the goal is a proposed follow-up in your report.
- Never drop a test or a check, raise a timeout or loosen an assertion to get a pass.
- A new compiler test file goes in the inventory of `tools/pms/__tests__/jest-config-test.js`, and in `IN_BAND_SUITES` of `tools/pms/run-compiler-tests.js` if it measures time or sends signals.
- AgentDoc: `npm install -g github:lbframe/agent-doc-system#9f9847848a5177e6a68b1f4d224eef2dcd41d32a`, then `agentdoc query <path>` and `agentdoc impact <paths>` before editing, and `agentdoc validate`, `agentdoc compile`, `agentdoc check --strict --require-clean` at the end. Refresh only evidence hashes of files you changed, after reading what they attest. A catalogue `reason` holds at most 600 characters and an entry at most 12 pins. Never edit .agentdoc/graph.json or generated design-system output by hand.
- Run the suites that cover the touched files, plus eslint, prettier and flow on them. Run independent suites in parallel, except tests that measure timing or signals. Do not run the full verify-pms.sh. Three tests of `agent-audit-test.js` fail when run as root, and `agent-package-test.js` may fail in this kind of container: compare with the untouched base before you conclude.
- Attempt cap: if a targeted check still fails after two fix attempts on the same cause, stop there. Hand over the state you have, name the failing check and paste the decisive log lines.
- Never decrypt or look for held-out benchmark data. Never run a paid model campaign.
- Every claim must come from a command you ran. Label anything else as unverified.
- The repository is public: no names, emails, tokens or private paths in commits. End commit messages with: Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
- Keep command output short: long output costs quota on every later turn.


HANDOVER
Readable commits, `git status --short` empty. Push the branch once and open one draft pull request on `main` that says `Refs #412`, with the cause, the reproduction, what each changed test waits for, and five short answers, each with evidence, `not done` or `not applicable`: (1) the changed tests ran; (2) each rejects its fault; (3) the search for the same pattern and what is left; (4) documents and state files touched; (5) what was not run. Do not write that it closes the issue, do not mark it ready, comment nowhere else. GitHub may subscribe this session to the pull request: later events ask nothing of you, and you push nothing after your report. The coordinator reads only your LAST message. In English, under 1500 characters: `CLOUD RESULT impl-412`, denials of auto mode or `no denial`, head commit, the cause confirmed or not, the tests changed, runs with counts, what was not run.
