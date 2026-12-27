# Issue #373: AG-02.6: follow-ups of the MCP server (#371)

State: OPEN. Labels: agentic-optimizations. Opened 2026-12-26T03:41:59Z, closed -.

From the independent review and the author's report of #371. The scored items are under 5 (frequency × severity) and blocked nothing.

- [ ] 3 × 1, `packages/agent/src/mcp/server.js`: `tools/call` with `{"name":"check","arguments":[]}` gets the JSON-RPC error -32603. Expected: -32602.
- [ ] 2 × 1, `packages/agent/src/mcp/call.js:75`: with `--owner standalone`, a local tool waits for the running call. Reproduce: send `check`, then `discover` without waiting. `discover` took 609 ms, against 5 ms alone.
- [ ] Not scored: a standalone session lasts one call. A session for the whole server would let a later call use the revision of an earlier one.
- [ ] Not scored: `rev` stays required in the tool schemas under `--rev session`, which replaces it.
- [ ] Not scored: the bundled MCP packages are not visible to `npm audit` at a consumer. Decide how this repository watches them.

Refs #18

🤖 Generated with [Claude Code](https://claude.com/claude-code)

