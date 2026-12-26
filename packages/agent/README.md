# PandamStyle agent CLI

`pandamstyle-agent protocol.operations --view detail` exposes the operation
registry, input schemas, grants and effects. The
[SDK and CLI contract](https://github.com/lbframe/pandam-style/blob/main/docs/architecture/ag-02.5-sdk-cli.md)
defines invocation options, output envelopes and exit statuses.

## Packaged operation reference

Read [reference/operations.json](reference/operations.json) for the local
compiler's implemented operations, including their input and output schemas,
required grants, preconditions, effects and failure outcomes. The reference
identifies the compiler and protocol versions and records the compiler's string
length unit, request limits and response limits for each view.

The file is about 1 MB. Do not load it whole. Ask the installed compiler for
the record of one operation:

```sh
npx --no-install pandamstyle-agent protocol.operations --view detail \
  --owner none --input '{"names":["impact"]}'
```

Or select one record of the file by its `name`:

```sh
node -p 'JSON.stringify(JSON.parse(fs.readFileSync(
  "node_modules/@pandamstyle/agent/reference/operations.json",
)).operations.find(({ name }) => name === "impact"))'
```

Use `protocol.operations` on your active binding to discover current
availability. The compiler checks capabilities and revision identities on each
call.

## Repair proposals

`repair.propose` offers local edits for named diagnostics of a validated
revision. `repair.simulate` checks one of them as an isolated candidate, and
needs an owner that grants `simulate`:

```sh
npx --no-install pandamstyle-agent repair.propose --owner attach \
  --rev session --input '{"diagnostics":[0]}'
```

The owner must have validated the revision: run `check` first. Neither operation
writes a source file. `repair.apply` writes the checked edit, on a Vite or
Rsbuild development server that grants `mutate-sources`:

```sh
npx --no-install pandamstyle-agent repair.apply --owner attach \
  --rev session --input '{"proposalId":"<from repair.simulate>"}'
```

The [reference](https://github.com/lbframe/pandam-style/blob/main/docs/reference/compiler-api.md#repair-proposals)
states the results and the recovery after a crash.

## Coverage audit

Start with `audit.plan`, then select an owner explicitly. For `audit.read`,
`audit.read.evidence`, `audit.compute` or an explicitly authorized
`audit.materialize`, `--check` validates the selected revision before the
audit is dispatched:

```sh
npx --no-install pandamstyle-agent audit.plan
npx --no-install pandamstyle-agent audit.compute --owner attach \
  --rev session --check
```

The second command needs a live owner. The
[coverage audit workflow](https://github.com/lbframe/pandam-style/blob/main/docs/architecture/ag-11.1-audit-plan.md)
covers revision binding, receipts and recovery.

## Vite installation

`install.plan` inspects a project that declares the qualified Vite build and
names the one config file it would create. It writes nothing:

```sh
npx --no-install pandamstyle-agent install.plan \
  --input '{"host":"vite","mode":"build"}'
```

After reviewing a `ready` plan, send its `planId`, its `planDigest` and a
`scope` holding exactly its planned write and its staging file, as JSON on
stdin:

```sh
npx --no-install pandamstyle-agent install.apply \
  --grant mutate-sources --input -
```

The
[installation contract](https://github.com/lbframe/pandam-style/blob/main/docs/agent-install.md#machine-workflow-for-a-declared-vite-build)
covers prerequisites, receipts, interruption and build verification.

## MCP discovery

The repository's internal module `packages/agent/mcp/discovery.js` projects the
local SDK's `protocol.operations` detail records into tool definitions. It
preserves registry order, names and operation input schemas. The descriptions
include grants, binding and revision requirements, preconditions and effects.
Implemented operations that execute configuration are excluded, as are planned
operations. The list is independent of the project and owner. An operation's
presence does not imply a grant or an active session. The compiler checks
capabilities and revisions on each call.

The projection covers operation inputs and stays in the source tree until the
MCP adapter is packaged. MCP argument framing, owner attachment, transport
versioning and shared call conformance depend on the
[SDK and CLI delivery](https://github.com/lbframe/pandam-style/issues/17). The
compiler validates custom formats and measures string lengths in JSON UTF-8
bytes.
