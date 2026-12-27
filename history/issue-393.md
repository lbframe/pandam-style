# Issue #393: [AG-07.2 follow-up] Repair classes: three mutations that no test rejects

State: OPEN. Labels: -. Opened 2026-12-26T09:21:48Z, closed -.

Two test gaps from the independent review of #388 (#24), at `0a87f7be`. The review found no wrong behavior in the product. Score = frequency × severity, and a point blocks from 5.

| Score | Point | Where |
| --- | --- | --- |
| 2 × 2 | Two mutations survive. Without the validator of the site, a value that the declared target refuses is offered as `valid-choice`. Without the place in the memo key, `color` gets spacing tokens. | `packages/compiler/src/frontend/babel/transform.js:287` and `:273` |
| 1 × 3 | Without the guard on the definition file, `repair.propose` offers edits there and no test fails. The guard was on `main` before. | `packages/compiler/src/agent/repair/diagnostic-proposals.js:218` |

**Done when** `repair-classes-test.js` or a test beside it rejects each of the three mutations.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

