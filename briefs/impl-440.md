Repository lbframe/pandam-style, issue #440: the agent documents call the command through `npx --no-install`. Read the issue first; the facts are there. Base: `main` at 81826e74fe4ccd35a6ae0efb0f26c3dd5ab6c7f5. Branch: `claude/fix-440`.

GOAL
Everything an agent reads gives one form of the command that runs only the installed package and never asks a registry.

DO
1. Choose the form. `node_modules/.bin/pandamstyle-agent` from the project root is the expected answer. Try it for real with packed archives in a project installed by npm, by pnpm and by yarn with the node_modules linker, and also in a workspace package whose dependencies are hoisted. If a case fails, the documents say in one sentence what to use there. Plug'n'Play has no such folder: say what works.
2. Replace `npx` in `docs/agent-*.md`, `docs/reference/`, the package README, `.agents/skills/pandamstyle/` and the hints that the command itself prints. Copies under `packages/agent/docs` come from their source by the repository's own tool: find it and use it. Leave `docs/architecture/` as it is: it is history.
3. `docs/agent-use.md` says that a running development server answers. An agent often has none. Next to those examples, show in at most three lines how the same operations answer without a server (`--owner standalone`, see `docs/reference/agent-cli.md`), after running them for real in a project without a server. Do not promise an operation that does not answer.
4. `tools/agent/check-documentation.mjs` already checks these commands: make it refuse `npx` in the documents given to agents, with a test for both answers.
5. Do not touch `benchmarks/`: the rule of the runner is frozen, and #439 works there at the same time in another branch.

Keep the examples as short as they are. No other rewriting of the documents.

CHECKS on the final commit
`tools/agent` tests, the documentation check, the tests of `packages/agent` (package content included), `run-tooling-tests.js`, lint, prettier, and the three `agentdoc` commands.

RULES
- Read `AGENTS.md` and `docs/agent-delivery-protocol.md` first. Run `agentdoc query` and `agentdoc impact` on the paths you change. Never edit `.agentdoc/graph.json` or generated output by hand.
- One branch, one draft pull request. Push only to your branch, never forced. The pull request stays a draft; the coordinator marks it ready. Comment nowhere. Events of the pull request ask nothing of you.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`, the description with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. No name, email, token or private path anywhere.
- If auto mode denies an action, do not do it another way: say it in the first line of the report.
- Use no connector and no MCP tool, start no later run. Start no model: no `claude -p`, no `codex exec`.
- Run slow suites that do not depend on each other at the same time when the machine has the room.

REPORT
Your LAST message, in English, under 1500 characters: `CLOUD RESULT impl-440`, denials or `no denial`, pull request and head commit, the form chosen and what each package manager gave, which operations answer without a server, number of places changed, suites with counts and exit codes, what was not run.
