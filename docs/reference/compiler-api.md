# Compiler and host API reference

This page lists the public API shape relevant to agents. Install and authoring
workflows are in [agent-install](../agent-install.md) and
[authoring reference](authoring.md).

## Public package exports

The current package manifests define these public entry points:

| Package entry | Public exports / purpose |
| --- | --- |
| `@pandamstyle/core` | `ABI_VERSION`, `assertAbi`, `props`, `defineRecipeSelector`, `PmsSelectionError`; public runtime types from `src/types.ts`. |
| `@pandamstyle/compiler` | `createProjectSession`, `PmsError`, `Codes`, `formatDiagnostic`, diagnostic protocol constants. |
| `@pandamstyle/compiler/config` | `defineConfig`, `token`, `patternStyles`, and their types. |
| `@pandamstyle/compiler/host` | `createHostBridge` and host bridge types. |
| `@pandamstyle/compiler/agent` | `startOwnerBridge` and owner bridge types for compiler integrations. |
| `@pandamstyle/compiler/agent/client` | `createWorkspaceBinding`, protocol and routing data, transport failure helpers, and generated operation types. |
| `@pandamstyle/vite` | `pandamstyle(options)` Vite plugin. |
| `@pandamstyle/next` | `withPandamStyle(options)` Next config wrapper; package also exports `@pandamstyle/next/adapter`, `/loader`, and `/turbopack-loader`. |
| `@pandamstyle/rsbuild` | `pandamstyle(options)` Rsbuild plugin. |

Do not import package-private files or infer an export from an internal source
module. The consumer authoring API is the host-generated design-system module,
not direct calls to internal compiler functions.

