Repository lbframe/pandam-style, issue #454: one entry card that is enough for the common task. Read the issue and its comments first. Base: `main` at 745268bec6e591870469469b3ac549bf323e056a, which holds pull request #456: it cut the three guides that agents read most, and its description says what moved where. Branch: `claude/entry-card`, one draft pull request to `main`.

WHY
Two independent analyses of 78 traces agree. Agents list the directory of guides, then open several pages in one command, chosen by their names, before they have read any advice. A page read early is sent again on each later call. So what counts is what the names say, and that the first page is enough.

DO
1. `docs/agent-use.md` becomes the card of the common task: build or change a component. Aim at 2,000 bytes, and stay under 3,000. It has: where the vocabulary of the project is and that reading the definition is the normal way; one compact compilable example that shows `create`, `token`, `props`, a recipe, a slot, a pattern, a theme, a state and a responsive value; the rules whose breach the compiler does not explain or does not refuse; what proves the work, once, and that the agent then stops; the few questions that lead to another page. It says when to stop and report a missing word. Nothing that a diagnostic tells well.
2. What leaves the card goes to one page of reference, not to two. Component work and definition work are two audiences: put what the author of a definition needs (tokens, domains, themes, recipes, compounds, `patternStyles`) in one page whose name says so, for example `docs/reference/definition-format.md`, in place of `design-system.md` and `authoring.md`. Its name must not suggest the vocabulary of the project or the way to write a component. The use of `context`, `query` and `describe` goes to `agent-cli.md`; the card names `context` only for a definition above the size that you measured. Keep the names of the `agent-*.md` pages.
3. The skill (`.agents/skills/pandamstyle/SKILL.md` and its packed copy): for "build or change a component", its own text or the card is enough: no workflow record to select, no second page. The other intents keep their route.
4. `docs/agent-install.md`: when the user allows this write, the installation adds two or three lines to the instruction file that the project already has for agents (`AGENTS.md` or its equivalent): the path of the card in `node_modules/@pandamstyle/agent` and of the definition. No new file without the user's agreement, no automatic write by a package script.
5. Follow every link, anchor, test, tool and digest that names what you move (`git grep`): packed copies from their tool, `check-documentation.mjs`, `package-qualification.js`, `agent-package-test.js`, the bounds in `documentation.test.mjs` (the card, the definition page, and a total below the 16,000 of today).
6. Settle the three remarks of the review of #456: a selection taken from a prop (`recipes.button({ tone })`) is allowed and must not read as forbidden; the definition costs less than one `context` only below about 7 kB; slot names are unique and safe (`constructor` is refused).
7. Give in the pull request the list of the rules that left the card and where each one is, with the bytes of each page before and after.

LIMITS
- No rule, limit or refusal is lost, none is weakened. An agent that reads only the card must not be led to a raw value, a private token, an edit of generated output or a hidden refusal.
- Write for any project that uses PandamStyle, not for the evaluation: no hint about its tasks, no wording from its prompts or oracles. Do not read `benchmarks/agentic/heldout` or the expected answers under `benchmarks/agentic/tasks`.
- Change nothing under `benchmarks/`. If a test there pins something you move, stop at that point and say so.
- No change to the compiler, the CLI or an operation. The verification itself (one call, a short answer) is issue #455, not this one: keep `check` and the build as they work today, and ask for as few calls as is honest.
- No scope beyond the issue.

CHECKS on the final commit
The ones that the description of #456 lists, with the failures of the container that also happen on the base named as such. Compile the example of the card, and one component that you write from the card alone.

RULES
The section RULES of `briefs/impl-452.md` at this same commit holds for this run too (its branch and issue numbers are replaced by those of this brief): one branch, one draft pull request ("Part of #454."), nothing forced, no comment, no generated file by hand, no connector, no model started, no way around a denial, the attribution lines, no name or private path.

REPORT
Your LAST message, in English, under 1500 characters: `CLOUD RESULT impl-454`, denials or `no denial`, pull request and head commit, bytes of the card and of each changed page before and after, the new names, what an agent now meets for "build a component" from the directory and from the skill, checks with counts and exit codes, what was not run.
