# Issue #172: AG-02.1 follow-up: attached workspace reports session.open/attach as unsupported in protocol.operations

State: OPEN. Labels: -. Opened 2026-12-05T07:13:52Z, closed -.

Found in fix round 2 of #164, head `e6b31379`. The behaviour comes from #155's design, which forwards `protocol.operations` to the owner.

**Behaviour.** In an attached workspace, `protocol.operations` is forwarded to the owner. A host binding then reports `session.open` and `session.attach` as `unsupported`, but the workspace serves both of them. An agent that trusts the availability list will not call operations that would succeed.

**Score.** Frequency 3 × severity 3 = 9. That is above the project threshold of 8, so this gets fixed. The fix goes in **AG-02.2 PR A** (#14), which touches the host bindings, not in #164.

**Expected.** Workspace-level operations (`session.open`, `session.attach`) are described by the workspace with the shared, state-aware `missingGrant` check introduced in #164. Only owner operations are forwarded.

Related: in #164, B4 now excludes arrays from configs. Other built-ins whose prototype is reassigned to `null` or `Object.prototype` (a `Map`, for example) still pass the plain-object rule. Score 1 × 3, tracked here as a note only.
