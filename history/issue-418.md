# Issue #418: [AG-13.3 follow-up] Removal gate: four limits found by its review

State: OPEN. Labels: -. Opened 2026-12-26T21:02:11Z, closed -.

Follow-up of #33 (AG-13.3). The independent review of #415 approved the removal gate and left four issues below the blocking score. Nothing in the present archives is wrong: they are limits of the gate for later changes.

| Score (frequency × severity) | Finding |
| --- | --- |
| 2 × 2 = 4 | `tools/pms/removal-gate.js:45`: a text written through an alias passes silently (`const { stderr } = process`, `const c = console`, `fs.writeSync(2, …)`, `writeLine(writers.stderr, …)`). Section 11 of the inventory says "each" writing call. |
| 2 × 1 = 2 | `ag-13.1-surface-inventory.v1.json`, `GEN-metadata` and `GEN-css` name `artifacts-test.js`, which writes its own demo files and so does not check these entries. |
| 2 × 1 = 2 | `removal-gate.js:410`: the message names the surface and not what to do about it. Only `tools/README.md` says it. |
| 1 × 2 = 2 | `removal-gate.js:76,185`: a second `binding-<hash>.mjs`, a new condition on an existing export or a `main` field passes silently. |

From the author of #415: `docs/PRODUCT.md` still says "five package manifests"; there are six.

## Expected

- Each limit is closed, or stated in section 11 of the inventory and in `tools/README.md`.
- The two entries name a test that checks them.
- The failure message says what to do, for an agent that never read the document.

Parent: https://github.com/lbframe/pandam-style/issues/4

🤖 Generated with [Claude Code](https://claude.com/claude-code)

