# Issue #319: AG-05.1 · Follow-ups from the review of design-system imports in context (#281)

State: OPEN. Labels: -. Opened 2026-12-25T05:02:59Z, closed -.

Follow-ups from the independent review of #281 at `c99a82e948aaecdf155ed53847b572bbf5095d00` (verdict: approve, no blocking finding).

- [ ] **`not-imported` is reported for files that do reach the design system** through `import()`, `require()` or a re-export (`packages/compiler/src/agent/context/files.js:22-26`, `packages/compiler/src/frontend/babel/evaluate.js:253`). Conversely, an unrelated constant that goes through a relay file gives `imported`, and `import { type token }` differs from `import type`. Document the limit or add a state.
- [ ] **The reference contradicts the shipped behaviour.** `docs/reference/design-system.md:222` still says "Import and diagnostic records belong to later increments", and lines 193-200 omit imports, while `compiler-api.md:226` describes them. The catalogue (`packages/compiler/agentdoc.yaml:455`) cites that page as implemented. The design note ag-05.1 says "Nothing here is shipped".
- [ ] `edges.unresolved` can only be 0 (`_contextImportFacts` in the project session). Fill it or remove it.

Part of #4. Refs #20.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

