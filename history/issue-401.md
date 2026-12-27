# Issue #401: [AG-13.2 follow-up] Removal of human-facing surfaces: findings of the review of #398

State: CLOSED. Labels: -. Opened 2026-12-26T13:22:44Z, closed 2026-12-26T17:31:51Z.

Follow-up of the independent review of #398 (AG-13.2, #32): approved. None of these blocks: each scores under 5 (frequency × severity).

| Score | Place | Finding |
| --- | --- | --- |
| 4 | `ag-13.1-surface-inventory.v1.json`, `ERR-display-source` | The entry is marked closed, but `compile()` on an unresolved or a dynamic import still gives `source: { file: null, line: null, label: "<absolute path>" }`, as before. Its test covers an unknown token only. `check` gives the file. |
| 3 | `packages/compiler/src/api/engine-options.js` | `classNamePrefix` `''` and `'-ds'` compiled before and are now refused with `invalid-value` and `admitted: null`. The types and the reference do not state the accepted form. |
| 2 | `docs/architecture/ag-02.5-sdk-cli.md` | The text still says that the mode `warn` prints `[stylex]` warnings. |

The first line must be settled before #32 closes: its first criterion asks for each entry to be closed with evidence.

**Done when** both import failures give `file` and `line`, with a test for each; the accepted form of `classNamePrefix` is in the types, the reference and the refusal; and the text is corrected.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

