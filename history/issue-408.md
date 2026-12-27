# Issue #408: [AG-13.2 follow-up] check and publish on macOS for a project without a host

State: OPEN. Labels: -. Opened 2026-12-26T17:13:03Z, closed -.

On macOS, no command builds or checks a project that has no host (Vite, Next or Rsbuild). `pms-build` worked there; #407 removes it by decision of the product owner, and this issue brings its replacement.

**Today.** `pandamstyle-agent check` and `publish` answer `unsupported-capability` with `anchoring-unavailable`, and so do the owner bridge and `session.attach`. Observed with `process.platform` forced to `darwin`, not on a real Mac. The builds of the three hosts and the public SDK (`createProjectSession`) are not concerned.

**Cause.** `anchoringAvailable()` in `packages/compiler/src/agent/bridge/runtime-dir.js` is true on Linux only. The runtime directory is held through `/proc/self/fd` and `O_PATH`, which macOS does not have. A standalone command looks for a running owner first (`advertisedOwners` in `bridge/client.js`), so it is refused too. `docs/architecture/ag-02.1-owner-bridge.md` announced a macOS follow-up with its own anchoring.

**Expected**

- [ ] A decision, written in the design note: how the runtime directory is held on macOS, and what protects it from another user of the machine.
- [ ] `check` and `publish` work on a project without a host, with the files, statuses and refusals of Linux. A refusal still writes nothing and keeps the last generation.
- [ ] A running host is still detected: no second writer on one output. The output lease uses a TCP port outside Linux (`src/api/output-lease.js`), so two projects can collide: tell it from a real owner.
- [ ] `session.attach` works, or its refusal stays coded and documented.
- [ ] The CI runs these cases on a real macOS runner.
- [ ] `docs/reference/agent-cli.md`, `compiler-api.md` and `docs/agent-install.md` say what works.

If the bridge costs much more than the commands, deliver `check` and `publish` first.

Refs #4, #32, #407. Related: #210 (tarball checks on macOS), #147 (output lease).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

