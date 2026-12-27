# Issue #392: [AG-11.1 follow-up] Migration, discovery and measurement: four unclear answers and three untested guards

State: OPEN. Labels: -. Opened 2026-12-26T09:21:46Z, closed -.

Five points from the independent review of #389 (#30), at `b37d3fcc`. None blocked the merge: score = frequency × severity, and a point blocks from 5.

| Score | Point | Where |
| --- | --- | --- |
| 1 × 4 | With a `src` that is a symbolic link to a directory outside the project, every plan is `candidate-incomplete` with no diagnostic, and the next step `plan-again` gives the same answer again. | `agent/handlers/migration.js:116` |
| 1 × 3 | A fifth distinct valid plan on one revision is refused, and no operation drops a plan. The limit is documented. | `project/candidate/manager.js:664` |
| 1 × 3 | For a project directory that cannot be entered (mode 644), `discover` says `observed` for the hosts and `configFiles: 0`. | `agent/handlers/discover.js:412` |
| 1 × 2 | For the same project, or a `package.json` that cannot be read, `install.plan` says `build-script-unconfigured`, which is not the cause. This line was on `main` before. | `agent/handlers/install.js:102` |
| 1 × 2 | No test rejects the removal of three guards of `measurement.collect`: the revision of a check, its generation, and the validated revision. The product is right. | `agent/handlers/measurement.js:116` |

Paths are under `packages/compiler/src`.

**Done when** the first four answers name the true cause and a next step that helps, and a test rejects each of the three mutations.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

