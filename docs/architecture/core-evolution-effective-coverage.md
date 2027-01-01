# Effective coverage of the calibrated designs

Measured on 2027-01-01 with property catalogue version 10, for
[#82](https://github.com/lbframe/pandam-style/issues/82). The measure exists since
[#459](https://github.com/lbframe/pandam-style/issues/459). This page completes
the [coverage matrix](core-evolution-coverage.md), a reviewed file that stays
byte for byte as it was accepted. The
[record](../../tests/core-evolution/corpus/calibration/effective.v1.json) has
the result of each declaration;
[the tool](../../tools/coverage/README.md#effective-classification) explains the
rules and makes it again.

The two inputs are of a private project. They are **classified only**: nobody
migrated their pages here. What a real definition and real source give is
measured on the ten public pages, in
[the migration](../research/ce-14.1-migration.md).

The denominator is the one of the Alpha 1 measure: 343 + 1,559 = 1,902
declarations. With Alpha 1, 418 of them had no expression, and 161 more were
composites that only a rewrite could express. Today 11 have none, and none of
them is a gap of the compiler.

| Result | W-UTIL-343 | W-MOCKUP-1559 | Total |
| --- | ---: | ---: | ---: |
| `default`: admitted without approval | 53 | 309 | 362 |
| `token`: a token of a category that the property takes | 188 | 975 | 1,163 |
| `approval`: once `propertyDomains` approves it | 37 | 89 | 126 |
| `composite` (178) or `resource` (46 `tracks`, 4 `fontFace`, 2 `content`) | 57 | 173 | 230 |
| `rewrite`: another spelling with the same result | 6 | 4 | 10 |
| `none`: no expression | 2 | 9 | 11 |

The 11 without an expression:

| Declaration | Count | Why | Decision |
| --- | ---: | --- | --- |
| `direction: incoming`, `direction: outgoing` | 2 | invalid input: no such keyword | SF-03 |
| `background: var(--surface)` | 1 | invalid input: no stylesheet declares the variable | - |
| `!important` on `animation`, `display`, `font-size`, `font-weight`, `scroll-behavior`, `transition` | 6 | refused | [CE-07.3](../research/ce-07.3-design-note.md#important) |
| `outline: none` | 1 | refused: the focus ring stays | [CE-05.1](../research/ce-05.1-design-note.md), point 4; #520 |
| `-webkit-tap-highlight-color` | 1 | refused: no profile requires it | registry, `disposition-only`; [CE-05.3](../research/ce-05.3-design-note.md), point 7; #520 |

The refusals of #520, and the [migration guide](../agent-migration.md#cascade-animation-and-motion),
say what a project writes instead. Each of the six values compiles without `!important`. Before #82 there were 21.
The ten others:

| Declaration | Count | Now |
| --- | ---: | --- |
| `font-family`, `src`, `font-weight` and `font-display` of `@font-face` | 4 | a `fontFace` resource |
| `transition` whose properties have different easings | 2 | a list of easings (#82) |
| `-webkit-font-smoothing` | 1 | an approval, for Electron only (#82) |
| `clip: rect(0,0,0,0)` | 2 | `clip-path: inset(50%)` |
| `font: inherit` | 1 | its longhands, each with `inherit` |

Of the declarations, 392 sit under a condition. The name of each media query,
pseudo-class, pseudo-element and state attribute can be written as a condition.

Limits of the measure:

- An expression compiles, and its CSS equals the CSS of the design. That is
  evidence E2 and E3, not rendered behavior (E4), and not a migrated page.
- The sets hold no selector, no attribute value and no argument of `:is()`,
  `:not()` or `:has()`. The measure cannot see a selector that names another
  element, nor the cascade between declarations.
- The address and the format of the font are redacted: a stand-in takes their
  place, and the other descriptors are the ones of the design.
- `clip-path` is not the same CSS as `clip`, but the same rendering for a box out
  of flow: nothing is painted, the box keeps its place, and no pointer reaches
  it. The migration run compares both in Chromium. The sets hold no rule, so the
  last `position` under the same conditions says that the box is out of flow.
- `font-language-override` and `font-variant-emoji` are no PandamStyle property.
  `font: inherit` leaves them out: no style can set them.
- Each declaration is alone. Conflicts on one element are not measured.
- The frames of `@keyframes` and the custom properties are outside the
  denominator. An animation is compiled with a stand-in frame, and a redacted
  font name with a stand-in name.
- `text-wrap: pretty`, and `font-size-adjust` among the longhands of
  `font: inherit`, compile with a warning: the default browser targets lack them.
  A project that declares those targets gets an error.
- `text-overflow: ellipsis` also writes `overflow` and `white-space`.
- A `token` or an `approval` is work for the author of the definition. The
  number of distinct values is not a design system.
