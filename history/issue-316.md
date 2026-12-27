# Issue #316: AG-07.2 · Follow-ups from the review of AST repair edits (#201)

State: OPEN. Labels: -. Opened 2026-12-25T04:34:31Z, closed -.

Follow-ups from the independent review of #201 at `e17352636f56076c5982810d9d525b05a8847415` (verdict: approve, no blocking finding). Lines are in `packages/compiler/src/agent/repair/edits.js` unless stated. Refs #24.

To settle before the diagnostics adapter or any application of edits:

- [ ] **Map keys starting with `_` whose value is not a plain literal are refused** (`:225-240`). `gap: { base: t('spacing.sm'), _hover: t('spacing.md') }` gets four `valid-choice` conditions from `check`, and all four come back `ambiguous-key`. The builder guesses "map or block" from the value's type. The site record should state which one it is. Same class: pattern parameter maps with a token, map values behind a constant or in a template literal, blocks behind a constant.
- [x] **A file whose bytes are not valid UTF-8 is accepted** (`:368`). The session digest covers the decoded text, so the edit is `prepared` and would re-encode an unrelated byte. Nothing is written by #201; the adapter or #25 must refuse such files.
- [ ] **An import used only through JSX can be removed** (`import React`, `@jsx h`). `main` cannot trigger it today, because it never emits an `equivalent` fix for an import. Reported by the merge session, not re-tested by the reviewer.

Lower priority:

- [ ] Offered names that are not identifiers (`focus-visible`, `2xl`) are refused on unquoted keys with `unsupported-site` (`:210`).
- [ ] A batch refusal does not name the failing request, and the reason depends on request order. An `equivalent` request without a value gives `unsupported-site` instead of `choice-required`. Some codes of the design note §3.4/§3.12 are not used.
- [ ] Mutations that survive the tests: comparing only `revisionId` (`:392`), the `__proto__` guard (`:190`), the import-prefix guard (`:275-280`). The code itself refused all eight foreign revisions tried.
- [ ] The catalogue says the builder "accepts only compiler-attested choices" (`agentdoc/agentdoc.config.yaml:485`), but it trusts the caller's `applicability` label.
- [ ] Template literals without expressions and `'b' as const` are refused as `unsupported-site`.
- [ ] `use-pattern-parameter-domain` can be a `valid-choice` on `main` and has no edit operation.


