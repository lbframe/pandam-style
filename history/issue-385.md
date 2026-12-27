# Issue #385: [AG-06.1 follow-up] Diagnostic contracts: an axis named role, and three mutations no test sees

State: OPEN. Labels: -. Opened 2026-12-26T07:17:31Z, closed -.

Four points from the independent review of #380 (#22). Each one was reproduced on `7225d0e1`. None blocked the merge: score = frequency × severity, and a point blocks from 5.

| Score | Point | How to see it |
| --- | --- | --- |
| 1 × 4 | A recipe axis that the project names `role` is read as the `role` authority. The error on a valid use then says `composition` / `established` and proposes `remove-authority-key`. | Define `recipes.badge` with `variants: { role: { admin: {} } }`, then call `recipes.badge({ role: 'admin' })` in a page. `packages/compiler/src/protocol/diagnostic-contracts.js:332` |
| 1 × 3 | The inventory test checks the rules, not the pairs code + rule. A producer that uses a known rule with another code is not seen. | At the top of `transformCreateCall` in `transform.js`: `if (args.length === 9) reject(ctx, Codes.UNSUPPORTED_FEATURE, 'x', callPath, 'registry.tokens', {});`. `diagnostic-contracts-test.js` stays green. |
| 1 × 3 | No test fails when `undefined-property` becomes `established`. | `diagnostic-contracts.js:171`: `'undefined-property': wrongArguments`. The suite stays green. |
| 1 × 3 | No test fails when the subject leaves the definition identity. | `diagnostic-contracts.js:1000`: remove `subject` from the id. The suite stays green. |

Rebuild the compiler after each edit: the suite reads the built bundle.

**Done when** the first case gets a record that does not blame a valid use, and the three mutations are rejected.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

