# PandamStyle agent CLI

`pandamstyle-agent protocol.operations --view detail` exposes the operation
registry, input schemas, grants and effects. The
[SDK and CLI contract](https://github.com/lbframe/pandam-style/blob/main/docs/architecture/ag-02.5-sdk-cli.md)
defines invocation options, output envelopes and exit statuses.

## Packaged operation reference

Read [reference/operations.json](reference/operations.json) for the local
compiler's implemented operations, including their input and output schemas,
required grants, preconditions, effects and failure outcomes. Select the
operation by its `name`. The reference identifies the compiler and protocol
versions and records the compiler's string length unit, request limits and
response limits for each view.

Use `protocol.operations` on your active binding to discover current
availability. The compiler checks capabilities and revision identities on
each call.

The reference derives from the built workspace compiler's
`protocol.operations` detail records. After a registry or schema change, run
`yarn build` then `node tools/agent/build-operation-reference.mjs` from the
repository root. The CI gate runs the generator with `--check` and requires
byte identity.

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
