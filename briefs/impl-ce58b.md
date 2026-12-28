Repository lbframe/pandam-style, pull request #473 (issue #58): correct the one blocking finding of the independent review. You wrote this change in this same conversation; your clone may still be there.

# Where things are
- Branch `claude/ce-07.2-selectors`, head 7bca8d0d108101d964c3d848b49eb74a83ef28e0. The coordinator added two small commits after yours: `selectors-test.js` in the two test lists (it runs in band, its helper sends a signal), a loader in `source-journal-test.js`, and the AgentDoc entry of the migration section. Take them first: `git fetch origin claude/ce-07.2-selectors && git merge --ff-only FETCH_HEAD`.
- `main` may move during your work: pull request #472 (named resources, issue #50) is about to be merged.

# The finding (4 x 4 = 16)
`packages/compiler/src/project/session/index.js:2076`, `dsvContentChanged`: it assumes that the exported names of the generated module never change during a session. That is no longer true, because `markers` is exported only when the definition lists markers.
- A page already imports the generated module; the first `markers` list is added to the definition in the open session; the page then uses `markers.card`. It is refused ("No unambiguous export") until a restart. Reproduced with the public SDK and with Vite dev (500, then 200 after a restart).
- Same cause, other direction: after the list is removed, an unused `markers` import passes in the session, and a fresh build refuses it.

# What is asked
1. First a test that fails for each direction, in the existing session suites: the session result (code, CSS, diagnostics) equals a fresh build after adding the first marker, renaming one, removing one, removing the list, and putting it back; with a direct import, an import through a relay module, and an unused import.
2. Correct the cause: the set of exported names of the generated module is a fact that the session compares between two revisions. A definition edit that does not change this set must still cost nothing here: keep the current behavior and its counters, and show it with the existing counter tests. Do not make `markers` always exported: a project without markers keeps byte for byte its generated module.
3. Look for the same assumption elsewhere (other caches, `project/candidate`, the bundler hosts, the resident agent), by a search you report. Correct what has the same cause, nothing else.
4. Nothing else changes. The other findings of the review are filed as an issue; they are not for this pull request.
5. When it is done, `git fetch origin main`. If `main` is no longer 23f7343beeb741dc80ebf8906720effc1240e78b, merge it into your branch (a merge commit, no rebase), keep both sides in the lists and registries, and run the suites of the files in conflict and the session suites again. Refresh the AgentDoc digests of the files you changed: sha256 of the content, in `agentdoc/agentdoc.config.yaml` and the package `agentdoc.yaml` files.

# Rules
- The rules of your first brief still hold: Node 22.22.0, `AGENTS.md`, no edit of generated output, no new dependency, no change of a performance or size budget, at most 40 bytes in the generated module.
- Run: the suites of the changed files, the session and incremental suites, `selectors-test.js`, `source-journal-test.js`, the Vite session suite, `tools/pms/__tests__`, flow, eslint, prettier. Independent suites at the same time when the machine has the room. Not the full verify-pms.sh.
- Push only to `claude/ce-07.2-selectors`, never with force. Small commits that say why. No comment on GitHub, no new pull request.
- An action that is denied is not done another way: say it in the first line of the report.
- About 40 minutes. If you cannot close it, push what is proved and say what is left.

# Report
Your LAST message only, in English, under 1500 characters: head SHA, cause in one sentence, the correction, the tests that failed before and pass now, what the search of point 3 found, whether `main` was merged and which files were in conflict, counts of the suites, bytes added, what was not run.
