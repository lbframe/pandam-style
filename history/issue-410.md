# Issue #410: [AG-13.2 follow-up] Host refusals: findings of the review of #406

State: OPEN. Labels: -. Opened 2026-12-26T17:30:54Z, closed -.

Follow-up of #406 (refusals of the development hosts, position of compile failures) and of its independent review: approved. None of these blocks.

From the review, frequency × severity:

- [ ] 3 × 3 = 9, already so before #406. `packages/next/src/coordinator.js`: with real Turbopack and an import of a package that is absent, the page answers 500, but `hostFailure` is `null` and the generation advances. `docs/reference/compiler-api.md` limits the reason `host-compilation` to Rsbuild and Next webpack. Expected: an attached agent reads the refusal of the bundler, or a coded limit tells it where to look.
- [ ] 2 × 2 = 4. `packages/next/src/coordinator.js`, `packages/next/src/state.js`, `packages/rsbuild/src/index.js`: break the definition, make a page invalid, then repair the definition. `refresh-failed` stays until the page is valid, although the host took the definition. `check` names the page.
- [ ] 1 × 2 = 2. `packages/rsbuild/src/index.js`: no test of `host-failure.test.mjs` covers the reason `publication` of a failed prepare; that mutation survived.

Observed by the author of #406, not scored:

- [ ] Rspack throws when a change invalidates it during its hook `done`.
- [ ] Webpack keeps a cached error after a rename that brings a file with an older modification time.
- [ ] Messages of `coverage.roots` still hold absolute paths.
- [ ] After the loss of a definition watcher, Next Turbopack reports the failure until the server restarts, even if the file is good.
- [ ] `mixed-host-revisions` of Next webpack is proved with fake compiler hooks only.

Check first on `main` that each point is still true.

Refs #32

🤖 Generated with [Claude Code](https://claude.com/claude-code)

