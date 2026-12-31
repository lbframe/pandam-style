# Core evolution scope decision of 2026-12-31

The product owner's decision adds to the
[scope decision of 2026-12-28](core-evolution-scope-2026-12-28.md), which stays in force.

**Decision.** 18 planned properties are left out of the core evolution until Chrome, Firefox
and Safari ship them. PandamStyle keeps refusing them. They no longer keep a capability from
being `proved`: its record names them.
[Issue #601](https://github.com/lbframe/pandam-style/issues/601)

| Missing in | Properties | Capability |
| --- | --- | --- |
| Firefox | `mask-border`, `mask-border-outset`, `mask-border-repeat`, `mask-border-slice`, `mask-border-source`, `mask-border-width` | CAP-14 |
| Firefox | `margin-trim` | CAP-08 |
| Firefox | `initial-letter`, `ruby-overhang` | CAP-13 |
| Firefox | `dynamic-range-limit` | CAP-10 |
| Firefox | `-webkit-user-drag` | CAP-11 |
| Safari | `text-justify`, `baseline-source`, `font-variant-emoji`, `font-language-override` | CAP-13 |
| Safari | `d` | CAP-17 |
| Chrome | `font-width` | CAP-13 |
| Chrome and Firefox | `hanging-punctuation` | CAP-13 |

The source is the MDN browser compatibility data 8.1.14 of 2026-12-17, with Chrome 159,
Firefox 162 and Safari 27.3. The compiler still bundles 8.1.6, and this decision does not
change that.

`hyphenate-limit-chars` was the nineteenth name. Safari has it since 27.3, so it is admitted.

**When one of them is admitted.** Look at the list with each update of the compatibility
data. A property that the three have is admitted with its browser proof, and leaves
`LEFT_OUT` in `tests/core-evolution/proofs/check.mjs`. The check refuses a name that is on the
list and admitted, and a record that does not name what is left out.
