# Issue #396: [AG-11.2 follow-up] Packed agent guides: ten unclear or incomplete texts

State: OPEN. Labels: -. Opened 2026-12-26T11:15:36Z, closed -.

Points from the independent review of #395 (#31) and from the eight trials with independent agents. None blocked the merge: score = frequency × severity, and a point blocks from 5. All paths are in `docs/`, which `@pandamstyle/agent` ships as copies.

| Score | Point | Where |
| --- | --- | --- |
| 2 × 2 | "The development server does not start on a project with an error" is false on Rsbuild: it stays up and can be attached, and the standalone owner that the text advises gets `owner-present`. | `reference/agent-cli.md:69`, `agent-audit.md:57`, `agent-repair.md:30`, `workflows.mjs:300` |
| 2 × 2 | The design note does not say what the text checks miss. These passed: an unknown reason in a workflow record, a wrong field name, Vite 9.9.9, a wrong grant in a table, an inverted safety rule. | `architecture/ag-11.2-packed-agent-resources.md`, section 5 |
| 2 × 2 | A standalone audit needs a config module inside the project. The guide does not say what to do when there is none. | `agent-audit.md:57` |
| 3 × 1 | The form of `<module path>` is not stated. `./x.mjs` is refused with a bare `schema-format`. One trial met it. | `reference/agent-cli.md:81` |
| 3 × 1 | `measurement.collect` is named without its required `metrics`. One trial met it. | `agent-migration.md:78` and `:119` |
| 2 × 1 | No input example for `extend.propose` and `extend.check`, and the place of `proposalDigest` is not shown. One trial met it. | `agent-extend.md:58` |
| 2 × 1 | `context` gave no vocabulary for the example of the guide: the agent needed `query`. | `agent-use.md:44` |
| 2 × 1 | A production build is refused while the development server holds the output, and the guide does not say so. | `agent-use.md:30` |
| 2 × 1 | A repeated apply can answer `conflict` when the server restored the file. The guide promises a receipt only, and then sends to a second guide without a link. | `agent-recover.md:33` and `:44`, `agent-migration.md:139` |
| 1 × 1 | "`--rev session` is a new revision at each call" is not what an agent sees on an attached owner. | `reference/agent-cli.md:55` |

**Done when** each text says what the installed version does, on Vite and on Rsbuild, and the design note states the limits of the checks.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

