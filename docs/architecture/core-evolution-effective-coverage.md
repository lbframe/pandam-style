# Effective coverage of the calibrated designs

Measured on 2026-12-30 with property catalogue version 7, first for
[#459](https://github.com/lbframe/pandam-style/issues/459) and again after
[#64](https://github.com/lbframe/pandam-style/issues/64). This page completes
the [coverage matrix](core-evolution-coverage.md), a reviewed file that stays
byte for byte as it was accepted. The
[record](../../tests/core-evolution/corpus/calibration/effective.v1.json) has
the result of each declaration;
[the tool](../../tools/coverage/README.md#effective-classification) explains the
rules and makes it again.

The denominator is the one of the Alpha 1 measure: 343 + 1,559 = 1,902
declarations. With Alpha 1, 418 of them had no expression, and 161 more were
composites that only a rewrite could express. Today 29 have none.

| Result | W-UTIL-343 | W-MOCKUP-1559 | Total |
| --- | ---: | ---: | ---: |
| `default`: admitted without approval | 53 | 309 | 362 |
| `token`: a token of a category that the property takes | 188 | 975 | 1,163 |
| `approval`: once `propertyDomains` approves it | 37 | 86 | 123 |
| `composite` (176) or `resource` (46, all `tracks`) | 55 | 167 | 222 |
| `rewrite`: another spelling of the same CSS | 2 | 1 | 3 |
| `none`: no expression | 8 | 21 | 29 |

| Property without an expression | Count | Owner |
| --- | ---: | --- |
| Any property with `!important`: `animation`, `display`, `font-size`, `font-weight`, `scroll-behavior`, `transition` | 6 | #62 |
| `list-style` | 3 | #66 |
| `@font-face`: `font-display`, `font-family`, `font-weight` | 3 | #65 |
| `content` | 2 | #66 |
| `direction` with an invalid value (SF-03) | 2 | #82 |
| `clip`, deprecated | 2 | no ticket |
| `font-kerning`, `text-rendering`, `-webkit-font-smoothing`, `text-decoration: underline dotted` | 4 | #66 |
| `font: inherit` | 1 | #62 |
| `src` of `@font-face`, `background` with a variable that the design does not define | 2 | #67 |
| `transition` whose properties have different easings | 2 | no ticket |
| `outline: none` (the compiler keeps the focus ring), `-webkit-tap-highlight-color` | 2 | no ticket |

By property, `transition` and `list-style` have 3 each, and `clip`, `content`,
`direction` and `font-weight` 2 each. The 15 others have one each.

Of the declarations, 392 sit under a condition. The name of each media query,
pseudo-class, pseudo-element and state attribute can be written as a condition.

Limits of the measure:

- An expression compiles, and its CSS equals the CSS of the design. That is
  evidence E2 and E3, not rendered behavior (E4), and not a migrated page.
- The sets hold no selector, no attribute value and no argument of `:is()`,
  `:not()` or `:has()`. The measure cannot see a selector that names another
  element, nor the cascade between declarations.
- A `transition` counts when its properties share the duration, the delay and the
  easing. A list of easings inside one token compiles, but it is not counted: a
  token holds one value.
- Each declaration is alone. Conflicts on one element are not measured.
- The frames of `@keyframes` and the custom properties are outside the
  denominator. An animation is compiled with a stand-in frame, and a redacted
  font name with a stand-in name.
- `text-wrap: pretty` compiles, with a warning: the default browser targets lack
  it. A project that declares those targets gets an error.
- `text-overflow: ellipsis` also writes `overflow` and `white-space`.
- A `token` or an `approval` is work for the author of the definition. The
  number of distinct values is not a design system.
