# Issue #372: AG-07.2: follow-ups of the public repair operations (#368)

State: OPEN. Labels: agentic-optimizations. Opened 2026-12-26T02:57:18Z, closed -.

Found by the independent review of #368. Each item scores under 5 (frequency × severity) and blocked nothing.

- [ ] 4 × 1, `packages/compiler/src/agent/repair/comparison.js:85`: an old error without an identity in another file counts as revealed, so a good repair is not kept. Reproduce: `src/a.js` has `const a = r.chip({ tone: 'soft' })` (bad value) and `src/b.js` has `create({ b: { padding: '17px' } })`. Validate, propose and simulate the repair of `src/a.js`: the target is `resolved`, the error of `src/b.js` is in `revealedOrIntroduced`, `proposalId` is `null` and the reason is `ambiguous-diagnostic-evidence`.
- [ ] 3 × 1, `packages/compiler/src/agent/repair/operations.js:223`: when the target file changed on disk without a new revision, `repair.simulate` answers `invalid-input: unknown-alternative`. For another covered file it answers `stale-revision: base-diverged`. Expected: the same stale answer.
- [ ] A module that only a definition outside the source roots imports is not recognised as part of the definition, so a candidate can change it (rest of #318, first point).
- [ ] The planned input of `repair.apply` still names a `proposalDigest` that is not served. Settle it in #25.

Refs #24, #25

🤖 Generated with [Claude Code](https://claude.com/claude-code)

