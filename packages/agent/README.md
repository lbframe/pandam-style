# PandamStyle agent CLI

`pandamstyle-agent protocol.operations --view detail` exposes the operation
registry, input schemas, grants and effects. The
[SDK and CLI contract](https://github.com/lbframe/pandam-style/blob/main/docs/architecture/ag-02.5-sdk-cli.md)
defines invocation options, output envelopes and exit statuses.

For coverage audits, start with `audit.plan` and select an owner explicitly.
Pass `--check` to validate the revision before dispatching `audit.read`,
`audit.compute`, or an explicitly authorized `audit.materialize`. See the
[coverage audit workflow](../../docs/architecture/ag-11.1-audit-plan.md) for
revision binding, receipts and recovery.

For installation, use `install.plan` to inspect a declared Vite build and
`install.apply --grant mutate-sources` with the reviewed scope. The
[installation contract](../../docs/agent-install.md#machine-workflow-for-a-declared-vite-build)
covers inputs, receipts and build verification.

## MCP discovery

The repository's internal module `packages/agent/mcp/discovery.js` projects the
local SDK's `protocol.operations` detail records into tool definitions. It preserves
registry order, names and operation input schemas. The descriptions include
grants, binding and revision requirements, preconditions and effects.
Implemented operations that execute configuration are excluded, as are planned
operations. The list is independent of the project and owner. An operation's
presence does not imply a grant or an active session. The compiler checks
capabilities and revisions on each call.

The projection covers operation inputs and stays in the source tree until the
MCP adapter is packaged. MCP argument framing, owner attachment, transport
versioning and shared call conformance depend on the
[SDK and CLI delivery](https://github.com/lbframe/pandam-style/issues/17).
The compiler validates custom formats and measures string lengths in JSON
UTF-8 bytes.
