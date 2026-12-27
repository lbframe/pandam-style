# Issue #409: [AG-13.2 follow-up] check and publish on Windows for a project without a host

State: OPEN. Labels: -. Opened 2026-12-26T17:13:04Z, closed -.

On Windows, no command builds or checks a project that has no host (Vite, Next or Rsbuild). #407 removes `pms-build`, which had no Linux-only guard, by decision of the product owner. This issue brings its replacement.

**Today.** `pandamstyle-agent check` and `publish` need Linux: elsewhere they answer `unsupported-capability` with `anchoring-unavailable`, and so do the owner bridge and `session.attach`. Read in the code, not run on Windows. That `pms-build` itself worked on Windows was never tested in the CI.

**Cause.** `anchoringAvailable()` in `packages/compiler/src/agent/bridge/runtime-dir.js` is true on Linux only. The bridge relies on `/proc/self/fd`, `O_PATH`, Unix sockets, POSIX modes (`0700`, `0600`) and `process.getuid()`. Windows has other means: named pipes and access control lists. A standalone command looks for a running owner first (`advertisedOwners` in `bridge/client.js`), so it is refused too. `docs/architecture/ag-02.1-owner-bridge.md` announced a Windows follow-up with its own anchoring.

**Expected**

- [ ] A decision, written in the design note: how a running owner is found on Windows, and what protects it from another user of the machine.
- [ ] `check` and `publish` work on a project without a host, with the files, statuses and refusals of Linux. A refusal still writes nothing and keeps the last generation.
- [ ] The published bytes and the reported paths are those of Linux for the same sources: separators, drive letters, line ends.
- [ ] A write replaces files that another process holds open, or gives a coded refusal.
- [ ] A running host is still detected: no second writer on one output.
- [ ] `session.attach` works, or its refusal stays coded and documented.
- [ ] The CI runs these cases on a real Windows runner.
- [ ] `docs/reference/agent-cli.md`, `compiler-api.md` and `docs/agent-install.md` say what works.

Do the macOS issue first when possible: it separates the commands from the Linux bridge, and this one can reuse that.

Refs #4, #32, #407. Related: #147 (output lease).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

