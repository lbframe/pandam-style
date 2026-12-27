Repository lbframe/pandam-style, issue #446: the evaluation fixture `next-webpack-console` does not build with its own host. Read the issue first. Base: `main` at 13f3259406a22437bec56679938a657cc07da999. Branch: `claude/fix-446`.

GOAL
Each project fixture of the evaluation corpus builds with its own host after preparation, before any agent touches it, and a check says so when it stops being true.

FACTS
The sources of `benchmarks/agentic/fixtures/next-webpack-console/project` import `.pandamstyle/design.pandamstyle.js`. `@pandamstyle/next` writes `design.js` unless `designSystemFile` says otherwise, and `next.config.mjs` does not say it. The oracles and `fixture.json` use the default of the compiler, `design.pandamstyle.js`.

DO
1. Reproduce it: prepare a copy of each fixture of `benchmarks/agentic/fixtures` as `benchmarks/agentic/runner/__tests__/candidate-projects.test.mjs` does, and run the build of its host without any change. Report the result for all of them, `next-turbopack-docs` included.
2. Correct the fixture with the smallest change. Expected: the configuration names the file that the sources import. Do not change the sources, a task, a prompt, an oracle or an expected answer. If another fixture fails, correct it only when the cause is as plain as this one; else report it.
3. Follow the rules of the corpus for such a change: `benchmarks/agentic/README.md` ("Any change that can alter a verdict needs a `corpusVersion` bump"), the lock from its own tool, and the version in `heldout/MANIFEST.json` with the line in `heldout/ACCESS-POLICY.md`, as the earlier versions did. The held-out archive, its digest and every task digest stay byte for byte: never decrypt it, never ask for its passphrase.
4. Follow what depends on the corpus version: the policies `baseline/POLICY.md` and `POLICY.v2.md`, their data and tests, `qualification/GUIDE.md`. Published records and frozen files of earlier runs do not change. If a frozen policy names version 1.4.5 in a way that makes a new run impossible, stop at that point, change nothing there, and say what it takes.
5. Add the check: each fixture with a host builds, or the host validates it, in the suite that already prepares the fixtures. Keep it under two minutes in the CI, on the fixtures in parallel if they do not share a directory. It must fail on the fixture of `main`.
6. Say what tasks use this fixture, and whether the reference solutions and the oracles give the same verdicts as before (`yarn bench:agentic:validate` and the corpus suites).

LIMITS
No scope beyond the issue. Pull request #445 also changes `candidate-projects.test.mjs`: put your check in its own test, and in its own file if that is as simple. The coordinator merges `main` later.

CHECKS on the final commit
`yarn bench:agentic:validate`, the corpus, isolation, baseline and policy suites, `yarn bench:agentic:runner:test`, `candidate-projects.test.mjs`, your new check, eslint and prettier on the touched files. `agentdoc` may be missing: say it was not run, and update the affected digests by the same means as #442 if the texts change.

RULES
- Read `AGENTS.md` and `docs/agent-delivery-protocol.md` first. Never edit generated output by hand.
- One branch, one draft pull request. Push only to your branch, never forced. The pull request stays a draft; the coordinator marks it ready. Comment nowhere. Events of the pull request ask nothing of you.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`, the description with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. No name, email, token or private path anywhere.
- If auto mode denies an action, do not do it another way: say it in the first line of the report.
- Use no connector and no MCP tool, start no later run. Start no model: no `claude -p`, no `codex exec`.
- Run slow suites that do not depend on each other at the same time when the machine has the room. Keep scratch files in a directory of your own, not at the root of the machine.

REPORT
Your LAST message, in English, under 1500 characters: `CLOUD RESULT impl-446`, denials or `no denial`, pull request and head commit, the build result of each fixture before and after, the new corpus version and what depends on it, whether a verdict changed, checks with counts and exit codes, what was not run.
