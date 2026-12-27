# Issue #133: [AG-01.1 follow-up] Session API, protocol doc and definition follow-ups from #8

State: OPEN. Labels: -. Opened 2026-10-22T01:12:27Z, closed -.

Follow-ups noticed while writing and reviewing the AG-01.1 (#8) design note (PR #131, `docs/architecture/ag-01.1-operation-registry.md`). None is required by #8's acceptance criteria as scoped in the note; each was observed by a scratch probe against `f4e0a10` unless stated otherwise.

**Raw SDK (outside the agent layer)**
- [ ] **`validate()` revokes the host's prepared publication ticket.** A second `validate()` followed by `commitPrepared` returns `PMS_STALE_REVISION`. PR 1 protects agent consultations (`check` hook); the raw SDK behaviour remains. Candidate owner: AG-10.1.
- [ ] **A failed `initialize()` hides its cause.** Every later call reports `PMS_SESSION_CLOSED`. PR 1 keeps the original failure at the agent boundary only. Candidate owner: AG-10.1 or AG-13.1.
- [ ] **`PMS_SESSION_INTERNAL` is not in `Codes`** and is reported with `completeness: complete`.

**Diagnostics protocol v1 (doc reconciliation, after the parallel epic's #126 lands)**
- [ ] `agentResult` ignores `affectedEntryLimit`, while protocol v1 says hosts may request smaller bounds; protocol v1 also says the remainder of the affected list "is in the coverage document", which requires an audit write. Reconcile at AG-02.5 or in #9.
- [ ] List `PMS_INVALID_DEFINITION` (rule `definition.system-id`, `systemId` ≤ 128 UTF-8 bytes) and the agent envelope codes in `diagnostics-protocol-v1.md` when the agent API is exposed (AG-02.5), per the note's decision Q2.

**Definition validation**
- [x] **Moved to #134** (Core evolution, under #39). Long token and category names from the definition are copied into generated output the same way `systemId` was (a 10,000-character `systemId` grew generated output from 71,232 to 450,697 characters). Consider a source-side name length limit, coordinated with the Core evolution epic (#39), which owns definition validation changes.

**Tooling**
- [ ] The local AgentDoc CLI used by agents was 1.1.0 while `docs/agentdoc.md` and CI pin 1.0.0.

**Found during PR #135 review (AG-01.1 code)**
- [ ] SDK-side prototype-key lookups: `diagnostics-result-v1.js` and `src/agent/snapshot.js` (`candidateDomainOf`, `repairDomainOf`) look up categories by plain property access (`tokensByCategory[category]`). The agent layer guards against it; the v1 builder does not.
- [ ] Cross-list references from `check` (→ affected, → candidates) use the view's default page limit rather than continuing the originating request's limit.
- [ ] A `check` page refers only to the first truncated candidate domain it covers; other truncated domains are reachable via the `from-diagnostic` index but not through a returned reference.

**Inventory delta (AG-13.1 #139, pinned to cbfd48b)**
- [ ] After Core evolution #156 (#150, compiler-private Babel instance): `@babel/core`, `@babel/traverse` and the presets are no longer `lib/index.mjs` externals loaded at import time; they load lazily through `private-babel.js` on the first compile. `@babel/parser` and `@babel/types` stay shared imports. Re-observe `DEP-compiler-babel` when the publication contents are re-observed (#33 / #36).

Part of #4.

🤖 Generated with [Claude Code](https://claude.com/claude-code)




