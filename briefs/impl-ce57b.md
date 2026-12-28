Repository lbframe/pandam-style, pull request #477 (issue #57): correct the one blocking finding of the independent review. You wrote this change in this same conversation; your clone may still be there.

# Where things are
- Branch `claude/ce-06.1-text`, head ffc73fd8ed3c56a449e5ee10741bd12cfe2cd5ff. The coordinator added small commits after yours (test lists, AgentDoc). Take them first: `git fetch origin claude/ce-06.1-text && git merge --ff-only FETCH_HEAD`.

# The finding (2 x 3 = 6)
`packages/compiler/src/design-system/policy/text-domains.js`, row `textOverflow`: `ellipsis` is a bundle (`overflow: hidden`, `white-space: nowrap`), `clip` is an ordinary declaration. So a conditional `clip` does not undo `ellipsis`: `{ default: 'ellipsis', wide: 'clip' }`, and the same with `_wide` and with hover, keeps `nowrap` and `hidden`. The text shows 1 line of 5, cut, with no mark and no diagnostic. `props(ellipsis, clip)` does reset, because the whole class is replaced: the two readings of the same value disagree.

# What is asked
1. First tests that fail: in Chromium, the layout of `ellipsis` undone by `clip` under a media condition, `_wide`, hover, a container condition, a recipe variant and a theme if it can carry it, written as a value map and as a nested block; and the reverse, `clip` by default and `ellipsis` under the condition. In each state the result equals plain CSS where the state without ellipsis has no ellipsis bundle.
2. Correct the class, not the case: any value of a bundle row must undo what another value of the same row sets. `lineClamp: 'none'` already works this way. The simple form is an entry for `clip` that gives back `overflow: visible` and `white-space: normal`. The bundle already sits under every declaration of those properties, so a page's own `overflow` or `whiteSpace` still wins: prove it, also when only one of the two is under the condition. If you find a better form, use it and say why. Add a check over the rows, so that a later bundle with a value that undoes nothing fails a test.
3. Say in `docs/reference/property-values.md` what `clip` declares. The page has a byte bound: shorten your own text, do not raise it. Refresh the packed copy (`node tools/agent/build-agent-resources.mjs`) and the AgentDoc digests of the files you changed (sha256 of the content, in `agentdoc/agentdoc.config.yaml` and the package `agentdoc.yaml` files).
4. Nothing else changes. The four other findings are filed as an issue; they are not for this pull request. A project that does not approve `textOverflow` keeps byte for byte its output.
5. When it is done, `git fetch origin main`. If `main` is no longer 23f7343beeb741dc80ebf8906720effc1240e78b, merge it into your branch (a merge commit, no rebase) and run the suites of the files in conflict again.

# Rules
- The rules of your first brief still hold: Node 22.22.0, `AGENTS.md`, no edit of generated output, no new dependency, no change of a performance or size budget.
- Run: the `text-*` suites, the suites of the changed files, `property-domains-test`, `composite` suites, `tools/agent/documentation.test.mjs`, `tools/pms/__tests__`, flow, eslint, prettier. Independent suites at the same time when the machine has the room. Not the full verify-pms.sh.
- Push only to `claude/ce-06.1-text`, never with force. Small commits that say why. No comment on GitHub, no new pull request.
- An action that is denied is not done another way: say it in the first line of the report.
- About 30 minutes. If you cannot close it, push what is proved and say what is left.

# Report
Your LAST message only, in English, under 1500 characters: head SHA, the correction, the tests that failed before and pass now, whether `main` was merged, counts of the suites and browser comparisons, bytes added on the two workloads, what was not run.
