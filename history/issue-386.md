# Issue #386: [AG-09.2 follow-up] Declared checks: one signal to the CLI, linked inputs, and two mutations no test sees

State: OPEN. Labels: -. Opened 2026-12-26T07:32:39Z, closed -.

Four points from the independent review of #382 (#28, #258). Each one was reproduced on `f6dd3d16`. None blocked the merge: score = frequency × severity, and a point blocks from 5.

| Score | Point | How to see it |
| --- | --- | --- |
| 2 × 2 | One SIGTERM or SIGINT to the CLI leaves the CLI and the declared check running. A second signal ends both. | Start `checks.run` on a check of 60 s, then `kill -TERM <cli pid>`: both are alive 10 s later. `packages/agent/bin/pandamstyle-agent.js:18` |
| 1 × 3 | No test rejects an empty HMAC key for the environment identity. | In `application-checks/executor.js`, use `createHmac('sha256', '')`, then build: `declared-checks-test.js` and the two plugin suites stay green. |
| 1 × 2 | An input behind a linked directory is accepted, while the design note says that links are refused. | `ln -s /outside linked`: `inputs: ['linked/x.txt']` gives `success`, `inputs: ['linked']` gives `check-inputs-unverified`. `application-checks/inputs.js:53` |
| 1 × 2 | No test rejects a close that does not wait for the running check. | In `application-checks/operations.js`, delete `if (active != null) await settle(active);`, then build: the same suites stay green. |

**Done when** one signal ends the CLI and its check, the code and the note say the same thing about links, and the two mutations are rejected.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

