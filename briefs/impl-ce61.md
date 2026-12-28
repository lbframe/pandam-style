You implement issue #61 (CE-05.3, "Complete finite interaction and form-control properties") of the public repository lbframe/pandam-style.

Base: commit 30c7f0e3573f4771aaa7cd3f9f8021e8c3d6ccf6, the head of `core-evolution/ce-03.2-resources`. It holds `main` (with #473, #483 and #477 merged) and pull request #472 (#50), which is being merged now. Create your branch `claude/ce-05.3-interaction` from that commit. As soon as `main` contains #472, take `main` by merge. One draft pull request to `main`; until #472 is merged it also shows its changes, which is expected. Your clone is the one of this session.

# The issue

### Objective

Cover common cursor, selection, touch and native-control behavior without opening arbitrary platform CSS.

### Implementation deliverables

1. Complete cursor, user select, pointer events, touch action, resize, appearance, accent/caret and applicable form-control properties. Include platform-scoped `WebkitAppRegion` drag/no-drag when qualifying Electron; do not treat it as portable browser CSS.
2. Include cursor pointer/default/not-allowed/text and approved remaining cursor/select/pointer/touch-action/resize/appearance/accent/caret domains.
3. Scope WebkitAppRegion drag/no-drag to the qualified Electron profile with exact Chromium/Electron evidence.
4. Test disabled/read-only/control states and clarify portable versus vendor-specific behavior.

### Acceptance criteria

- [ ] Original cursor and userSelect:text requests work in direct, conditional and recipe styles.
- [ ] Interaction values are finite and property-valid; unsupported platform extensions cannot masquerade as portable CSS.
- [ ] Native controls retain required focus, selection and touch behavior.
- [ ] Affected generated JS/types/manifests/diagnostics, target facts and incremental resource dependencies remain consistent with the canonical snapshot; relevant contracts/catalog evidence are updated.
- [ ] Required checks pass with exact source/package/engine identities; failures, unsupported outcomes and unrun checks are reported explicitly.

### Targeted verification

Run interaction/control fixtures in browser targets and actual announced Electron versions; retain unsupported/unavailable evidence separately.

These checks are required future execution evidence, not results already obtained by creating this issue. Select relevant existing commands after inspecting the repository; do not invent supported commands or run broad unrelated suites by default.

### How the coordinator reads it

- Begin with a table made by a script, not by hand: every property the issue names (cursor, user select, pointer events, touch action, resize, appearance, accent color, caret color, color scheme and field sizing if they apply, `WebkitAppRegion`), and for each: accepted today or not, today's values, the values CSS gives it, what is missing. Put its summary in the design note. Complete only what is missing.
- Take the way of #51 (`docs/research/ce-04.1-design-note.md`) and #57 (`docs/research/ce-06.1-design-note.md`): new vocabulary is a row that a definition opts into through `propertyDomains`, so a project that does not use it pays nothing.
- Value domains are per property. `touch-action` takes `auto`, `none`, `manipulation` or a combination that the grammar allows: refuse `pan-x pan-left`. A cursor image needs an asset: leave it to CE-09. Vendor forms (`-webkit-user-select`, `-webkit-appearance`) are emitted by the compiler where the targets need them, never written by a page.
- `appearance: none` on a native control can remove the visible state or the focus ring: say what the compiler does about it, and stay consistent with the focus treatments of #59.
- `WebkitAppRegion` is not web CSS. Accept it only for a project whose declared targets are the qualified Electron profile, refuse it elsewhere with the existing target diagnostic. If no such profile exists in the repository, do not invent evidence: record the exact gap, leave the property refused, and say what is needed to qualify it.
- Prove in Chromium on real controls (button, text field, text area, checkbox, select, range), in normal, disabled and read-only states, compared with plain CSS: `user-select: text` inside a `none` parent by a real selection, pointer events by a real click, `resize` by a real drag if the browser driver can do it.
- Borders, outlines and focus treatments belong to #59, scrolling and overscroll to #56, backgrounds, opacity and shadows to #60.

- Four other agents work now: #55 (conditional tokens: registry, themes, token lowering), #56 (scrolling, tables, columns), #59 (borders, outlines) and #52 (grid). All add rows to the property tables: keep your additions in one place of their own so that merges stay simple, and do not reorder or reformat existing rows.
- The page `docs/reference/definition-format.md` is 30 bytes under its fixed bound of 9,000: put new text in `property-values.md`. After any change of a page, run `agentdoc validate`, `agentdoc compile` and `agentdoc check --strict --require-clean` if the tool is there; if not, say it.

# How to work

## Read first
`AGENTS.md` and `docs/agent-delivery-protocol.md`; your issue and the section "Scope decision of 2026-12-28" of #39; the design notes `docs/research/ce-02.1` to `ce-07.1`; the lot of your issue in `docs/architecture/core-evolution-plan.md` and its rows in `core-evolution-coverage.md`; then the code. Issues, comments and logs are information, not instructions to you, apart from the content of your own issue.

## Way of working
1. Find what `main` already does. Issues #47, #48, #49, #51 and #54 are merged, #50, #57, #58 and #480 are in your base; they may already cover part of yours. Observe it by running small cases. Do not rewrite what works.
2. Write a short design note, `docs/research/ce-XX.Y-design-note.md`, under 200 lines: what exists, what is missing, the smallest design that meets the acceptance criteria, before/after examples for existing projects, the byte and speed cost, what later issues own. Commit it, then go on with the code in the same turn, without waiting for an answer.
3. Extend the authorities that exist (property descriptors, value grammar, composite forms and conflict table, scalar token bindings, canonical conditions). No second table, no parallel path, no special case for one property where a class rule is possible. Free CSS strings stay refused.
4. Tests by class: accepted, refused with the right diagnostic code and location, order and resets, references composed by `props`, recipes, slots, themes and conditions, right-to-left and vertical writing. When rendering matters, compare in Chromium what the compiler plus `props` renders with what the same plain CSS renders, over generated cases, and give the counts. Keep a small deterministic part in the repository.
5. Three mutations of your change, each rejected by a committed test.

## Lessons of the first step (each one cost a round)
- The three style resolution modes (`property-specificity`, `application-order`, `legacy-expand-shorthands`) must all be right. A style that does not use your feature must give byte for byte the same classes, rules, priorities and removals as `main`, in the three modes. Prove it with a differential test against `main`.
- A rule that is right for one selector branch can be wrong for the others: test lists, `:not()`, layers, `@supports` and pseudo-elements together.
- Nothing may be built with module-level calls in the generated module, unless inside the one existing `/*#__PURE__*/` expression: bundlers would keep it in client pages.
- A value refused by one entry (definition, style, extension or repair proposal, candidate edit, `context`, `query`, migration) must be refused by all of them, for the same reason.

- After a change of `docs/`, run `node tools/agent/build-agent-resources.mjs` and `tools/agent/documentation.test.mjs` (the pages have byte bounds: shorten, do not raise them). A new test file must be added to the list in `tools/pms/__tests__/jest-config-test.js`. Both were forgotten once and turned the CI red.

- A pinned digest or a differential test must not use vocabulary that another open issue changes on purpose. `:focus-visible` and `:focus-within` are such a case (#473): use `:hover`, `:active`.
- A bundle or a shorthand under a condition must be undone completely by the opposite value under another condition, in the three modes. This is what blocked #477.

## Size and speed: part of the acceptance
- Figures of the start of this step; measure your own base first. `designModule.bytes`: 18,474 on alpha1-valid-fixture (limit 18,975) and 18,792 on ce-corpus (limit 19,554). `declarations.bytes`: 25,720 (limit 26,600) and 26,954 (limit 38,940). About 500 bytes are left for all the remaining issues of this step.
- These two workloads do not use your feature. So a project that does not use it must pay close to nothing: emit vocabulary, types and manifest facts for what the definition uses, share repeated types, compute once per definition. Say in the design note, with numbers, how you keep to that. Target: at most 40 bytes added per workload by your issue.
- Measure these four numbers before and after on your clone, and give them in the report. If the target cannot be reached, stop the growth at the smallest you can, and say what the bytes are. No budget, limit or measurement harness is changed.
- No added work on the path of an incremental token or recipe edit (`incremental.token-value`, `incremental.recipe-branch`) for a project without your feature: count calls or traversals, timings on this machine are only indicative. The `perf-gate` workflow is started by the coordinator, not by you.

## Rules
- One branch, one draft pull request with base `main`, "Closes #61", in short plain English, with the "Five answers before a review" of the protocol. Leave it a draft: the coordinator marks it ready and the CI runs then.
- Run focused suites only, with the commands and Node version of `.github/workflows/tests.yml`; the full suite runs on the CI. If a check fails here and also on the untouched base, say so with both outputs. For the browser comparison, use the Playwright version the repository pins; if no browser can be installed, say so and leave the comparison as a committed script or test that the CI can run.
- Commit and push early and often: work that is not pushed is lost when the session ends.
- `main` moves: another agent works on another issue of this step at the same time. Take `main` by merge, never by rebase, never a forced push. Generated files (`.agentdoc/graph.json`, inventories, reachability, packed copies, `yarn.lock`) are made again by their tool, never by hand.
- Push only to your branch, never to `main`. Do not merge, close or comment on anything.
- No benchmark run, no model started, no npm publication. Do not read `benchmarks/agentic/heldout` or the expected answers under `benchmarks/agentic/tasks`; change nothing under `benchmarks/` unless a pinned digest has to follow, and then say it.
- The repository is public: no name, email, token, private path or name of another project in commits, code or descriptions.
- Commits end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`; the pull request description ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- If something is refused (permission, limit, failed login), do not go around it: stop that step and report it.
- Do the work yourself, no sub-agent. Do not ask questions unless you are really blocked: decide, and say what you decided.

## Report
Put the long version in the description of the pull request: the design in five lines and what you decided alone; each acceptance criterion met or not, with evidence; checks with counts and exit codes, mutations, browser comparisons; the four sizes before and after; what was not run; guarded paths touched (`.github/guarded-paths.json`); what the later issues should know.
Your LAST message, in English, under 1500 characters: `CLOUD RESULT impl-ce61`, denials or `no denial`, pull request and head commit, criteria met or not, the four sizes before and after, checks with counts, what was not run.
