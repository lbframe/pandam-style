# Issue #142: [AG-03.1 / AG-01.2 follow-up] Private names in existing diagnostics, ingress copies, audit-path TOCTOU class

State: OPEN. Labels: -. Opened 2026-10-22T04:31:27Z, closed -.

Follow-ups recorded in the merged design notes for AG-03.1 (#12, PR #137) and AG-01.2 (#9, PR #140). None is required by those issues' acceptance criteria; each was observed by a scratch probe unless marked "source only".

**From AG-03.1 (`docs/architecture/ag-03.1-vocabulary-metadata.md`)**
- [ ] **Existing definition diagnostics name private entities** through the public `validate()`: `PMS_TOKEN_CYCLE` and `PMS_INVALID_VARIANT_VALUE` (observed); `PMS_UNKNOWN_TOKEN`, `PMS_INVALID_TOKEN_CATEGORY`, `PMS_DUPLICATE_TOKEN`, invalid-token `PMS_FORBIDDEN_VALUE`, theme diagnostics carrying a `tokenId`, private-recipe `recipe.definition` codes and `source`, policy diagnostics on private recipe styles (source only). AG-03.1 makes only its NEW diagnostics audience-safe. Candidate owner: AG-06.1 (#22), coordinated with Core evolution #134 (bounded echoed values).
- [ ] **Accessor-free copies of `engineOptions`, `targets` and operation options**, which still go through `snapshotInput` (AG-03.1 fixes the definition only).
- [ ] **Existence check for application-component references** declared in metadata (decision Q1: declared-but-unchecked in #12, labelled in the view). Candidate owner: AG-04 or AG-09.1.

**From AG-01.2 (`docs/architecture/ag-01.2-audit-operations.md`)**
- [ ] **Same check-then-use (TOCTOU) class in the publication transaction, the state file and the lease paths** (all path-based; source only). Coordinate with Core evolution #75, which owns publication/session cache code.
- [ ] **Portable anchoring for non-Linux platforms**: AG-01.2 anchors audit I/O through `/proc/self/fd` and fails closed elsewhere (the SDK standalone audit becomes Linux-only). Only if a qualified non-Linux need appears.

**Found during PR #153 review (AG-03.1 code)**
- [ ] `semantics/snapshot.js` internal metadata copying (`snapshotMetadata`, direct `buildDesignSystem`) can still throw an unstructured error when a Proxy trap throws another Proxy or a revoked Proxy: `error instanceof MetaIssue` runs Proxy behaviour. Public ingress (`snapshotDefinition`) handles these cases. Fix: translate reflective-operation failures to `unreadable` without inspecting author-thrown values; test Proxy-valued exceptions.
- [ ] `metadata-diagnostics-test.js` contains literal invisible characters (U+202E, U+200B, decomposed é) after a prettier pass; rebuild them from character codes.

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)


