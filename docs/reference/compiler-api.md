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
| `@pandamstyle/vite` | `pandamstyle(options)` Vite plugin. |
| `@pandamstyle/next` | `withPandamStyle(options)` Next config wrapper; package also exports `@pandamstyle/next/adapter`, `/loader`, and `/turbopack-loader`. |
| `@pandamstyle/rsbuild` | `pandamstyle(options)` Rsbuild plugin. |

Do not import package-private files or infer an export from an internal source
module. The consumer authoring API is the host-generated design-system module,
not direct calls to internal compiler functions.

On Linux, `startOwnerBridge({ session, host, grants, watchRoots })` advertises
an initialized session from the compiler SDK. The default grant is `consult`.
Pass absolute host watch roots to keep bridge files out of watched trees.
The call returns a promise with a synchronous `withdraw()` method. Withdrawal
removes the registration's files and prevents further advertisement. Accepted
connections can still use the session until the bridge closes. If startup was
withdrawn before acquiring a listener, the promise can resolve with reason
`withdrawn`. If it resolves with `started: true`, await the result's `close()`
before closing the session, even after withdrawal. Close attempts every bridge
release step before reporting a cleanup failure.

## Host option types

Vite and Rsbuild host options require a `definition` object or path and a
nonempty list of `roots`; each adapter owns project root. Next options also
require `roots`, `definition`, and an explicit backend (`webpack` or
`turbopack`). Turbopack requires a publication mode; `semantic-dev` applies
only to the qualified development command. See package type declarations and
[agent-install](../agent-install.md#qualified-hosts) for supported exact host
versions and launch behavior.

The adapters are not generic postcss plugins and do not establish support for
other frameworks or bundlers. Do not expose internal `ProjectConfig` options as
host-supported without confirming the adapter type and host contract.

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
`PMS_INVALID_TOKEN_CATEGORY`, `PMS_FORBIDDEN_VALUE`,
`PMS_UNSUPPORTED_PROPERTY`, `PMS_UNSUPPORTED_PROPERTY_FORM`,
`PMS_UNKNOWN_CONDITION`, `PMS_INVALID_VARIANT_KEY`,
`PMS_INVALID_VARIANT_VALUE`, `PMS_INVALID_RECIPE_SLOT`,
`PMS_AMBIGUOUS_RECIPE_COMPOUND`, `PMS_UNKNOWN_PATTERN`,
`PMS_INVALID_PATTERN_PARAMETER`, `PMS_NON_STATIC_VALUE`,
`PMS_COVERAGE_GAP`, `PMS_ABI_MISMATCH` and `PMS_INVALID_PROPERTY_DOMAIN` (a
refused `propertyDomains` entry, phase `registry`). This list is not
exhaustive.

Consumer lookups report `PMS_UNKNOWN_TOKEN` for both private and undeclared
token names. The protocol can offer discovery of the public token domain for
the property.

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

### Impact

`impact({ rev, entity, page? })` is a consult operation on the current,
validated Project Service revision. It uses the same public address or index
as `describe`. Its envelope carries the project, session, revision,
design-system ID and public discovery digest. `entityIndex`, `entityDigest`
and `origin` identify the `describe` record in that same snapshot. The digest
identifies the public projection. The revision is required even if that
projection stays identical after an authored value changes.

The `usage-sites` page reports compiler-resolved token calls, recipe calls,
theme accesses and pattern calls. Each dependency on the selected shared entity
has a project-relative `file`, a SHA-256 `sourceDigest` of the exact UTF-8 text
used by the compiler, and a half-open `region: { start, end }` in UTF-16 code
units of that text. A hoisted call has one authored site even if multiple
declarations consume it. A recipe call's site identifies use of the recipe
without predicting its runtime variant. Offset references preserve the entity
by index and the exact revision. An oversized record can be read with
`records.read` at its `usage-site` address.

`complete` means the direct compiler sites for a supported entity in the
analysed coverage are available. `partial` includes only the independently
analysed, mapped sites when files fail or evidence is missing. `unknown`
means the entity kind is untracked or analysis did not run. `limitations`
names the coverage gaps, and an empty page in `partial` or `unknown` does
not establish absence of usages. Private and absent entity addresses have the
same refusal. Impact performs no validation, live source reads or writes.

This scope excludes transitive effects through other definitions, local
declaration and composition use graphs, bundler reachability, runtime
selection, browser capability and application outcome. A consumer of the
facts must keep source and revision identities when attaching separate CSS,
rendered DOM or behavior evidence.

## Generated artifacts

The compiler produces generated JavaScript, types, manifest, CSS and artifact
metadata for a revision. Generated design-system output imports the public
`@pandamstyle/core` entry at runtime. The generated module and its declarations
are compiler-owned; consumers MUST NOT modify them. Run the qualified host
build/dev path to validate them as one generation.
