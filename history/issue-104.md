# Issue #104: [CE follow-up] Describe the rebuilt npm-cache inventory as environment-dependent

State: CLOSED. Labels: core-evolution. Opened 2026-10-19T05:54:09Z, closed 2026-10-20T00:42:47Z.

Follow-up from the PR #103 review (CE-00.3 npm-cache fix).

`benchmarks/core-evolution/README.md`, around line 102, describes the npm cache of a fresh rebuild as fixed. It is not: a fresh build with the archived Node 22.22.0 / npm 10.9.4 cached 106 files. That is the 102 installed-package tarballs, plus 4 uninstalled WASM dependencies of the Rspack binding. All 106 match the lockfile integrity values.

Reword the README: a rebuild must contain the **102 required installed-package tarballs** and may contain additional optional entries. The exact rebuilt inventory depends on npm behavior. Also state explicitly that `verify --rebuilt` proves the tarballs only, and is never evidence of full archived-store identity.

Parent epic: #39.
