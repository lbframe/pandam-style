# Issue #321: Incremental CSS loses a style change when its revision is validated but never published

State: CLOSED. Labels: bug. Opened 2026-12-25T13:50:03Z, closed 2026-12-25T18:48:07Z.

Found by the independent review of #286 and already present on `main` (`packages/` is identical on both sides).

## Defect

A style change can be lost from the published `styles.css` while the commit still gets a valid receipt.

1. Revision R2 changes a style. It is validated or prepared, but never committed.
2. A change that does not affect CSS supersedes it, giving R3.
3. R3 commits. `styles.css` still has the old rule.

Observed with the Project Service alone: "validate R2, compile R3" and "prepare R2, commit R3" both omit the new rule; "compile R2, compile R3" includes it. With the Next coordinator, the application stays in `transport-error` with `PMS_GENERATED_ARTIFACT_MISMATCH`, `synchronize()` fails too, and only another source edit repairs it.

## Suspected cause (from reading, not yet proven)

`packages/compiler/src/project/session/index.js`, `aggregateCss`: the incremental CSS state is updated only at publication, with `active.recompiledRules` of the last revision. Changes recompiled by a revision that was never published are then never applied.

## Expected

- For any sequence of validated, prepared, superseded and committed revisions, the incremental CSS equals a cold build of the same inputs.
- A regression test covers the class (style changed, added and removed; one and several skipped revisions; design-system change), not only the example.
- T09 in `tools/pms/qualify-next-semantic-dev.mjs` passes over this defect, because its observer also rewrites a source file. Add a case where only the external file changes, and make an unexpected `transport-failed` visible.

Refs #16, #286.

