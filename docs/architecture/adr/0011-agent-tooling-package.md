# ADR 0011: Agent tooling package

Status: Accepted in [PR #176](https://github.com/lbframe/pandam-style/pull/176).
Date: 2026-12-05.

The `@pandamstyle/agent` package is an exception to
[ADR 0001](0001-package-topology.md). It ships the machine-only
`pandamstyle-agent` executable and depends on the exact compiler version. The
compiler owns the SDK, registry, envelope, capability checks and owner
transport. The CLI uses the `@pandamstyle/compiler/agent/client` subpath.

The package also ships the stdio MCP server `pandamstyle-agent-mcp`. Its bundle
holds the pinned MCP SDK, so the package still declares the compiler as its only
runtime dependency.

The package boundary gives agent tooling its own dependency closure. Host
adapters depend on the compiler. Applications consume generated references and
the core runtime. See the [package architecture](../package-architecture-v1.md)
and [SDK and CLI specification](../ag-02.5-sdk-cli.md).
