Repository lbframe/pandam-style, one small task on your pull request #448: the CI refuses the build of a second fixture, and it is right.

START
Branch `claude/fix-446`, head 8645222da750b8019df42462ee2478f6958518a7. This message comes from the coordinator who wrote your first brief: it allows more pushes to your own branch. If the branch on GitHub has another head, stop and say so. Do not merge `main`, no rebase, no force push. An independent review of this head is running; it sees your new commit afterwards.

THE FAULT
Job `agentic-corpus`, `fixture-builds.test.mjs`, fixture `next-turbopack-docs`: `next build --turbopack` ends with "It looks like you're trying to use TypeScript but do not have the required package(s) installed. Please install @types/node". With `CI=true`, Next does not install the missing package by itself. You had seen the download and left it. An agent in a container without network cannot build this project either.

DECISION
The fixture is corrected in the same corpus version 1.4.6, which is not merged yet: `@types/node` in its `devDependencies`, exact version, of the major version of Node that the evaluation images use.

WANTED
1. Reproduce with `CI=true`, then correct the manifest of the fixture. Nothing else in the fixture changes, unless its own files require it (a lock, a `next-env.d.ts`): say so then.
2. `fixture-builds.test.mjs` sets `CI=true` for the builds, on every machine, so that no host adds a package by itself. Remove what this makes useless (the comment and the removal of `npm_config_user_agent`), if it is. A build that changes the manifest of the fixture fails the test.
3. Run all eight fixtures that way.
4. Follow the corpus rules again, still for 1.4.6: lock, digests, `heldout/ACCESS-POLICY.md` (it says which fixtures and what reaches held-out tasks), `POLICY.v2.md` section 11 (two fixtures, their tasks, why, for each), section 2, `policy.v2.json`, and `policy-v2.test.mjs` with the second accepted entry, stated as exactly as the first.
5. Check that the 2 development tasks of this fixture keep their oracle verdicts on their good and bad answers, and that no oracle or allowed-changes rule reads the added line as a change of the agent. In `q-1` no agent of the 18 attempts on this fixture met the message: that is a fact of the coordinator, you may write it.

LIMITS
As before: no task, prompt, oracle, expected answer or held-out content; no gate or threshold; the temporary directory question is not yours; no model.

CHECKS on the final commit, with `CI=true` in the environment
`yarn bench:agentic:validate`, `yarn bench:agentic:test`, `yarn bench:agentic:runner:test`, eslint and prettier on the touched files. Independent suites at the same time when the machine has the room.

RULES
The rules of your first brief still hold. If auto mode denies an action, do not do it another way: say it in the first line of your report. Write a result only after the command that gave it.

HANDOVER
Push the branch once, as a fast-forward, and check that `git ls-remote` gives your head. Bring the description of the pull request up to date; do not change its state, and comment nowhere. Push nothing after your report. Last message, in English, under 1500 characters: `CLOUD RESULT fix-448b`, denials or `no denial`, head commit, the version added and why, the build of the eight fixtures with `CI=true`, checks with counts, what was not run.
