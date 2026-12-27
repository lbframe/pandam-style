Repository lbframe/pandam-style, issue #452: the guides for agents cost more context than the project an agent changes. Read the issue first. Base: `main` at 2f40bc0a7025da1b1bf8a74eaf3f8eb76dec7e88. Branch: `claude/short-guides`.

GOAL
An agent that builds or changes a component reads one page, `docs/agent-use.md`, and succeeds. The three pages agents read together, `docs/agent-use.md`, `docs/reference/authoring.md` and `docs/reference/design-system.md`, go from 28.4 kB to 16 kB or less, and `agent-use.md` does not grow (9468 bytes now).

DO
1. Before you cut, list every rule, limit, refusal and example of the three pages (a scratch file, not committed). For each: kept, moved to the page that owns it, or removed because it is a repetition or because the diagnostic of the compiler gives it. For the last case, provoke the diagnostic and check that its text is enough to repair. Put the short table of what was moved or removed in the pull request.
2. Rewrite `agent-use.md` so that it is enough for the common task: choose a primitive, compose it with `props()`, use recipes, slots, patterns and themes, a state or a responsive value, then `check` and the build of the project. Say on top, in one or two lines, that no other page is needed for this, and which question leads to which other page.
3. Shorten the two reference pages: one place for each fact, compact tables, one compilable example for each concept, no text that repeats `agent-use.md`.
4. `context`, `query`, `describe`: say when to use them. Measure on the fixtures of `benchmarks/agentic/fixtures` and on a larger example of the repository the size of `context` for a normal task against the size of the definition, and write the rule that follows from the numbers. Report the numbers. Do not change the operation.
5. Add the check of the sizes to the existing test of the documentation (`tools/agent/documentation.test.mjs`, or where it fits best): a bound for each of the three pages, with a failure message that says what to do.
6. The packed copy `packages/agent/docs`, its reference files and the skill come from a tool: find it, run it, never edit the copy by hand. Follow every link, anchor and test that names a heading you change (`git grep`), `docs/PRODUCT.md`, the skill and the AgentDoc files included.

LIMITS
- A shorter text must stay true and complete: no rule is weakened, no promise added. `docs/PRODUCT.md` and `docs/CONSTRAINTS.md` keep their meaning.
- Write for any project that uses PandamStyle. Do not write for the evaluation: no hint about its tasks, no wording taken from its prompts or its oracles, and do not read `benchmarks/agentic/heldout` or the expected answers under `benchmarks/agentic/tasks`.
- Change nothing under `benchmarks/`. If a test there pins one of these pages, stop at that point and say so.
- No change to the compiler, the CLI or an operation. If a diagnostic is not enough, keep the rule in the page and report it.
- Other agent guides (install, migration, repair, …) only follow the links. No scope beyond the issue.

CHECKS on the final commit
The documentation and workflow suites of `tools/agent`, the packed resources and `agent-package-test.js`, the removal-gate and surface-inventory suites, the package qualification suites that read these pages, every example of the three pages compiled by the existing test, prettier on the touched files, the spelling check of the CI if it is installed. `agentdoc` may be missing: say it was not run, and update the affected digests by the same means as #442 if the texts change.

RULES
- Read `AGENTS.md` and `docs/agent-delivery-protocol.md` first. Never edit generated output by hand.
- One branch, one draft pull request ("Part of #452."). Push only to your branch, never forced. The pull request stays a draft; the coordinator marks it ready. Comment nowhere. Events of the pull request ask nothing of you.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`, the description with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. No name, email, token or private path anywhere.
- If auto mode denies an action, do not do it another way: say it in the first line of the report.
- Use no connector and no MCP tool, start no later run. Start no model: no `claude -p`, no `codex exec`.
- Run slow suites that do not depend on each other at the same time when the machine has the room. Keep scratch files in a directory of your own, not at the root of the machine.

REPORT
Your LAST message, in English, under 1500 characters: `CLOUD RESULT impl-452`, denials or `no denial`, pull request and head commit, bytes of the three pages before and after, what was removed because a diagnostic gives it, the sizes of `context` against the definitions and the rule you wrote, checks with counts and exit codes, what was not run.
