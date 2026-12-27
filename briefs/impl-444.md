Repository lbframe/pandam-style, issue #444: agents hardly use the agent command, because it needs a server or a module they must write. Read the issue first; the facts and the expected result are there. Base: `main` at 13f3259406a22437bec56679938a657cc07da999. Branch: `claude/fix-444`.

GOAL
In a project with a qualified host and no server, an agent that types `node_modules/.bin/pandamstyle-agent context --owner standalone --input '…'` gets the contracts of the project's design system, with no other option and no file to write.

DO
1. First, establish the facts in a prepared copy of each of the five evaluation fixtures with PandamStyle (`benchmarks/agentic/fixtures`, prepared as `benchmarks/agentic/runner/__tests__/candidate-projects.test.mjs` does): what each of `check`, `context`, `query`, `describe` answers today, and why `context` returns only capability notes for the documented objective (point 3 of the issue).
2. `--owner standalone` without `--session-input` finds the definition, the roots and the output directory from the host configuration (Vite, Next, Rsbuild). Choose the mechanism yourself and give the reason in two sentences in the pull request. Prefer what the hosts and the plugins already have (their options, their resolution of paths) to a second parser of their configuration. It must give the same definition, roots and output directory as the host gives. Several candidates, none, or a value that cannot be read: refuse, and say exactly what to pass.
3. An explicit `--session-input` keeps its meaning. A definition file given as the session module is refused with a message that says so.
4. The owner stays an explicit choice: a failed attachment starts nothing (AC3 of `docs/architecture/ag-02.5-sdk-cli.md`). The answer `owner-absent` names the exact command to run.
5. Repair the cause found for `context`, if it is a defect. If it is a design choice, change nothing, write the cause in the pull request, and say what it would take.
6. `docs/agent-use.md` starts with one command that answers without a server, and `docs/reference/agent-cli.md` follows. Generated copies come from their generator. The architecture note says what changed.
7. Tests: the behaviour in each host, each refusal, and the real packed command in a copy of each of the five fixtures. Say for each new test that it fails without the change.

LIMITS
- The paths `packages/compiler/src/agent/standalone.js`, `packages/agent/src/run.js` and `packages/agent/src/invocation.js` are guarded: an independent review follows. No new grant, no write to the project, no weaker refusal: running owner, path outside the project, output held by another process. Loading the host configuration executes code of the project, as a standalone owner already does: do not execute more than the host does to read its configuration, start no server, start no build.
- Do not change a fixture, a task, a prompt, an oracle, a gate, a threshold, `corpus.json`, `corpus.lock.json` or a published record.
- No scope beyond the issue. A small diff that is easy to review is worth more than a general mechanism. If the goal needs a new public option or a change of an accepted decision, stop and report.

CHECKS on the final commit
The compiler suites that cover `packages/agent` and the standalone owner, the host suites you touch, `node --test tools/agent/*.test.mjs`, `candidate-projects.test.mjs`, `yarn types`, `yarn flow check`, lint, prettier, and both generators with `--check`. `agentdoc` is not installed there: say it was not run, and update the affected section digests by the same means as #442 if the texts change.

RULES
- Read `AGENTS.md` and `docs/agent-delivery-protocol.md` first. Never edit `.agentdoc/graph.json` or generated output by hand.
- One branch, one draft pull request. Push only to your branch, never forced. The pull request stays a draft; the coordinator marks it ready. Comment nowhere. Events of the pull request ask nothing of you.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`, the description with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. No name, email, token or private path anywhere.
- If auto mode denies an action, do not do it another way: say it in the first line of the report.
- Use no connector and no MCP tool, start no later run. Start no model: no `claude -p`, no `codex exec`.
- Run slow suites that do not depend on each other at the same time when the machine has the room. Keep scratch files in a directory of your own, not at the root of the machine.

REPORT
Your LAST message, in English, under 1500 characters: `CLOUD RESULT impl-444`, denials or `no denial`, pull request and head commit, how the command finds the project, the cause for `context`, what the four commands answer now in each fixture, suites with counts and exit codes, what was not run.
