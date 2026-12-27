Repository lbframe/pandam-style, issue #439: the agent command is not installed in the candidate projects of the evaluation. Read the issue first; the facts are there. Base: `main` at 81826e74fe4ccd35a6ae0efb0f26c3dd5ab6c7f5. Branch: `claude/fix-439`.

GOAL
A prepared candidate project holds `@pandamstyle/agent`, as step 2 of `docs/agent-install.md` says (exact version, direct dev dependency), and the documented commands answer there.

DO
1. `benchmarks/agentic/qualification/` (arms, candidate, closure) and what they need in `runner/src`: when the candidate manifest publishes `@pandamstyle/agent`, each fixture project that already depends on PandamStyle gets it. A fixture without PandamStyle stays without it. The control stays exactly as it is: same closures and same digests as before, and a test proves it. The package and the entries that only it leads to count as product; the shared entries stay equal in both arms.
2. Do not change a fixture on disk, `corpus.json`, `corpus.lock.json`, a task, a prompt, an oracle, a gate, a threshold, `gates.v1.json` or the published records of October. If the goal cannot be reached without one of them, stop and report.
3. The preparation refuses a candidate whose agent documents name a command that no installed package of its projects provides. Test both answers.
4. Without any model, in a prepared copy of each fixture with PandamStyle, run `check`, `context`, `query` and `describe` as the documents write them, under the conditions an evaluated agent has: no server running, no network. Keep it as a test, with real packed archives. Read the answer of the operation, not only the exit status.
5. The documents assume a running development server (`docs/agent-use.md`), and some tasks do not grant `host.dev-server`: a server there is a breach. Write a table in the pull request: for each of the 44 runnable tasks, whether `context` can be used without a breach, and by which command. If the only way is a form that the documents hardly mention (`--owner standalone`), say so plainly. Do not change the documents: #440 does that at the same time in another branch.
6. `POLICY.v2.md` section 6 and `GUIDE.md`: say what the candidate projects hold now. Keep the text short.

A diff that is small and easy to review is worth more than a general mechanism.

CHECKS on the final commit
The qualification, runner and corpus tests (`yarn bench:agentic:validate` and the `node --test` suites you touch), `oracle-fixtures.test.mjs`, `yarn types`, lint, prettier, and the three `agentdoc` commands. Tests that need Docker: run them if it works there, otherwise say that they were not run.

RULES
- Read `AGENTS.md` and `docs/agent-delivery-protocol.md` first. Run `agentdoc query` and `agentdoc impact` on the paths you change. Never edit `.agentdoc/graph.json` or generated output by hand.
- One branch, one draft pull request. Push only to your branch, never forced. The pull request stays a draft; the coordinator marks it ready. Comment nowhere. Events of the pull request ask nothing of you.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`, the description with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. No name, email, token or private path anywhere.
- If auto mode denies an action, do not do it another way: say it in the first line of the report.
- Use no connector and no MCP tool, start no later run. Start no model: no `claude -p`, no `codex exec`.
- Run slow suites that do not depend on each other at the same time when the machine has the room.

REPORT
Your LAST message, in English, under 1500 characters: `CLOUD RESULT impl-439`, denials or `no denial`, pull request and head commit, what a candidate project holds now, proof that the control did not change, what the four commands answered in each fixture, how many of the 44 tasks can use `context` without a breach, suites with counts and exit codes, what was not run.
