# Issue #134: [CE follow-up] Bound author identifier lengths (tokens, categories, recipes, conditions) in definition validation

State: OPEN. Labels: -. Opened 2026-10-22T01:12:45Z, closed -.

Moved from AG's follow-ups in #133, at the AG orchestrator's request. Parent epic: #39.

**Problem.** Author identifiers (token, category, recipe, slot, variant, condition and pattern names) are copied verbatim into generated output: the design module, `.d.ts`, the manifest and CSS identity comments. Today nothing bounds their length. AG measured this on `systemId`: a 10,000-character value grew generated output from 71,232 to 450,697 characters. AG-01.1 now caps `systemId` at 128 UTF-8 bytes, enforced by `PMS_INVALID_DEFINITION` with rule `definition.system-id` and a guard at the start of `buildRegistry`.

**Scope.**
- Apply a source-side length limit to every author identifier that reaches generated output. Use the same code, `PMS_INVALID_DEFINITION`, with one rule per identifier kind (for example `definition.name-length`). Reject over-long names; never truncate them.
- Choose limits from the committed corpus and workloads, with headroom. Report the longest names observed.
- Test each identifier kind at the limit and at limit + 1, and measure the effect on generated output.
- Leave identifier character sets to CE-02.2 (value safety) and CE-07 (selectors).
