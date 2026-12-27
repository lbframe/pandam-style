# Issue #399: Coded errors: minor findings of the review of #397

State: OPEN. Labels: -. Opened 2026-12-26T12:58:40Z, closed -.

Follow-up of the independent review of #397 (AG-13.2, #32). None of these blocks: each scores under 5 (frequency × severity).

| Score | Place | Finding |
| --- | --- | --- |
| 4 | `packages/next/src/coordinator.js`, `readDefinition` | The failure record holds the text that the definition threw, and an absolute path for a definition such as `../x.mjs`. |
| 3 | `packages/compiler/src/api/project.js` | `designSystemFile: 5`, or a NUL in `outDir`, gives a plain `TypeError` without a code. |
| 2 | tests of the coded errors | Five of ten mutations survive: the error of a raw `compile()` output, the `INVALID_REQUEST` classification, an old record that is kept, a refusal that is not withdrawn, the invalidation after a resync. |

Known limits that the pull request states:

- the host setup functions of `compiler/agent` throw a `TypeError` for a wrong argument;
- a direct `next build --webpack` has no record file.

**Done when** each line has a test that fails without its fix, or a stated reason to keep the behaviour.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

