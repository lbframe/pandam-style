# Issue #349: [AG-07.2] Close the review follow-ups of the private repair simulation before a public operation

State: CLOSED. Labels: -. Opened 2026-12-25T21:07:02Z, closed 2026-12-26T00:28:30Z.

Follow-ups of the review of #345 (private repair simulation, AG-07.2). None is reachable today: no public operation uses this code. The first two must be closed before one does.

- [x] `packages/compiler/src/agent/repair/simulation.js`: `proposalDigest` covers `registryDigest` and `definitionVersion`. A caller who sees the digest can confirm a guess about private values. Same class as #318 and #331: leave these inputs out or key the digest.
- [x] The next steps of three refusals lead nowhere: a closed session says to refresh the diagnostics, a disposed binding says to request a grant, and an invalid verdict says to inspect a candidate that was already discarded, without its diagnostics.
- [x] A failed discard is ignored: the answer is `simulated`, then a later request can meet `candidate-capacity`. Seen with an injected fault only. Leave a trace of it.
- [x] `candidate-operations-test.js`: a digest reduced to the changes and the revision passes every test. Add one test per input that must change the digest.
- [x] `source-journal.js`: removing the first `authorize` of `runTransaction` passes every test (review of #340).

Refs #24, #25

🤖 Generated with [Claude Code](https://claude.com/claude-code)



