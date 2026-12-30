# Effective coverage of the calibrated designs

Measured on 2026-12-30 with property catalogue version 8, first for
[#459](https://github.com/lbframe/pandam-style/issues/459) and again after
[#64](https://github.com/lbframe/pandam-style/issues/64) and
[#66](https://github.com/lbframe/pandam-style/issues/66). This page completes
the [coverage matrix](core-evolution-coverage.md), a reviewed file that stays
byte for byte as it was accepted. The
[record](../../tests/core-evolution/corpus/calibration/effective.v1.json) has
the result of each declaration;
[the tool](../../tools/coverage/README.md#effective-classification) explains the
rules and makes it again.

The denominator is the one of the Alpha 1 measure: 343 + 1,559 = 1,902
declarations. With Alpha 1, 418 of them had no expression, and 161 more were
composites that only a rewrite could express. Today 21 have none.

| Result | W-UTIL-343 | W-MOCKUP-1559 | Total |
| --- | ---: | ---: | ---: |
| `default`: admitted without approval | 53 | 309 | 362 |
| `token`: a token of a category that the property takes | 188 | 975 | 1,163 |
| `approval`: once `propertyDomains` approves it | 37 | 88 | 125 |
| `composite` (176) or `resource` (46 `tracks`, 2 `content`) | 55 | 169 | 224 |
| `rewrite`: another spelling of the same CSS | 5 | 2 | 7 |
| `none`: no expression | 5 | 16 | 21 |

| Property without an expression | Count | Owner |
| --- | ---: | --- |
| Any property with `!important`: `animation`, `display`, `font-size`, `font-weight`, `scroll-behavior`, `transition` | 6 | #62 |
| `@font-face`: `font-display`, `font-family`, `font-weight` | 3 | #65 |
| `direction` with an invalid value (SF-03) | 2 | #82 |
| `clip`, deprecated | 2 | no ticket |
| `font: inherit` | 1 | #62 |
| `src` of `@font-face`, `background` with a variable that the design does not define | 2 | #67 |
| `transition` whose properties have different easings | 2 | no ticket |
| `outline: none` (the compiler keeps the focus ring), `-webkit-tap-highlight-color`, `-webkit-font-smoothing` | 3 | no ticket |

By property, `transition` has 3, and `clip`, `direction` and `font-weight` 2 each.
The 12 others have one each.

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
