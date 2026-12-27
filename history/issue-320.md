# Issue #320: AG-09.2 · Follow-ups from the review of application check evidence (#224)

State: CLOSED. Labels: -. Opened 2026-12-25T13:22:43Z, closed 2026-12-26T01:01:28Z.

Follow-ups from the independent review of #224 at `df13de3cb5ce797e83d35effe3196fc663f6a0a2` (verdict: approve for the internal primitives, no blocking finding). Main file: `packages/compiler/src/agent/evidence.js`. Refs #28.

To settle before #233 connects a real producer:

- [ ] **Where bindings come from.** Consult results return `null` for `registryDigest` and also for `artifactDigest`. A binding built from such a result throws `Invalid check evidence metadata.` instead of giving an `unverified` record (`generationId`, `artifactRevision`, `associationRevision` and `designSystem` behave the same way). It fails closed, so there is no false proof. State that bindings come from the publication receipt, or that such a producer passes `generation: null`.
- [ ] **Meaning of a null browser** (`evidence.js:155-156`). `browser: null` is compared as a known value: null on both sides gives `matching`, even for a `dom` check. That is right for "not applicable" and wrong for "not observed". Pick one meaning and enforce it for the checks that need a browser.

Lower priority:

- [ ] `assessCheckEvidence` can throw a raw `TypeError` on a record that `createCheckEvidence` did not make (`evidence.js:168-173`). Outside its current contract; revisit if records are ever stored or received.
- [ ] The catalogue reason in `agentdoc/agentdoc.config.yaml` says a null registry digest leaves the comparison unverified. If another identity differs, the result is `stale`, as `docs/ARCHITECTURE.md` states.

#28 stays open: nothing produces `unavailable` or `denied` states yet, and no real check output is collected.

