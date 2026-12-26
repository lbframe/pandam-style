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

## Design-system extensions

`extend.request` asks for a missing word of the design system. On a Vite or
Rsbuild development server that grants `extend-design-system`, another agent
answers with `extend.propose`, `extend.check` and `extend.apply`. The first one
reads the outcome with the digest of its request:

```sh
npx --no-install pandamstyle-agent extend.result --owner attach \
  --input '{"requestDigest":"<from extend.request>"}'
```

An owner gives its grants to every client. To keep them from an agent that
writes pages, give that agent an MCP server without `--grant`. See the
[reference](https://github.com/lbframe/pandam-style/blob/main/docs/reference/compiler-api.md#extending-the-design-system).

## Application checks

A Vite or Rsbuild development server that grants `run-checks` runs the checks that
its project declares. An agent chooses an ID and never a command:

```sh
npx --no-install pandamstyle-agent checks.list --owner attach --input '{}'
npx --no-install pandamstyle-agent checks.run --owner attach \
  --rev session --input '{"checkId":"<from checks.list>"}'
```

Only the verdict `pass` is a `success`. `check` is another operation: the
compiler's own validation. See
[running a declared check](https://github.com/lbframe/pandam-style/blob/main/docs/reference/compiler-api.md#running-a-declared-check).

## Migration and measurement

A Vite or Rsbuild development server that grants `simulate` and `mutate-sources`
checks a batch of edits that the agent wrote, then writes it once. The input can
come from stdin:

```sh
npx --no-install pandamstyle-agent migration.plan --owner attach \
  --rev session --input -
npx --no-install pandamstyle-agent migration.apply --owner attach --input -
npx --no-install pandamstyle-agent measurement.collect --owner attach \
  --rev session --input '{"metrics":["compiler-cost","artifact-size","gaps"]}'
```

`measurement.collect` runs nothing. See the
[migration contract](https://github.com/lbframe/pandam-style/blob/main/docs/agent-migration.md#machine-workflow).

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

## MCP server

`pandamstyle-agent-mcp` serves the implemented operations of the registry as MCP
tools over stdio, its only transport. It opens no network listener. The
[server reference](https://github.com/lbframe/pandam-style/blob/main/docs/reference/compiler-api.md#agent-mcp-server)
defines its launch options, answers, logs and limits.

```json
{
  "mcpServers": {
    "pandamstyle": {
      "command": "npx",
      "args": ["--no-install", "pandamstyle-agent-mcp", "--project", "."]
    }
  }
}
```

The launch options fix the project, the owner mode and the grants. No request
changes them. The default is `--owner attach` with the `consult` grant, which
needs a live owner for the operations bound to a session. The tool list holds
only the operations that these options can serve. Each tool answers with the
envelope that the CLI prints for the same request.

`lib/mcp-sdk.js` bundles `@modelcontextprotocol/sdk` 1.32.2 and the packages it
loads, at the versions of this repository's `yarn.lock`. Their licences are in
`lib/mcp-sdk.LICENSES.txt`. An installation resolves no MCP package, so
`npm audit` does not report on them and a fix needs a new release of this
package.
