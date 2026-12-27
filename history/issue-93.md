# Issue #93: [CE follow-up] Validate committed baseline records with mutation tests

State: CLOSED. Labels: core-evolution. Opened 2026-10-18T22:22:49Z, closed 2026-10-22T00:18:06Z.

Follow-up from CE-00.3 (#42), outside its acceptance criteria, filed per `docs/agent-delivery-protocol.md` rule 1.

Add a committed-record validator with mutation tests. It should recheck:
- the Alpha 1 epoch manifest (`benchmarks/core-evolution/epochs/alpha1/manifest.v1.json`);
- the frozen workloads and the derivation of the CE-00.2 corpus workload;
- the committed result runs;
- the re-derived budgets;
- that frozen files are unchanged.

Today these properties are checked by the CE-00.3 tooling commands (`archive.mjs verify`, `workloads.mjs digest`, `budgets.mjs gate`), but they are not enforced in CI.

Parent epic: #39.
