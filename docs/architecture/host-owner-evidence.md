# Host owner evidence

What the Vite and the Rsbuild fixtures observe about the owner that these hosts
register. It moved here from the
[API reference](../reference/compiler-api.md#vite-owner-bridge), which states
the behavior for the agents that use it. This page is not packed.

## Owner lifecycle fixtures

On Linux, Vite and Rsbuild dev and production fixtures observe one evaluation of
a module imported by the design-system definition per host process. Both
variants enable the bridge. One attaches and checks the host's revision, and the
other completes without a client.

On Linux with Vite 8.3.1 and its default `ssr` environment, a close that reaches
the plugin during bridge startup makes the HTTP `listen()` call reject with
`PMS_SESSION_CLOSED` from the commit after the bridge closes. The HTML hook that
was already awaiting this startup receives the same error object. With Rsbuild
2.2.11 in build watch mode, when `onCloseBuild` reaches the plugin during bridge
startup in the first `watchRun`, the PandamStyle commit tap delivers
`PMS_SESSION_CLOSED` in its first structured diagnostic and Rspack's `failed`
hook receives that error object. Both hosts hold the output lease through bridge
closure. When the host close promise resolves, the lease is free and a fresh
attach reports `owner-absent`. See the
[executed close-during-start evidence](ag-02.2-plugin-owners.md#executed-close-during-start-evidence).

The [Vite dev fixture](../../packages/vite/test/agent-owner.test.mjs) verifies
that a bridge path under an external `envDir` or `publicDir` is refused with
`runtime-dir-overlap` before the bridge directory is created. It verifies the
same refusal and `owner-absent` after an `envDir` restart. On Linux with Vite
8.3.1, the
[watcher controls](ag-02.2-plugin-owners.md#executed-vite-dev-evidence-for-t62-and-t63)
observe a `.env` change restart on the server that publishes the control
entries. Before that change, the control entries under `envDir` leave the
observed trace equal to the `agent: false` baseline. Under `publicDir`, the
control watches the runtime parent before starting the bridge and observes `add`
for each published entry.

On Linux with Vite 8.3.1 and Rsbuild 2.2.11, a non-watch `build()` call gives
the caller a pending promise during bridge startup. The
[executed T4.14 build fixtures](ag-02.2-plugin-owners.md#executed-non-watch-build-evidence)
observe no close handle at that boundary. Normal completion releases the bridge
and output lease. Rsbuild exposes `result.close()` after the build fulfills.

The [Vite](../../packages/vite/test/agent-owner.test.mjs) and
[Rsbuild](../../packages/rsbuild/test/owner-build.test.mjs) production fixtures
exercise the six cases in
[AG-02.2 §4.7](ag-02.2-plugin-owners.md#47-build-completion-and-endpoint-loss)
and verify that a missing or mode-`000` stylesheet leaves the discovery metadata
intact while the member read fails. The permissions control runs under a
non-root UID.

On Linux with Vite 8.3.1, the
[Q6 CLI fixture](../../packages/vite/test/agent-owner.test.mjs) observes the
same `SIGINT` termination with `agent: false` and with an attached owner. A
fresh `session.attach` reports `owner-unreachable` for the entries left by the
signaled owner. A replacement owner registers and cleans up on normal close. The
fixture stops any remaining CLI process and awaits its exit before removing its
temporary directory, including after a failed assertion.

## Dev owner watcher traces

On Linux with Vite 8.3.1 and Rsbuild 2.2.11, the T6.1 development fixtures use a
runtime directory outside the project's watched roots. The trace matches an
`agent: false` reference through the host commit and as a separate Project
Service adds and removes its bridge entries in the same directory. The host
retains its revision through these phases, and no watcher observation names a
runtime path. Vite observes an added file under the project root. Rsbuild
resolves plugin event paths in `file`, `invalidatedModules` and `removed`
against the project root. It observes an added public file and an HMR reload,
and compiles again after a source edit. Both Rsbuild variants check closure of
the adapter's native watchers and of Chokidar. The default `consult` checks use
the 200 ms observation windows described in the
[executed T6.1 evidence](ag-02.2-plugin-owners.md#executed-dev-evidence-for-t61-bridge-entries).

With an explicit `materialize-audit` grant, both hosts pass the same comparison
during an audit write for `roots: ['src']` and `roots: ['.']`. The file on disk
matches the receipt for the host revision and generation. The traces contain no
audit or runtime directory paths. In Rsbuild, both Watchpack and the adapter's
native source watcher exclude compiler output, audit, staging, backup,
publication state files and their `.tmp` files. Same-prefix source paths remain
watchable. See the
[executed audit evidence](ag-02.2-plugin-owners.md#executed-dev-evidence-for-t61-audit-materialization).

## Rsbuild dev watchFiles placement

On Linux with Rsbuild 2.2.11, `dev.watchFiles` protects the CWD-relative
directory in `reload-page` mode, the static directory prefix of a
project-relative `reload-page` glob, and the directory itself or the file's
parent for `reload-server` paths. With the bridge runtime parent inside one of
these protected trees, the host logs `runtime-dir-overlap`, leaves the parent
empty and compiles successfully. A fresh `session.attach` reports
`owner-absent`.

The [Rsbuild dev fixture](../../packages/rsbuild/test/owner-dev.test.mjs)
verifies that the refusal matches an `agent: false` reference before adding a
witness file or editing the already watched file. During that interval the
fixture checks the declared tree for persistent and transient changes using
native Linux watches, directory entries and inode metadata. The watch set
includes the root, the runtime parent and any pre-existing witness. When the
test omits only the protected root from the real bridge call, attachment
succeeds. A directory watcher observes the descriptor, key and socket. For the
glob and the single file, the witness triggers its configured effect and the
bridge entries leave the trace unchanged. The fixture observes real HMR
`full-reload` sends and receipts for `reload-page` and actual `onRestart` hook
calls for `reload-server` in the JS API. The CLI restart and agent reconnection
are covered by T4.11. See the
[executed watcher controls](ag-02.2-plugin-owners.md#executed-rsbuild-dev-evidence-for-t62-and-t63).
