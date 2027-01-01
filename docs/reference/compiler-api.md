# Compiler and host API reference

This page lists the public API shape relevant to agents. Install and authoring
workflows are in [agent-install](../agent-install.md) and
[definition format](definition-format.md).

## Public package exports

The current package manifests define these public entry points:

| Package entry | Public exports / purpose |
| --- | --- |
| `@pandamstyle/core` | `ABI_VERSION`, `assertAbi`, `props`, `defineRecipeSelector`, `defineResponsiveRecipeSelector`, `PmsSelectionError`; public runtime types from `src/types.ts`. |
| `@pandamstyle/compiler` | `createProjectSession`, `PmsError`, `Codes`, diagnostic protocol constants. |
| `@pandamstyle/compiler/config` | `defineConfig`, `definePackage`, `token`, `patternStyles`, and their types. |
| `@pandamstyle/compiler/host` | `createHostBridge` and host bridge types; `createDefinitionLoader` and `watchPackages`, for a host that follows the files of its definition and of its [packages](packages.md); `sourceFormatRefusal`, for a host that loads a `.vue`, `.svelte`, `.astro`, `.mdx`, `.mts` or `.cts` file. It reads the text of that file alone, so it does not see [an import that the file hides](../agent-install.md#host-configuration-shapes). |
| `@pandamstyle/compiler/agent` | Host-only Node entry with `createApplicationCheckCollector`, `declareApplicationChecks`, `restoreInterruptedSource`, `startOwnerBridge`, and their types. |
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
session revision.

The candidate operations, `repair.simulate`, `extend.check` and `migration.plan`
run the compiler a second time in a worker that serves recorded bytes through
Node's loader hooks. That needs an owner on Node 22.15 or later in the 22.x
line, or on a 24.x or 26.x release. Each worker first proves that the hooks of
its Node version control what is loaded. If the hooks are absent or the proof
fails, the answer is `unsupported-capability: loader-hooks-unavailable`, and
nothing is written. The other operations run on each version that `engines`
allows.

The call returns a promise with a synchronous `withdraw()` method. Withdrawal
removes the registration's files and prevents further advertisement. Accepted
connections can still use the session until the bridge closes. If startup was
withdrawn before acquiring a listener, the promise can resolve with reason
`withdrawn`. If it resolves with `started: true`, await the result's `close()`
before closing the session, even after withdrawal. Close attempts every bridge
release step before reporting a cleanup failure.

### Long sessions

An owner serves one request of each connection at a time, in the order of
arrival. To cancel a request, abort the `signal` given to `dispatch`: the
connection stays, and the request gets its one answer, `cancelled` or the result
that it already had. An owner of an earlier release does not know the frame. It
finishes the request.

`session.status` returns `owner`, `validity` of the current revision,
`generationId` with the `publishedRevision` that published it, and the last
checked `candidate`. After a restart, `publishedRevision` is of the earlier
session. `hostFailure` is `null`, or [what the host did not serve](#host-failures).

What an owner retains for clients, by default:

| Retained | Bound | Lifetime |
| --- | --- | --- |
| Candidates | 4 for each owner | 10 minutes after the last transition |
| Records of `repair.simulate` and `extend.check` | 4 for each owner, together | 10 minutes, and only for their revision |
| Contexts for `since` | 64, and 1 MiB | the owner |
| Extension answers | 32 | the owner |
| Source receipt | 1 for each project, on disk | the next write |

`session.close` with `{ sessionId }` ends a standalone session that the same
workspace opened. It needs the grant `manage-session`, and a repeated call gives
the same answer. The session of a development server or of a build is
`denied-access: host-session`.

After a crash of the owner, attach again and repeat the same `repair.apply` or
`extend.apply`: the answer is the receipt of the first one, and nothing is
written twice. A revision of the earlier session is refused.

A source that changed on disk without `applyChanges` does not change the current
revision. `validate()` and the commit are then about the declared bytes. Declare
the change to get a revision that has it. The guide for an agent is
[agent-recover](../agent-recover.md).

### Application evidence

`createApplicationCheckCollector({ session, checks, authorize, executor })`
lets a host collect application evidence for an accepted snapshot. The host
supplies the declared checks, task authorization and executor. A collection
request selects a declared check and the exact revision. Retention for accepted
snapshots must be enabled on the session. The executor receives the accepted
bytes and reports observations for the check it performed. Measurements require
matching identities and a verdict for that check. `dom`, `accessibility` and
`behavior` checks can run without a browser, which the evidence states as a null
browser. `screenshot` and `visual-comparison` checks need one. An executor that
never settles keeps its collector busy; create another one after stopping its
work. The collector runs in the host process independently of bridge
registration. An agent has no access to it: on a Vite or Rsbuild development
server it uses [declared checks](#running-a-declared-check).
`declareApplicationChecks(checks)` reads such declarations and throws a
`TypeError` for one outside its form.

## Agent MCP server

`pandamstyle-agent-mcp` in `@pandamstyle/agent` serves the Model Context Protocol
on stdin and stdout. stdio is its only transport: it has no HTTP endpoint and no
network listener. It negotiates protocol versions 2024-10-07 to 2025-11-25
through the bundled `@modelcontextprotocol/sdk` 1.32.2.

**Launch options.** They are the CLI options that do not belong to one request:
`--project`, `--owner`, `--grant`, `--session-input`, `--rev session`,
`--check`, `--deadline-ms`, `--view` and `--max-response-bytes`. The
[CLI reference](agent-cli.md#options) defines their
values. They hold for the life of the server, and no tool argument, `_meta` key
or MCP request changes them.

- `--owner` is `attach` (the default), `standalone` or `none`. It applies to the
  operations bound to a session. Every other operation runs locally.
- The server always holds `consult`. `--grant` adds `mutate-sources` in any mode,
  `materialize-audit` with `attach` or `standalone`, `publish` with `standalone`, and
  `simulate`, `run-checks` or `extend-design-system` with `attach`. With `attach`, the owner also applies the
  grants of its own host.
- `--owner standalone` uses the host configuration, or the module that
  `--session-input` names. See the [owner modes](agent-cli.md#owner-modes).
  Each call opens a session, answers and closes it, one call at a time. A
  revision from one call is unknown to the next, so use `--rev session`: it
  replaces the `rev` of every call.
- A refused launch exits with status 20 and reads no message.

**Tools.** Names, descriptions, input schemas and effects come from
`protocol.operations`. The list holds the implemented operations that the launch
grants and the owner mode allow. With `none`, it holds no operation bound to a
session. With `standalone`, it leaves out the operations that need a validated
revision, except the audit steps when the launch has `--check`. It never holds
`session.open`, whose input names a configuration. A call to an operation outside
the list gets the refusal of an SDK without an owner: `planned`, `missing-grant`,
`unknown-operation` or `owner-absent`. The server contacts no owner for it.

**Calls.** `arguments` is the operation input. `_meta` accepts the frame fields
`pandamstyle/requestId`, `pandamstyle/view` and `pandamstyle/maxResponseBytes`;
every other key is ignored. The result holds one text item, the envelope line of
the CLI, and `isError` is true unless its outcome is `success`. A request that is
not a valid MCP message, such as `arguments` that is not an object, gets a
JSON-RPC error.

**End of a request.** Each call has its own connection or process, released
before its answer. `notifications/cancelled` closes the connection at once and
sends no answer. An operation that did not start does not run. One that started
can complete, as with the CLI: read the state again. A standalone process gets
five seconds to close its session, then it is killed. The end of input, a closed
output, `SIGINT` and `SIGTERM` do the same for every call and stop the server
with status 0. Status 26 reports that the server could not load or failed.

**Output.** stdout carries MCP messages only. stderr carries closed records,
one JSON line each, under the log name `pandamstyle-agent-mcp`, at most 64 and a final `log-truncated`. Two events are
its own: `launch-refused` and `message-rejected`. An operation input over 65,536
bytes is refused as `request-too-large`. A message over 524,288 bytes ends the
connection.

## Host option types

Vite and Rsbuild host options require a `definition` object or path and a
nonempty list of `roots`; each adapter owns project root. Next options also
require `roots`, `definition`, and an explicit backend (`webpack` or
`turbopack`). Turbopack requires a publication mode; `semantic-dev` applies
only to the qualified development command. See package type declarations and
[agent-install](../agent-install.md#qualified-hosts) for supported exact host
versions and launch behavior.

`useCSSLayers: true` is an optional field of every adapter. It writes each rule
inside a cascade layer, so a stylesheet of the project that uses no layer wins a
conflict. The default writes no layer. It is an application decision: do not set
it to make a diagnostic or a visual difference disappear.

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

### Failures of `pandamstyle-next`

A failure of the command is one JSON record, apart from the output of Next. Name
its file with `--record-file=<path>`: Next never writes there. The path is in the
project, and it is absent or holds an earlier record, which the command removes
before it starts. Any other file, a link, a directory and a path outside the
project are refused with status 40 and stay as they are. Without the option, or
when the file cannot be written, the record is one line on stderr. The command writes that line
before Next starts or after Next has closed.

```json form
{"schemaVersion":1,"kind":"pandamstyle-next-failure","command":"build","stage":"bootstrap","exitCode":41,"code":"PMS_UNSUPPORTED_FEATURE","diagnostics":[{"code":"PMS_UNSUPPORTED_FEATURE","rule":"next.host-contract","context":{"option":"output"}}]}
```

The example shows some fields of each diagnostic. `context` names the option or
the package at fault. Paths of the project are relative to it.

| Status | `stage` | Meaning |
| --- | --- | --- |
| 40 | `arguments` | The command does not support these arguments |
| 41 | `bootstrap` | Next is missing or not qualified, the command could not start, or the Next configuration was refused |
| 42 | `publication` | Next succeeded, and its build was not published |
| 43 | `cleanup` | The command could not release its resources |
| 0 | `cleanup` | As above, after a completed publication, which stays valid |

Any other status is the one of Next, and has no record.

The adapters are not generic postcss plugins and do not establish support for
other frameworks or bundlers. Do not expose internal `ProjectConfig` options as
host-supported without confirming the adapter type and host contract.

## Vite owner bridge

The Vite plugin registers its Project Service with the local owner bridge
during development and production builds. It defaults to `consult`.
Set `agent: false` to skip registration or use
`agent: { grants: ['consult', 'materialize-audit'] }` to allow audit writes.
Vite excludes the compiler's audit directory from its watcher.

The development servers of Vite and Rsbuild also accept `simulate`, and
`mutate-sources` together with `simulate`. With both, an agent can apply a
checked repair: see [applying a repair](#applying-a-repair). They accept
`run-checks` too: see [running a declared check](#running-a-declared-check). A build of the same
configuration serves `consult` and `materialize-audit` only, and refuses the
rest with `denied-access: missing-grant`. The Next adapters accept none of them.

When the development server of Vite fails to take a saved, added or removed file,
or to publish it, `session.status` gives a [`hostFailure`](#host-failures) with
the `reason` `refresh-failed`. The revision and its validity are then the ones of the last
files taken. A definition that does not load is such a failure. Until one loads, each
page has `PMS_INVALID_DEFINITION` with the cause and the file. An invalid page is
not such a failure: read its diagnostics. Correct the cause and save the file again: the field is
`null` after a refresh that leaves no file behind.

The reason `resync-failed` follows an error of the watcher itself. Events may be
lost: the field stays until a complete resync, so restart the server.

Vite's watcher reads the project in silence when the server starts, and its `ready`
event can come before the end of that scan. A file of a source root that is created,
moved, deleted or changed in that time gives no event, and neither does a definition
saved then. The adapter compares names and file times once
the watcher holds every directory and file of the source roots, and reads only the
files that differ. If the session does not hold their bytes and no event tells it
within a second, one full discovery takes the change: no second save is needed. A
request that fails for such a file does the same comparison at once. An event that
comes later for the same change makes no second revision. Files outside the source roots are not compared: save such
a file again if it changed while the server started. With `server.watch: null` Vite
watches nothing, and the adapter compares nothing.

After the start, Vite's watcher gives no event for a save of a file that comes less
than 50 ms after another save of the same file. For a source, the definition, its
modules and its files, the adapter sees that save all the same, and Vite takes it.
Another file keeps the text of its first save: save it again.

### Host failures

The development owners of Vite, Rsbuild and Next report in `hostFailure` of
`session.status` what they lost or did not serve. Its `code` is
`PMS_WATCHER_UNAVAILABLE`, its `rule` names the host (`vite.watcher-refresh`,
`rsbuild.compilation` or `next.compilation`), and `causeCode` is the code of the
cause or `null`. The served generation stays the last accepted one. The field is
`null` again when the host has served the state that it refused.

On Next, a refused change such as a new symbolic link, which is no source, is
`refresh-failed` only until the host has discovered and published the other
files again. No save is needed, so the state can last less than a second, and a
reader that polls can miss it. The served generation is then the one of a host
that starts on the same files.

| `reason` | Hosts | Meaning and repair |
| --- | --- | --- |
| `refresh-failed` | All | The host did not take a file, for example a definition that does not load. Correct it and save it again. |
| `resync-failed` | Vite, Next Turbopack | A watcher failed, so events may be lost. Restart the server. |
| `host-compilation` | Rsbuild, Next webpack | The revision is valid, but the bundler refused the compilation, for example for a package that is absent. Read the output of the bundler. |
| `mixed-host-revisions` | Rsbuild, Next webpack | The compilers of the host ended on different revisions. The host first starts the late ones again by itself. If the state stays, save a page or the definition again. |
| `superseded-host-compilation` | Rsbuild | A newer compilation replaced this one, and then died. Save the page again. |
| `publication` | Rsbuild, Next | The host could not publish the revision, or Next Turbopack could not give it to its loaders. Correct what `causeCode` names, such as the output directory, and save again. |
| `reload-transport` | Rsbuild | The revision is published, but the page was not told to reload. A later reload clears it. |

An invalid revision is no host failure: `check` gives its diagnostics. A
compilation that the next one replaces is not one either.

The owner appears after the host commits its session. Preview holds no owner,
and middleware mode waits for a request after server startup. A normally
completed build removes the owner.

`vite build --watch` keeps one session, and its owner, until the watch ends. Each
build reads all the sources and the definition again, also a source that no module
imports. A refused edit fails its build and leaves the output of the last accepted
one. The correction starts the next build. To watch several environments, set
`builder.sharedPlugins: true`: without it each environment has its own session,
and the second one is refused with `output-owned`.

An overlapping Vite or Rsbuild process for the same output receives
`output-owned` when its commit reaches lease acquisition. In Rsbuild dev, read
this result from the Rspack compilation failure. In Vite middleware mode, read
it from the first request that needs the session. The incumbent remains
attachable at its original revision. The rejected process can create and serve
a fresh attached session after the incumbent finishes and frees the output.

The runtime directory of the bridge must lie outside the trees that the host
watches. Rsbuild counts the directories of `dev.watchFiles` too. Otherwise the
reason is `runtime-dir-overlap`.

The host can continue without an owner if registration is refused. In that
case it logs one bounded JSON message with `pandamstyle: 'agent-bridge'`,
`started: false` and a machine-readable reason. A bridge close fault uses
`closed: false` and `reason: 'bridge-close-fault'`.

For the Vite and Rsbuild development servers on Linux, a fresh
`session.attach` reports `owner-absent` after a clean server close and
`owner-unreachable` after `SIGKILL` leaves the registration files behind. In both
cases the previous attachment reports `owner-closed`: start the server again and
attach.

For production builds on Linux with the default output directory, read
completion from the Vite or Rsbuild build result. Clean completion and clean
rejection both leave `session.attach` reporting `owner-absent`. After a killed
build, a surviving descriptor appears in `discover.owners` as unverified
advertising, and a fresh attach reports `owner-unreachable`. Use
`discover.artifacts` for generation and publisher provenance. An unchanged
build can reuse the previous publisher's generation, and a build that rejects
after publication can be the publisher. Read the generated design module and
`styles.css` to verify member readability.

`discover.artifacts` reads the default `.pandamstyle/` output and its state
record. A build with `outDir: 'generated'` leaves that observation at
`unknown` with reason `requires-config` if the default state is absent. If a
default build published earlier, discovery still reports that earlier
generation and publisher. Read members at the configured path to verify the
custom output.

## Compiler Project Service

`createProjectSession` is a programmatic compiler SDK, not a project discovery,
migration, install or benchmark CLI. Its public configuration accepts
`rootDir`, `definition`, `roots` and optional output/engine settings. The
paths of [fonts and images](property-values.md#files-addresses-and-host-variables) start from
the directory of `definitionFile`, else from `rootDir`; each host adapter gives it.
`designSystemFile` is a path in `outDir`, relative to it: one that leaves it, also through a link,
is refused with `PMS_INVALID_CONFIG`, reason `path-out-of-bounds`. The
revision workflow includes initialization, changes, validation, compilation,
generated artifacts, diagnostics, audit and lifecycle methods. Consult
`node_modules/@pandamstyle/compiler/types/index.d.ts` for the exact method and result types
before writing a custom integration.

`publication` is `output` (the default) or `none`, for the whole session. With `none`, the session
takes no lease and writes nothing, so it works beside the owner of `outDir`. It never reads the
published files. `readGeneratedArtifacts` and `readArtifact` give, from memory, the bytes that
`output` gives for the same sources. `compile`, `preparePublication`, `commitPrepared` and
`requestFullAudit` fail with `PMS_INVALID_REVISION`, reason `publication-disabled`, and
`startOwnerBridge` refuses the session. The Vite plugin uses it for
[component tests](component-tests.md#one-owner-for-one-output-directory).

### Task context

`context` takes `rev`, `task`, and
`budget`. Tasks can include consumer entities, files, regions and an
optional lexical objective. Use `query` to discover entity indexes and
`describe` to read complete entity records at the same revision. The
`summary` level returns the contracts of explicitly selected entities and
their enforced parents. The default `contract` level also returns up to eight
objective matches, system capabilities and verification steps. The
`examples` level adds declared guidance and structured examples.

The byte budget covers canonical record bytes and the separators between
records. The frame reports the effective byte and item limits and how many
essential items this response returns, withholds, or leaves on other pages.
Follow the canonical continuation for the next page and use the provided
`records.read` reference to recover a withheld item. Both handles bind to
one revision. Declared text stays in supporting records, and an unavailable
entity address resolves generically.

File and region selectors require an already validated revision. Names are
exact, project-relative paths from its covered pages. A `file-index` is the
zero-based rank of a page among those names sorted in JavaScript string order.
The generated module has no ordinal, and an index outside the list fails.
Regions use one-based inclusive lines and resolve at file grain. An inverted
range fails with `invalid-region`. Continuations sort and consolidate file
selectors and combine overlapping or adjacent ranges within a file. Unresolved
selectors remain as `none`.

At `contract` and `examples`, scoped files can select supporting contracts
through positive consumer-visible usage. The usage summary reports whether
analysis was available and how many selected files were observed. At
`examples`, convention items count observed neighbours in the same directory
and identify whether the selected file uses the entity. Usage of an
unobserved file is unknown. The item's entity index and revision can be
passed to `query.usages` for details.

On a validated revision, `context` includes `import` items at
`contract` and `examples` for covered files named by the task. Regions use
file-level evidence. An item carries the source SHA-256 and the compiler's
project-root-relative module name when the file imports the generated design
system. A file observed without such an import reports `not-imported`. Both
observed states include coverage graph edge counts. A file outside consumer
observation reports `unknown` with its source digest. Import items share the
context budgets and revision-bound continuation and `records.read` references.

The `import` and `convention` sections report `not-requested` when the level
excludes them. At a level that includes the section, a task without file or
region inputs returns `unavailable` with reason `no-file-input`. If analysis
cannot run for supplied selectors, the reason is `usage-unavailable`. With
analysis available, selectors that all miss yield a `listed` section with
zero items.

A task can also name `diagnostics` by their index in `check`. The `violation`
section holds those, and every error located in a file or a line range of the
task. Each item gives the index, the severity and the page position, and no code
or message: read the full record with `records.read`, address
`{ kind: 'diagnostic', index }`. Violations are essential and come first. When
they do not fit, `essential.state` is `split` and `next` says how to get the
rest. `summary.violations` counts the diagnostics located in page files over the
whole revision, and `inScope` those of the task. Diagnostics of the definition
are only in `check`. Without a validated revision, both report `not-validated`.

The page that ends a context gives its name in `summary.cursor`; earlier pages
give `null`. Send that cursor as `since`, with the current `rev`, once every page
and every withheld item of the context is received. The answer is then the list
`context-changes`, and `summary.delta` counts it. A change is `added`, `updated`,
`invalidated` (only its indexes moved) or `removed`. To apply a delta, drop each
held item named by a `base`, place each new `item` at its `index`, and fill the
free indexes with the remaining held items in order. `effect` is `references`,
`metadata` or `behaviour`; `none` means that the context is the same. It does not
report an edit of a token value, which no context contains.

The owner keeps the last 64 contexts of its session, within 1 MiB. When it does
not have the one that `since` names, `delta` is `fresh` with the reason
`base-unavailable`, and the answer is the whole context from its first item:
replace what you hold. A continuation of an older revision is refused with
`revision-mismatch`; ask again with the current `rev` and the same `since`.

The compiler package has no executable. To check and build a project without a
host from the command line, use `check` and `publish` of `@pandamstyle/agent`:
see [build without a host](agent-cli.md#build-without-a-host).

### Metadata of a definition

An optional `meta` object describes an entity for agents. It is
untrusted descriptive data: it never grants a property, value, token, recipe
selection, visibility or capability, and the compiler interprets none of its
text. Policy, the enforced declarations, CSS, the design module and its
embedded manifest are identical with or without it. The registry digest
remains stable.

The generated manifest file and the type-only export `PmsSemantics` carry the
same ordered public entries with declared metadata. Both are absent when no
public entry declares metadata. Their discovery digest covers every public
entity record and the property catalog digest. Private metadata is excluded
from consumer projections.

`meta` is accepted on the definition itself, on a token leaf (beside `value` or
`ref`), on a theme, on a condition in object form, on a recipe and on a
`propertyDomains` entry. Recipe children and compiler patterns are described
from their parent:

```js fragment:definition
recipes: {
  button: {
    variants: { tone: { neutral: {}, danger: {} } },
    meta: {
      description: 'The only clickable action surface.',
      examples: [{ select: { tone: 'danger' } }],
      variants: { tone: { values: { danger: { usage: ['Destructive actions.'] } } } },
    },
  },
},
meta: { patterns: { stack: { usage: ['Vertical rhythm between sections.'] } } },
```

Slots use `meta.slots.<slot>`; a variant axis uses
`meta.variants.<axis>.meta`. A `meta` key in a token group or as a category
name, or on a theme override leaf, is an error.

Each `meta` is closed; nothing has a default and absent fields stay absent.
Fields, by kind: `description` (one line, at most 512 bytes), `usage` and
`restrictions` (1–8 lines of at most 256 bytes), `terms` and `semanticRole`
(lowercase kebab identifiers), `relations` (`related`, `pairs-with`,
`alternative`, or `implemented-by` an application component
`{ component: { module, export } }`, which is declared and never checked),
`examples` (structured data compiled by the unchanged policy, with
`{ token: '<path>' }` for token references) and `deprecated`
(`{ reason?, replacement? }`, descriptive only; a replacement has the same kind
and, for tokens, the same category, and replacements are acyclic). References
use addresses such as `{ token }`, `{ recipe, slot }` or
`{ recipe, variant, value }`. Text must be NFC, single-line, without control,
bidirectional or invisible characters, and without surrounding space; the
compiler rejects it rather than rewrite it. One entity's own `meta` is at most
4,096 bytes and all metadata at most 1 MiB, in canonical JSON.

Metadata of a consumer-visible entity may not reference, exemplify or name
(in any text, term or literal, whatever its case or punctuation) a private
token or private recipe. Invalid metadata fails the build with
`PMS_INVALID_METADATA` and a `metadata.*` rule. Its diagnostics show a private
entity only as `{ kind, visibility: 'private', ordinal }`: the rank among the
private entities of that kind that declare `meta`, ordered by address.

### Entity records

`describe` accepts a revision and an entity selector,
either `{ kind: 'index', index }` or `{ kind: 'address', address }`. Recipes
include their children in the page. Integer selectors reach all public
entities and address components are limited to 256 serialized bytes. Read
withheld records through the returned `records.read` references. Missing and
private addresses give the same result. A failed design-system build exposes no
records.

An agent may reuse record content within a project when the system ID and
`identities.discovery` match. Continuations, entity indexes and record
references must use the exact current revision. Obtain fresh references after
every revision, including page-only changes.

The Project Service compares the effective definition after merging both update
routes. An exact typed version can keep the current design-system snapshot.
A separate compilation fingerprint excludes supported metadata occurrences.
When that fingerprint and the compilation configuration match, the compiler
revalidates metadata and examples and reuses the compiled rule objects. Page
changes in the same revision still follow normal source invalidation. An
unknown fingerprint or a failed build requires the full compilation path.

### Migrating from removed surfaces

These surfaces served a person or the tests of this repository. No alias stays.
A removed option is refused with `PMS_UNSUPPORTED_FEATURE`, and
`context.option` names it.

| Removed | Replacement |
| --- | --- |
| Vite page overlay and the event `pandamstyle:diagnostics` | `check` on the attached owner. |
| Vite event `pandamstyle:revision` | `session.status` for the revision, its validity and the generation; `check` for the fallback; `measurement.collect` for the compiler time. The page still receives `pandamstyle:css-update`. |
| Vite events `pandamstyle:transform` and `pandamstyle:performance` | A Vite plugin reads `meta.pandamstyle` (`revision`, `sourceDigest`) of the module. The host timings have no replacement. |
| `onDiagnostics` of `withPandamStyle` | `check` on the attached owner. |
| `pms-build --config <file>` (breaking) | `check` for the diagnostics and `publish` for the files, on Linux. See [the table of each case](agent-cli.md#build-without-a-host). On another system, call `createProjectSession`, then `validate`, `requestFullAudit` and `compile`. |
| `formatDiagnostic` | The fields of each diagnostic, in `PmsError.diagnostics` or `check`. |
| Engine options `debug`, `enableMinifiedKeys`, `enableLTRRTLComments`, `legacyDisableLayers`, `useLegacyClassnamesSort` | None. Remove them from `engineOptions`. |
| `propertyValidationMode: 'warn'` | `'throw'` to refuse a shorthand that the engine cannot expand, or `'silent'` (default) to drop it. |

`engineOptions` accepts `classNamePrefix`, `enableFontSizePxToRem`,
`enableLegacyValueFlipping`, `enableLogicalStylesPolyfill`,
`enableMediaQueryOrder`, `maxRelayDepth`, `propertyValidationMode` and
`styleResolution`. `createProjectSession` and `applyChanges` refuse any other
name (`context.reason` is `removed` or `unknown`) and any other value
(`invalid-value`), with the rule `project.engine-options`. A `classNamePrefix` is
a letter or `_`, then letters, digits, `_` or `-`. A `maxRelayDepth` is an
integer, 0 or more. Their refusal gives this form in `context.acceptedForm`.

`maxRelayDepth` is the number of modules that the compiler follows after the imported one,
to find a helper that other modules export again, also as `ds.create` after
`export * as ds`. The default is 16. An import of a helper
that is farther away is refused, `PMS_COVERAGE_GAP`, rule `coverage.relay-depth`. The message
names the chain and the lowest number that can be enough. Import from a nearer module, or raise the
option.

Leave `enableMediaQueryOrder` out. Its default is `false`. With `true`, a `@media`
nested in a container or in another `@media` excludes the ones after it, also those
of another property (#515).

## Diagnostics

Compiler diagnostics use a structured schema with `code`, `severity`, `phase`,
`rule`, `message`, `source`, `context`, `expected`, candidate metadata, repair
metadata, affected region, coverage and revision. `autofix` is `null`. Use the
reported source and finite expected/candidate domain as repair authority.
`PmsError.diagnostics` exposes structured diagnostics. See
[agent-repair](../agent-repair.md) for the local repair loop.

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

`PMS_MIXED_WIDTH_UNITS` is a warning. Two conditions on one property have a width in
`px` and one in `rem` or `em`; see
[the order of conditions](property-values.md#order-of-conditions). Each pair of
queries is reported once for a revision, at the first style that uses it, or for the
recipe or token of the definition. `context.winner` is the condition that wins.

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
finding into a `PMS_TARGET_ENHANCEMENT_DEGRADED` warning.

An outcome comes from the public data of browser support, not from a run of that browser.
The output is qualified in Chrome, Firefox, Electron 44.7 on Linux and the Linux build of WebKit
only, which is not Safari. For Safari, iOS, Edge and Android, look at the page there before you say
that it works.

### Expected errors of the SDK

A method of the SDK rejects an expected failure with a `PmsError`. Read
`error.diagnostics`: the first entry has the `code`, the `rule` and a `context` with
a closed `reason`. Do not test the class of an error from another entry point, or
its message.

| Code | Rule | `context` |
| --- | --- | --- |
| `PMS_INVALID_CONFIG` | `sdk.configuration` | `field`, and `index` or `admitted`. Reasons: `malformed`, `path-out-of-bounds`, `identity-change`, `unknown-value`, `incompatible-values` |
| `PMS_UNSUPPORTED_FEATURE` | `project.engine-options` | `field` is `engineOptions`, `option`, and `admitted`. Reasons: `removed`, `unknown`, `invalid-value`, `not-an-object`. One diagnostic for each option |
| `PMS_INVALID_REQUEST` | `sdk.request` | `operation`, `field`, and `index` or `admitted`. Reasons: `malformed`, `path-out-of-bounds`, `path-not-listed`, `duplicate-path`, `unknown-value` |
| `PMS_INVALID_OUTPUT` | `publication.output` | Reasons: `invalid-journal`, `not-a-directory`, `artifact-replaces-directory`, `staged-output-changed`, and `filesystem` with `filesystemCode` |

The refused value is never repeated, because it can be a path. A refused
`applyChanges()` opens no revision, so the caller keeps the one it has.
After a failed `initialize()`, the session is closed and every later call rejects
with the diagnostics of that failure.

An error without `diagnostics` is a fault of the compiler or of the host.

#### Migration from alpha 1

- `createProjectSession`, `createHostBridge`, `applyChanges`, `readArtifact`,
  `readAcceptedArtifact` and `pinAcceptedSnapshot` threw a `TypeError` for a wrong
  argument. They now throw a `PmsError` with one of the codes above. Replace
  `instanceof TypeError` with a test of `error.diagnostics?.[0].code`.
- An unknown `auditPolicy`, a damaged publication journal and an unusable output
  directory were plain or system errors. They now have a code. The `code` of the
  system error is `context.filesystemCode`.
- After a failed `initialize()`, later calls no longer answer `PMS_SESSION_CLOSED`.
- An agent that opens a session on an unusable output gets
  `constraint-violation: validation-errors` with `PMS_INVALID_OUTPUT`, in place of
  `internal-error: unclassified`. A `config-invalid` refusal of the session has a
  `cause` with the `code`, `rule`, `reason` and `field`.
- A syntax that Babel refuses was `PMS_SESSION_INTERNAL` with a code frame. It is now
  `PMS_COVERAGE_GAP`, rule `coverage.source-syntax`, with a file, a line and a column.
- `compile()` gave the file of a refused import only in `source.label`, as an absolute
  path. Read `source.file`, `source.line` and `source.column`: the path is in the
  project, as for `check`.
- The Vite host logged a failed watcher refresh as a text with a stack. It is now
  [`hostFailure`](#host-failures) of `session.status`, and one line of JSON in the log.
- `pandamstyle-next` exited with status 1 and a sentence. It now has
  [a record and distinct statuses](#failures-of-pandamstyle-next).
- The refusals of `withPandamStyle` are `PmsError`s. They keep their `code` property.

### Property policy and CSS capabilities

`describe` with an address `{ property: "<authoring key>" }` returns the
effective policy of an admitted property, including its finite values and
token categories. Numeric tokens must also fit the property in every theme.
`origin.entity` is `definition` for a declared override and
`compiler` for a default, whose record also has the canonical `css` spelling.
A default is not a declared entity: its `entityIndex` is at or above
`entitiesTotal`, and `query` and `impact` do not list it.

`check` keeps three answers apart for a refused property or token:

- `compiler-capability`: the property is outside the compiler profile. The fix is
  `requires-compiler-capability`.
- `composition`: the source uses a refused form, such as a composite property, or
  a property that needs a runtime.
- `project-vocabulary`: the property admits token categories and none has a public
  token. The fix is `empty-domain` and the next step `request-extension`. A token
  on a property that admits no category is not such a gap.

A system resource used as a property leads to discovery. A declaration's
candidate list includes only public tokens that pass its property policy.
`query` uses that policy for its property filter and can show why a numeric
token is incompatible. `context` gives a violation index for reading the full
diagnostic and its reason.

Container style queries are allowed in condition text. Custom property
declarations are compiler-owned.

`css.capabilities({ rev, feature?, page? })` is a consult operation on the
current, validated revision. It pages the browser-target facts of all the CSS
that the revision emits, also when these facts made the validation fail.
`feature` selects the rows of one exact key, such as
`property:user-select/prefix-alias` or the `context.feature` of a target
diagnostic. Offset continuations keep the selector, and `records.read` uses the
`css-capability` address.

- `evaluation: "not-evaluated"`: validation stopped before target evaluation.
- `evaluation: "not-observed"`: evaluation ran and no row has the selected key.
- `evaluation: "evaluated"`: read the state, reason and basis of each engine.

`limitations` always holds `definition-origin-not-reported`: a row says that the
revision emits a feature, never which definition does or whether consumers can
see that definition. The rows are the table that `check` diagnoses and that the
build report counts, with the same `factsDigest`; `targetRequirements` in
`manifest.json` lists the required rows of the design system. These answers stay
the same when a definition changes from private to public, so no comparison
between them tells its visibility. The published stylesheet is outside that
statement: it holds the rules of private definitions, unnamed, and a class that
neither the generated module nor a page carries can be attributed to them.
`resolutionDigest` identifies the resolved target profiles and pinned data,
`compatDataVersion` the bundled BCD release, and `enforcement` separates
declared targets from the advisory default.

A `native` property says nothing about each of its keywords or forms.
`transformed-with-proof` requires the emitted pair and a qualified entry of the
transform table. `equivalent-fallback` can record reviewed platform
inapplicability. An optional enhancement permits degradation while its engines
stay `incompatible` or `unknown`; its author note is not served. `owners` counts
owners by role: use diagnostics, `query.usages` or `impact` for locations. These
facts attest no publication, host CSS, rendering or interaction.

### Impact

`impact({ rev, entity, scope?, page? })` is a consult operation on the current,
validated Project Service revision. It uses the same public address or index
as `describe`. Its envelope carries the project, session, revision,
design-system ID and public discovery digest. `entityIndex`, `entityDigest`
and `origin` identify the `describe` record in that same snapshot. The digest
identifies the public projection. The revision is required even if that
projection stays identical after an authored value changes.

`scope: "direct-compiler-sites"` is the default. Its `usage-sites` page
reports compiler-resolved token calls, recipe calls,
theme accesses and pattern calls. Each dependency on the selected shared entity
has a project-relative `file`, a SHA-256 `sourceDigest` of the exact UTF-8 text
used by the compiler, and a half-open `region: { start, end }` in UTF-16 code
units of that text. A hoisted call has one authored site even if multiple
declarations consume it. A recipe call's site identifies use of the recipe
without predicting its runtime variant. Offset references preserve the entity
by index and the exact revision. An oversized record can be read with
`records.read` at its `usage-site` address.

`complete` means the direct compiler sites for a supported entity in the
analysed coverage are available, and that no analysed file holds an unresolved
reference that could reach the entity. `partial` includes only the independently
analysed, mapped sites when files fail or evidence is missing. `unknown`
means the entity kind is untracked or analysis did not run. `limitations`
names the coverage gaps, and an empty page in `partial` or `unknown` does
not establish absence of usages. Private and absent entity addresses have the
same refusal. A file that references an entity outside the consumer projection
is reported exactly like a file that failed analysis, as in `query.usages`: it
contributes no site and adds `failed-files`. Impact performs no validation, live source reads or writes.

`unresolved-references` means that an analysed file refers to a design-system
binding in a form the compiler accepts without resolving it to an entity. Such
a file can still validate after the entity is deleted, and the application then
fails at run time. The page is `partial`, lists no site for that
reference, and an empty one does not show that the entity is unused: search the
sources for `recipes`, `themes`, `patterns`, `token` or `manifest` before you
delete or rename it. The forms include destructuring (`const { button } = recipes`), a
computed name (`recipes[name]`), an optional call (`recipes.button?.()`), any
use as a value (`Object.values(themes)`, `list.map(token)`), an export of the
imported binding (`export { themes }`), an alias the compiler does not follow,
a value read of the generated `manifest` (`manifest.recipes.button`,
`ds.manifest`), and a literal `import()` or `require()` of the generated module
or a relay of it.

A relay whose export set the compiler cannot complete is another form. Its
`export *` leads to a package, back to the relay itself, or through more modules
than the compiler follows (16 below the imported one, the generated module
included). A name it may forward is then not resolved: `r.recipes.button()`
after `import * as r from './relay'` is such a reference. So is an import by
name through a chain of re-exports that is too long. That chain adds the
limitation even if it leads to no design system, because the compiler does not
read its end.

The limitation applies to the entity kinds that the reference can reach: a
destructured `recipes` limits every recipe and no token. A destructured
namespace and a dynamically loaded module limit each kind they expose, an
incomplete relay each kind it may forward, and the manifest every kind. Direct
calls, `const` aliases with resolved uses, `export { recipes } from`, and
references erased with the types add no limitation. Write
`recipes.button(...)`, `themes.dark`, `patterns.stack(...)` and `token('...')`
directly to keep the page `complete`. `query.usages` does not report this
limitation, so its `unused` state is not proof of absence either.

A module loaded through a renamed or optional `require`, `createRequire`,
`module.require` or `import.meta.glob`, or by code in a direct `eval`, is
outside the coverage graph, and impact does not report it.

This scope excludes transitive effects through other definitions, local
declaration and composition use graphs, bundler reachability, runtime
selection, browser capability and application outcome. A consumer of the
facts must keep source and revision identities when attaching separate CSS,
rendered DOM or behavior evidence.

#### Shared-definition scope

With `scope: "shared-definition"`, the `shared-definition-impact` page adds the
public definitions that a change of the entity can reach, then their usage
sites. It follows token aliases, the base values and remaps that a theme
resolves in its own context, named theme inheritance, and the token references
accepted in every compiled branch of a recipe. A token that a theme, or a theme
it extends, resolves to a reached token is reached too, with its recipes and
sites: they take the new value under that theme. Aliases of such a token keep
its base value and are not reached through it.

A definition record is `{ kind: "definition", via, from }`. `via` is the reached
definition, `from` the public definition that it reads on one path from the
queried entity. A usage record is `{ kind: "usage-site", via }` with the source
fields above. Each identity is `{ entityIndex, entityDigest }`, as in `describe`
for the same revision. Definition records come first and exist even when no
module uses the definition. One source region can appear for several
definitions. Continuations keep the scope and the revision, and `records.read`
uses the `impact-record` address.

This scope is never `complete`. Every answer lists the dependencies that the
graph does not follow, whether or not the project has one:

- `conditions-not-followed` and `property-domains-not-followed`: definitions
  that use a condition or a property domain;
- `css-cascade-not-followed`: a base variable read under a theme that does not
  override it;
- `local-composition-not-followed`: uses of a local `create()` result;
- `bundler-not-followed` and `runtime-selection-not-followed`: modules that the
  bundle keeps, and the variant or theme that the application selects;
- `non-consumer-definitions-not-followed`: a path that crosses a definition
  outside the consumer projection stops there.

The coverage limitations above apply to every kind that the graph reaches. An
absent record is therefore never proof that a change has no effect. A definition
outside the consumer projection changes no record, count or limitation.

### Repair proposals

`repair.propose` and `repair.simulate` are agent operations. An owner serves the
first one under `consult` and the second one under `simulate`. Neither writes a
source. The caller makes the edit itself and checks the new revision, or sends
the record of the simulation to [`repair.apply`](#applying-a-repair).

`repair.propose` takes the validated current revision and the indexes of up to
64 diagnostics. It answers one entry for each of them. A `status` other than
`proposed` comes with a closed `reason` and `next` steps, and offers no edit.

| `status`      | Meaning                                                                |
| ------------- | ---------------------------------------------------------------------- |
| `proposed`    | The entry lists edits that the caller can choose from.                 |
| `ambiguous`   | The compiler cannot tell which cause applies. `cause` lists them.      |
| `unsupported` | The compiler has no edit for this diagnostic. `reason` says why.       |
| `consequence` | Another diagnostic causes this one. No diagnostic reports a cause yet. |

These classes of a page are proposed. The kind is the `choice.kind` of each
alternative.

| Kind                | Diagnostic                                                                                        | Edited text                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `variant-value`     | An invalid value in a recipe call                                                                 | The string literal                                                                             |
| `condition-key`     | An unknown condition in `create()` or in a pattern                                                | The key. A block keeps its `_`, a value map has none. A name that is no identifier gets quotes |
| `declaration-value` | A literal outside the listed values of a property                                                 | The literal, also before `as const`                                                            |
| `pattern-argument`  | A literal outside the values of a pattern parameter                                               | The literal, also before `as const`                                                            |
| `token-path`        | An unknown token or one of another category, in a `token()` call of a declaration or of a pattern | The path literal. The call and its import stay                                                 |
| `slot-name`         | An undeclared slot, in an argument of `props()`                                                   | The member name                                                                                |

The call (`create()`, the pattern, the recipe, or `props()` for a slot) must be
the whole initial value of a top-level `const` or `let`, as in
`const a = r.button({ variant: 'bad' })`. In any other place, such as a function,
JSX or a conditional expression, the entry is `unsupported: no-safe-anchor`.

The compiler records the edited node when it raises the diagnostic, and only when
the call itself holds it. A value behind a constant, a spread, a computed key, a
cast other than `as const` or a local alias of `token` has no such record. Its
entry is `unsupported: fix-is-placeholder`. The same reason applies to a literal
where a token is required, because the edit also needs an import and a call, and
to a forbidden import: the compiler validates no removal of an import.

The alternatives are the values that the diagnostic attests, at most 8 of them.
The validators of that place accept each one. `alternatives.total` and
`truncated` describe the complete list. Each alternative has an `alternativeId`,
the exact `edits` of `source.path` in UTF-16 offsets, and a `changeHash`.
`decision` is `caller`: the compiler never prefers one value, and two tokens with
one declared value are two choices. When no entry is `proposed`, the outcome is
`constraint-violation: no-applicable-repair`, with the entries.

`repair.simulate` takes `rev`, `selection: { diagnostic, alternativeId }` and the
`changeHash` of that alternative. It checks the edit as an isolated candidate
and discards the candidate. The result has these fields:

- `verdict` is the verdict of the edited project.
- `effects` gives the state of the target, counts the other diagnostics by state
  and lists up to 8 records that the check revealed or introduced.
- `proposalId` names the record that the owner keeps, or is `null`. The owner
  keeps one only when the evidence is complete, the target is `resolved` and the
  comparison leaves nothing ambiguous. Another file can still have errors: the
  outcome is then `constraint-violation: candidate-invalid`, and `proposalId` is
  set. Two errors in one file hide each other's proof, so neither repair is kept
  alone. The target is then `unknown` and `next` is `edit-source`: no other
  alternative can show more, and the caller corrects both errors in its source.
- `notEstablished` lists what the check does not prove, such as visual intent.
- `next` says what to do: `apply-proposal` when this capability and this host can
  apply the record, and `edit-source` when they cannot.

The record belongs to the binding that asked for it. It ends when the revision
advances, after the idle limit or with the binding. No operation reads it, and
no digest of it is served. An edit that already failed for the same cause and
the same inputs is refused with `repair-attempt-repeated`, without a new check.

The optional `scope` of both operations is a list of up to 8 source paths. It
only narrows: a diagnostic outside it is refused with `out-of-scope`.

A candidate cannot change a file that the design-system definition comes from.

### Applying a repair

`repair.apply` writes the edit that `repair.simulate` checked. Only the
development servers of Vite and Rsbuild serve it, when the project names the
grants in its configuration:

```js fragment:host
pandamstyle({
  agent: { grants: ['consult', 'simulate', 'mutate-sources'] },
});
```

The input is `rev`, `proposalId` and an optional `scope`. The owner takes the
edit from its own record, so a request carries no text and no digest. Before it
writes, it compares the revision, every source, the compiler and what the check
read. The files must be inside the source roots and at most 8. Then the server
takes the new revision, validates it and publishes it, as for a saved file. An
invalid revision publishes nothing, and the last valid generation stays.

| Field         | Content                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------- |
| `state`       | `applied`, `not-applied` or `interrupted`: what the sources held when the write ended.        |
| `files`       | Each path with `written`, `not-written`, `changed` (other content is there) or `missing`.     |
| `revision`    | The new revision, or `null`.                                                                  |
| `verdict`     | `{ ok }` for that revision, or `null`.                                                        |
| `publication` | `status`: `published`, `not-published` or `not-observed`, and the `generationId`.             |
| `previous`    | The state of an earlier transaction that a crash cut. Set with `recovery-required` only.      |
| `next`        | What to do.                                                                                   |

The outcome is `success` only when the new revision is valid and published. Each
refusal has a closed `reason`:

| Reason                                                  | Next step                      | Meaning                                                                                    |
| ------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| `revision-mismatch`, `base-diverged`                    | `refresh-diagnostics`          | The revision or a source changed since the check. Nothing was written.                     |
| `unknown-candidate`                                     | `propose-again`                | The record expired, or belongs to another session or binding.                              |
| `out-of-scope`, `outside-source-roots`                  | `widen-scope`, `edit-source`   | The edit is outside the scope of the request, or outside the source roots.                 |
| `candidate-invalid`                                     | `propose-again`                | The simulation left another file with an error.                                            |
| `conflict`                                              | `refresh-diagnostics`          | A file changed during the write. Its content stayed, and nothing else was written.         |
| `interrupted`                                           | `review-files`                 | Only `migration.apply`: some files were written, others not. `files` says which.           |
| `revision-invalid`                                      | `inspect-diagnostic`           | The edit is on disk and the new revision has an error.                                     |
| `not-published`                                         | `inspect-host`                 | The revision is valid, but the compilation of the host failed.                             |
| `publication-not-observed`                              | `check-revision`               | The edit is on disk. The owner did not see the end of the publication.                     |
| `recovery-required`                                     | `review-files`                 | `previous` tells what an earlier write left. Send the request again to go on.              |
| `journal-invalid`                                       | `remove-source-journal`        | See below.                                                                                 |
| `writer-busy`, `host-unavailable`, `source-store-timeout`, `source-store-failed` | `retry-later` or `review-files` | The store or the host could not serve the request. `state` says whether a write could have started. |

The record of an operation in the packed operation reference and in
`protocol.operations` has every refusal that the operation can raise, and no
other. The operations of candidates, repairs, extensions and migrations differ.

A repeated request has the same receipt and writes nothing, also after a later
edit of the file. The store keeps one receipt: the next applied repair replaces
it.

**Edits of other programs.** No editor has to cooperate. The owner renames the
file away before it looks at it, and gives the new file its name only if the name
is still free. A save made before, between or after these steps therefore stays,
and the answer is `conflict`. For that moment the path does not exist. One case
stays open: a program that keeps the file open across the replacement, and
writes later, writes into the removed file. A file with a second hard link, a
symbolic link, a file on another filesystem than the output directory, or a
project on a filesystem without hard links (such as exFAT) is refused with
`unsupported-source-edit`.

**Recovery.** The transaction is not atomic across files, and it does not promise
durability after a power loss. It has a journal in
`.<output directory>.pms-source/`, next to the output directory. With the default
output that is `..pandamstyle.pms-source/`. Do not commit it. It holds paths,
digests and identities, and no source text. When the process dies during a
write, the next development server puts back a file that lost its name, records
what each path holds, and logs one JSON line with `pandamstyle: 'agent-repair'`.
It puts the definition back before it loads it. When another text took the name
before that start, the file is kept in the same directory as `kept-<id>`: compare
the two, then delete it. It completes and undoes nothing. The same `proposalId`
then answers with that state, from any later session.

A journal that cannot be read, or that was written for another project
directory, blocks `repair.apply` with `journal-invalid`. To free it, stop the
server, look at the sources, and delete the directory. If it has a file named
`held`, that is a source that lost its name during a write: put it back first.

### Extending the design system

An agent that misses a word asks for it with `extend.request`, under `consult`.
Another agent answers with `extend.propose`, `extend.check` and `extend.apply`.
Only the development servers of Vite and Rsbuild serve the last two, when
`definition` is the path of a module inside the project root and the project
names the grants:

```js fragment:host
pandamstyle({
  definition: './design.config.js',
  agent: {
    grants: ['consult', 'simulate', 'mutate-sources', 'extend-design-system'],
  },
});
```

The host refuses `extend-design-system` without the two grants before it. A
build serves none of the three. The owner gives its grants to each local process
that attaches, so enable them only for a server where every agent may edit the
definition, or start the MCP server of the other agents without `--grant`.

| Operation        | Grants                                   | Input                                                       |
| ---------------- | ---------------------------------------- | ----------------------------------------------------------- |
| `extend.request` | `consult`                                | `rev`, `request`                                            |
| `extend.propose` | `extend-design-system`                   | `rev`, `request`, `requestDigest`, `unresolvedReason`       |
| `extend.check`   | `extend-design-system`, `simulate`       | `rev`, `request`, `requestDigest`, `proposalDigest`, `edit` |
| `extend.apply`   | `extend-design-system`, `mutate-sources` | `rev`, `checkId`                                            |
| `extend.result`  | `consult`                                | `requestDigest`, optional `page`                            |

**The check.** `edit` has the `path` of the definition, its `expectedSha256`,
and `edits`: ranges of the current text in UTF-16 units, each with its new
`text`. One string holds at most 4096 bytes. The check runs in the isolated
worker of a candidate, with the new definition and every page. It changes
nothing. The answer has the linked digests, the base revision, the digests of
the file before and after, and:

| Field         | Content                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| `checkId`     | The name of the check for `extend.apply`, or `null` when it is refused.                                       |
| `verdict`     | `{ ok }` for the whole project.                                                                               |
| `diagnostics` | The number, and the first 8 as code, rule, severity, file and line.                                           |
| `vocabulary`  | `same` or `changed`, with the numbers of added, changed and removed public entries. `null` if none was built. |
| `page`        | The entries, removed ones first. `usages` has the sites of the pages that use a changed or removed entry.     |

The delta has public entries only. `changed` says that the public record or the
declaration of a token or recipe differs, and shows no value. When only private
entries change, `vocabulary.status` is `same`.

**A definition is read, not run.** The worker accepts a module that is plain
data: `import { token } from '@pandamstyle/compiler/config'`, top-level `const`,
and one default export. Values are literals, templates, objects, arrays, spreads
of them, `token('...')` and the names of earlier constants. An
`import name from '...'` can only give an entry of `packages`: the server has loaded
it, and an edit cannot add one, used or not. Anything else is
refused with `definition-not-static`, also when it was there before. The value
of the current file must equal the definition that the server has loaded, or the
check is refused with `definition-differs`. The hosts load a definition again
when this one file changes, so it is the only file that an extension can edit.

**The apply** writes the checked edit with the store, the journal and the
recovery of [`repair.apply`](#applying-a-repair), and has its fields and
reasons. It adds the linked digests, the base revision, the file and
`vocabulary`. After a restart of the server these are `null`. The server then
loads the definition, validates the new revision and publishes it. A repeated
request has the same receipt and writes nothing.

**The result.** `extend.result` gives `status`, `reason`, `reviewReason`,
`alternatives`, the proposal digest, the revisions, `verdict`, `publication` and
the vocabulary with its `page`. It never has the check id, the path or a digest
of the definition, because that digest covers private values.

| `status`                     | Meaning                                                                   |
| ---------------------------- | ------------------------------------------------------------------------- |
| `unresolved`                 | The request needs a decision. `reason` and `alternatives` say about what. |
| `proposed`, `check-refused`  | No valid edit yet.                                                        |
| `checked`                    | A valid edit waits for `extend.apply`.                                    |
| `applied`                    | It is in the definition. `reason` is set when it was not published.       |
| `not-applied`, `interrupted` | The write met another change, or was cut.                                 |
| `stale`                      | The revision moved before the apply. Send `extend.request` again.         |

The owner keeps the last 32 requests in memory, and a valid check for 10 minutes
or until the revision moves. An unknown digest is `unknown-request`.

| Reason                                                      | Meaning                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `extension-request-mismatch`, `extension-proposal-mismatch` | A digest does not belong to this request at this revision.                      |
| `unknown-proposal`                                          | `extend.propose` did not run for this digest, or the owner forgot it.           |
| `request-unresolved`                                        | The request, or its reviewer, left it open.                                     |
| `definition-unavailable`                                    | The host has no definition file inside the project root.                        |
| `not-definition-file`                                       | `edit.path` is another file.                                                    |
| `definition-not-static`                                     | The module is not plain data, before or after the edit.                         |
| `definition-differs`                                        | The file is not the loaded definition. After an apply: the host loaded another. |
| `candidate-invalid`                                         | The definition or a page is not valid with the edit. See `diagnostics`.         |
| `target-not-declared`                                       | The edit does not add the requested public entry.                               |
| `revision-mismatch`, `base-diverged`                        | The revision or a file changed. Send the request again.                         |

### Running a declared check

`checks.run` runs one application check that the project declares, on the current
revision. `checks.list` gives the declared IDs and kinds. Only the development
servers of Vite and Rsbuild serve them, when the project adds `run-checks`:

```js fragment:host
pandamstyle({
  agent: {
    grants: ['consult', 'run-checks'],
    checks: [
      {
        id: 'press',
        kind: 'behavior',
        command: ['node', 'checks/press.mjs'],
        inputs: ['checks', 'index.html'],
        timeoutMs: 20000,
        env: ['HOME'],
      },
    ],
    onCheckEvidence: ({ checkId, evidence, assessment }) => {},
  },
});
```

No shell reads `command`. The program runs in the project root as the user of the
server, with `PATH` and the variables that `env` names. It is not a sandbox.
`inputs` are the files and directories inside the project that the result depends
on, in addition to the PandamStyle sources. `timeoutMs` is 30000 by default and
120000 at most.

The program writes one JSON object to the path in `PANDAMSTYLE_CHECK_REPORT`:

```json check-report
{
  "status": "completed",
  "verdict": "pass",
  "limitations": [],
  "browser": { "product": "Chrome", "version": "1.2.3" }
}
```

`browser` is `null` when the check used none. `screenshot` and
`visual-comparison` need one. A `screenshot` check also writes its bytes to the
path in `PANDAMSTYLE_CHECK_ARTIFACT`. An exit code without a report gives no
verdict.

The agent sends `rev` and `checkId`. The envelope is a `success` only for the
verdict `pass`, which needs a completed report, exit code 0 and the same inputs,
revision and environment before and after the run. The result has `status`,
`reason`, `kind`, `verdict`, `freshness`, `exitCode`, `identities`, the sizes of
the `outputs` and `next`. It has no output and no text of the tool: these go to
`onCheckEvidence`, on the side of the project. A verdict covers its kind only.
The record of `checks.run` in the packed operation reference has the closed
reasons.

An owner runs one check at a time. The deadline, a closed connection and the
close of the server end the program and its children.

### Migrating and measuring

`migration.plan` checks a batch of edits and gaps that the agent wrote, and
`migration.apply` writes it, once, with the fields, the reasons and the recovery of
[`repair.apply`](#applying-a-repair). The answer of `migration.apply` starts with
`planId`, and a batch holds up to 32 files.

| Operation             | Grant            | Input                                                       |
| --------------------- | ---------------- | ----------------------------------------------------------- |
| `migration.plan`      | `simulate`       | `rev`, `fromVersion`, `toVersion`, `scope`, `changes`, `gaps` |
| `migration.apply`     | `mutate-sources` | `planId`, `planDigest`, `scope`                             |
| `measurement.collect` | `consult`        | `rev`, `metrics`                                            |

`measurement.collect` runs nothing. Each value has its unit, its source and its
revision, or is `unmeasured` with a reason:

| Metric          | Values                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------- |
| `compiler-cost` | Microseconds of the analysis, and from the accepted revision to its diagnostics and publication |
| `tool-cost`     | Microseconds of the declared checks that ran on this revision                                |
| `artifact-size` | Bytes of the stylesheet and of the modules in the last publication                           |
| `diagnostics`   | Errors and warnings of this revision                                                         |
| `gaps`          | Declarations and files that the last migration plan left in the old styling                  |

`application` is apart from these. It has the verdicts that `checks.run` gave for
this revision and the current generation, and stays `unmeasured` without one: a
valid compilation is no evidence about the application.

The [agent contract](../agent-migration.md#machine-workflow) has the sequence.
Each workflow is also data: see
[selecting a record](agent-cli.md#selecting-a-record).

## Generated artifacts

The compiler produces generated JavaScript, types, manifest, CSS and artifact
metadata for a revision. Generated design-system output imports the public
`@pandamstyle/core` entry at runtime. The generated module and its declarations
are compiler-owned; consumers MUST NOT modify them. Run the qualified host
build/dev path to validate them as one generation.

### Markers and relationships

`markers` lists the names through which one element's style can depend on
another element. A condition names one of them, a relation, and a state:

```js fragment:definition
markers: ['card', 'field'],
conditions: {
  cardHover: { marker: 'card', relation: 'ancestor', selector: ':hover' },
  fieldChecked: { marker: 'field', relation: 'sibling-before', selector: ':checked' },
},
```

| `relation` | the styled element matches when the marked element, in the state, is |
| --- | --- |
| `ancestor` | one of its ancestors (group) |
| `parent` | its parent |
| `descendant` | inside it, at any depth |
| `child` | its child |
| `sibling-before` | an earlier sibling (peer) |
| `previous-sibling` | the sibling just before it |
| `sibling-after` | a later sibling |
| `next-sibling` | the sibling just after it |

The state is one compound of admitted pseudo-classes and attributes, without
classes, ids, types, combinators, lists, pseudo-elements or `:has()`. The page
applies the marker with `props(markers.card, styles.root)` and uses the
condition like any other: `_cardHover: { opacity: 1 }`.

A marker matches its own name only. Between two instances of one marker, CSS
decides: `ancestor` also matches through a nested instance and `sibling-before`
matches after any earlier one. Use `parent`, `child`, `previous-sibling` or
`next-sibling` to stay within one instance.

For one property, the element's own state beats a relationship. Among
relationships, the order is `ancestor`, `parent`, `descendant`, `child`,
`sibling-before`, `previous-sibling`, `sibling-after`, `next-sibling`, each
beating the ones before it. An attribute condition beats a pseudo-class, and a
pseudo-element is ordered above both. The four `descendant`, `child`,
`sibling-after` and `next-sibling` relations need `:has()` in every target.

### Selector validity

A browser drops a whole rule for one selector it cannot read, so the registry
refuses a nested `:has()`, a combinator that opens a selector outside `:has()`,
a type selector or `*` that does not open its compound, the `s` attribute flag
and a list in `@supports selector()`. In a list, arms share a rule only when
they need the same selectors beyond CSS level 3.
