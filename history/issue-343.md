# Issue #343: CI: the Node 26 lane never starts (libatomic.so.1 is missing) and stays green

State: CLOSED. Labels: -. Opened 2026-12-25T18:54:50Z, closed 2026-12-25T22:32:55Z.

## Defect

The Node 26 lane of the Next qualification never runs in CI. The Node 26 binary does not start in the browser image, and the lane is experimental, so the job stays green.

Evidence, run 51828072822 (PR #333, commit a2dcd5f4), artifact `verify-pms-evidence-next-node26-attempt-1`, file `next-turbopack-node26/node26/selected-runtime.log`:

```
node_modules/node26-semantic/bin/node: error while loading shared libraries: libatomic.so.1: cannot open shared object file: No such file or directory
```

The same failure was seen on `main` before that PR.

## Expected

- `tools/pms/ci-browser/Dockerfile` installs the library, and the Node 26 lane runs its rows.
- The verdict distinguishes "the experimental lane ran and some rows failed" from "the runtime did not start". The second case must not look like a pass.

## Also

`tools/pms/__tests__/join-next-qualification-test.js` fails on macOS when `TMPDIR` is below `/var`, a symbolic link to `/private/var`. It passes with `TMPDIR=/private/var/...`. The test should resolve its temporary directory first.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

