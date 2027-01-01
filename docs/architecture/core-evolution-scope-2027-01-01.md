# Core evolution scope decision of 2027-01-01

The product owner's decision adds to the scope decisions of
[2026-12-28](core-evolution-scope-2026-12-28.md) and
[2026-12-31](core-evolution-scope-2026-12-31.md), which stay in force.

**Decision.** Two limits of the reviewed plan are accepted as they are.
[Issue #85](https://github.com/lbframe/pandam-style/issues/85#issuecomment-8272831852)

| Capability | The limit | What stays true |
| --- | --- | --- |
| CAP-02, keywords | `revert-layer` stays refused: its result changes between native and lowered layers | `inherit`, `initial`, `unset` and `revert` can be approved |
| CAP-09, borders, and CAP-28, cascade | The order of two border properties is promised for the default style resolution only. `application-order` has 56 exceptions and `legacy-expand-shorthands` has 252, of 812 pairs | In the default style resolution no pair leaves [the documented order](../reference/property-values.md#which-declaration-wins) |

An accepted limit is not a proof. Nothing shows what `revert-layer` would do, and the 56 and
252 pairs do not follow the order. The [proof matrix](../research/ce-15.2-proof-matrix.md)
says `accepted limit` at these places, and never `proved`. The limits no longer keep a capability
`partial`: its state counts them, and its record names them.

**What the decision does not cover.** Another refused keyword, one more pair, or another pair.
`ACCEPTED_LIMITS` in `tests/core-evolution/proofs/check.mjs` has the keyword, the number of pairs
and a digest of each list, and the check refuses a limit that is not the accepted one. A limit
that grows needs a new decision. A limit that gets smaller needs its new number there, here and
in the records.

This decision does not approve the publication of a version.