On Linux, `startOwnerBridge({ session, host, grants, candidateLimits, watchRoots })`
advertises an initialized session from the compiler SDK. The default grant is
`consult`.
Pass absolute host watch roots to keep bridge files out of watched trees.
To enable candidate operations, include `simulate` in the host's grant list.
The host can set `candidateLimits` to override shared owner budgets. The owner
validates the values against its ceilings and fills omitted keys from its
defaults. The first binding to use `candidate.create` selects the budgets while
bindings using that manager remain active. When the last such binding closes,
the owner clears candidate handles and waits for its workers to exit. A bridge
started again on the same session then uses the new limits and retains the
session revision. See the
[candidate limits](../architecture/ag-07.1-isolated-candidates.md#310-bounds-and-cleanup).
The call returns a promise with a synchronous `withdraw()` method. Withdrawal
removes the registration's files and prevents further advertisement. Accepted
connections can still use the session until the bridge closes. If startup was
withdrawn before acquiring a listener, the promise can resolve with reason
`withdrawn`. If it resolves with `started: true`, await the result's `close()`
before closing the session, even after withdrawal. Close attempts every bridge
release step before reporting a cleanup failure.

## Agent CLI exit status

The `pandamstyle-agent` executable in `@pandamstyle/agent` returns status 30
for a written `limit-exceeded` envelope. Its `failure.reason` and
`failure.retry` describe the limit and retry conditions. See the
[exit status table](../architecture/ag-02.5-sdk-cli.md#54-exit-status).

## Host option types

Vite and Rsbuild host options require a `definition` object or path and a
nonempty list of `roots`; each adapter owns project root. Next options also
require `roots`, `definition`, and an explicit backend (`webpack` or
`turbopack`). Turbopack requires a publication mode; `semantic-dev` applies
only to the qualified development command. See package type declarations and
[agent-install](../agent-install.md#qualified-hosts) for supported exact host
versions and launch behavior.

Direct Next webpack development and production expose the host's compiler
session to local agents with the `consult` grant by default. Set `agent: false`
to disable attachment, or set
`agent: { grants: ['consult', 'materialize-audit'] }` to allow coverage audit
writes. The host keeps control of stylesheet publication. After a successful
production build, the owner closes and the canonical artifacts remain available.

The supervised Next Turbopack commands accept `agent: { grants: ['consult'] }`
(the default) or `agent: false` to disable attachment. With attachment enabled,
agents use the authenticated bridge to the supervisor's Project Service session.
Strict publication requires Next's public completion and successful exit.

The adapters are not generic postcss plugins and do not establish support for
other frameworks or bundlers. Do not expose internal `ProjectConfig` options as
host-supported without confirming the adapter type and host contract.

## Vite owner bridge

The Vite plugin registers its Project Service with the local owner bridge
during development and production builds. It defaults to `consult`.
Set `agent: false` to skip registration or use
`agent: { grants: ['consult', 'materialize-audit'] }` to allow audit writes.
Vite excludes the compiler's audit directory from its watcher.

The owner appears after the host commits its session. Preview holds no owner,
and middleware mode waits for a request after server startup. A normally
completed build removes the owner.
The host can continue without an owner if registration is refused. In that
case it logs one bounded JSON message with `pandamstyle: 'agent-bridge'`,
`started: false` and a machine-readable reason. A bridge close fault uses
`closed: false` and `reason: 'bridge-close-fault'`.

For the Vite and Rsbuild development servers on Linux, a fresh
`session.attach` reports `owner-absent` after a clean server close and
`owner-unreachable` after `SIGKILL` leaves the registration files behind.
The [Vite](../../packages/vite/test/agent-owner.test.mjs) and
[Rsbuild](../../packages/rsbuild/test/owner-dev.test.mjs) T3.3 fixtures first
attach and verify the host revision. In both cases the previous attachment
reports `owner-closed` on `session.status` and the output lease is released.

For production builds on Linux with the default output directory, read
completion from the Vite or Rsbuild build result. Clean completion and clean
rejection both leave `session.attach` reporting `owner-absent`. After a killed
build, a surviving descriptor appears in `discover.owners` as unverified
advertising, and a fresh attach reports `owner-unreachable`. Use
`discover.artifacts` for generation and publisher provenance. An unchanged
build can reuse the previous publisher's generation, and a build that rejects
after publication can be the publisher. Read the generated design module and
`styles.css` to verify member readability.

The [Vite](../../packages/vite/test/agent-owner.test.mjs) and
[Rsbuild](../../packages/rsbuild/test/owner-build.test.mjs) production fixtures
exercise the six cases in [AG-02.2 §4.7]
and verify that a missing or mode-`000` stylesheet leaves the discovery
metadata intact while the member read fails. The permissions control runs
under a non-root UID.

`discover.artifacts` reads the default `.pandamstyle/` output and its state
record. A build with `outDir: 'generated'` leaves that observation at
`unknown` with reason `requires-config` if the default state is absent. If a
default build published earlier, discovery still reports that earlier
generation and publisher. Read members at the configured path to verify the
custom output. Both production fixtures exercise this behavior in T3.2.
The T3.1 and T3.2 fixtures also load the generated module to check the entry's
bindings and parse the stylesheet to check the expected display declaration
on the fixture's CSS rule.

[AG-02.2 §4.7]: ../architecture/ag-02.2-plugin-owners.md#47-build-completion-and-endpoint-loss

On Linux with Vite 8.3.1, the [Q6 CLI fixture](../../packages/vite/test/agent-owner.test.mjs)
observes the same `SIGINT` termination with `agent: false` and with an attached
owner. A fresh `session.attach` reports `owner-unreachable` for the entries
left by the signaled owner. A replacement owner registers and cleans up on
normal close. The fixture stops any remaining CLI process and awaits its exit
before removing its temporary directory, including after a failed assertion.

## Compiler Project Service

`createProjectSession` is a programmatic compiler SDK, not a project discovery,
migration, install or benchmark CLI. Its public configuration accepts
`rootDir`, `definition`, `roots` and optional output/engine settings. The
revision workflow includes initialization, changes, validation, compilation,
generated artifacts, diagnostics, audit and lifecycle methods. Consult
`packages/compiler/types/index.d.ts` for the exact method and result types
before writing a custom integration.

The only packaged executable in the compiler manifest is `pms-build`, invoked
as `pms-build --config <build-config-module>`. It performs a one-shot compile
for that config shape. It is not an audit, migration planner, host dev server,
interactive diagnostic repairer or benchmark runner.

## Diagnostics

Compiler diagnostics use a structured schema with `code`, `severity`, `phase`,
`rule`, `message`, `source`, `context`, `expected`, candidate metadata, repair
metadata, affected region, coverage and revision. `autofix` is `null`. Use the
reported source and finite expected/candidate domain as repair authority.
`PmsError.diagnostics` exposes structured diagnostics; `formatDiagnostic`
renders a human-readable line. See [agent-repair](../agent-repair.md) for the
local repair loop.

Examples of current error codes include `PMS_UNKNOWN_TOKEN`,
`PMS_INVALID_TOKEN_CATEGORY`, `PMS_TOKEN_NOT_PUBLIC`, `PMS_FORBIDDEN_VALUE`,
`PMS_UNSUPPORTED_PROPERTY`, `PMS_UNSUPPORTED_PROPERTY_FORM`,
`PMS_UNKNOWN_CONDITION`, `PMS_INVALID_VARIANT_KEY`,
`PMS_INVALID_VARIANT_VALUE`, `PMS_INVALID_RECIPE_SLOT`,
`PMS_AMBIGUOUS_RECIPE_COMPOUND`, `PMS_UNKNOWN_PATTERN`,
`PMS_INVALID_PATTERN_PARAMETER`, `PMS_NON_STATIC_VALUE`,
`PMS_COVERAGE_GAP`, `PMS_ABI_MISMATCH` and `PMS_INVALID_PROPERTY_DOMAIN` (a
refused `propertyDomains` entry, phase `registry`). This list is not
exhaustive.

Browser targets (CE-01.1) add phase `targets` codes: `PMS_INVALID_TARGET_CONFIG`,
`PMS_INCOMPATIBLE_TARGET_ENGINE`, `PMS_TARGET_CAPABILITY_INCOMPATIBLE`,
`PMS_TARGET_CAPABILITY_UNKNOWN`, `PMS_TARGET_ENHANCEMENT_DEGRADED` (warning),
`PMS_TARGET_ENHANCEMENT_INEFFECTIVE` (info) and
`PMS_INVALID_ENHANCEMENT_POLICY`. Without a `targets` configuration the
default profile `pandamstyle:default@1` is resolved and its capability findings
are warnings (`context.enforcement: "advisory"`); with explicit `targets` a
required `incompatible` or `unknown` capability is an error and the revision
does not publish. In both modes the build report records each profile as
`passing` or `failing`. A design-system `enhancements` policy turns a covered
finding into a `PMS_TARGET_ENHANCEMENT_DEGRADED` warning. See
[browser targets](../architecture/ce-01.1-browser-targets.md).

## Generated artifacts

The compiler produces generated JavaScript, types, manifest, CSS and artifact
metadata for a revision. Generated design-system output imports the public
`@pandamstyle/core` entry at runtime. The generated module and its declarations
are compiler-owned; consumers MUST NOT modify them. Run the qualified host
build/dev path to validate them as one generation.
