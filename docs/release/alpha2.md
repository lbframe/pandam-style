# PandamStyle Alpha 2 release notes (draft)

**Status:** draft for review. Nothing described here is published on npm. The
package manifests still say `0.1.0-alpha.1`, and the maintainer decides the
version, the dist-tag and the publication
([#459](https://github.com/lbframe/pandam-style/issues/459)).

**To be measured on the final archives** marks each number that has to be taken
again from the packages that would be published.

This version is an intermediate one. With Alpha 1, an author could not write the
sizes, grids and states of common pages. This version covers a stated part of that
CSS. It does not cover all of CSS, and the [known limits](#known-limits) say what is
missing.

API and behavior may still change, and this version is not presented as
production-stable. The [Alpha 1 notes](alpha1.md) stay valid for `0.1.0-alpha.1`.

## What an author can write now

The definition approves most of this vocabulary, through `propertyDomains` or named
`resources`. Until it does, a page has the default domains, which stay close to those
of Alpha 1. [Property values](../reference/property-values.md) has each form.

| Area | New since Alpha 1 | Ticket |
| --- | --- | --- |
| Property domains | `propertyDomains` replaces the domain of one property with a finite list of literals, token categories or both | #46, #47 |
| Composite values | Component records and tuples for `border`, `flex`, `font`, `background`, `animation`, `transition` and the box shorthands | #48 |
| Scalar tokens | Typed `sizes`, `opacities`, `zIndices`, `borderWidths`, `ratios`, `transforms` and `filters` | #49 |
| Resources | Named shadows, gradients, borders, fonts, animations, keyframes and declaration sets, public or private | #50 |
| Layout | Sizes in percentages, lengths and intrinsic keywords, signed offsets, wrapping, order, alignment, `visibility`, `contain` | #51 |
| Grid | Track lists, automatic tracks, areas, line names, `subgrid`, flow and placement | #52 |
| Media and SVG | Object fit and position, clip and float shapes, stroke and fill rows | #53 |
| Conditions | Nested and intersected named conditions, ancestor tests such as `[data-open] &`, container conditions | #54 |
| Token values | A token whose value depends on `@media` or `@supports` conditions, in the base or in a theme | #55 |
| Scrolling and data | Overflow axes, snap, gutters, scroll margins and paddings, tables, columns, container names | #56 |
| Text | Ellipsis, line clamp, word breaking, hyphens, indentation, `textWrap: 'balance'` | #57 |
| Relationships | `markers`, for a style that depends on the state of an ancestor, a sibling or a child | #58 |
| Borders and focus | Outline style and offset, border collapse and spacing, border images | #59 |
| Effects | Layered backgrounds, masks and filters; radial, conic and repeating gradients; blend modes | #60 |
| Controls | `cursor`, `touchAction`, `resize`, `appearance`, `accentColor`, `colorScheme`, `fieldSizing` | #61 |

The compiler also checks what it emits against browser targets (#44, #45). Agents
get the `@pandamstyle/agent` package, with a command line client, an MCP server and
the guides. The [changelog](../../CHANGELOG.md) lists every change by area.

## Out of this version

| Not in this version | Ticket |
| --- | --- |
| Complete cascade rules, ordered fallbacks, `!important` and reset semantics | #62 |
| Complete keyframes, animation longhands and property lists in `transition` | #63, #64 |
| Global rules, a reset and scoped non-atomic rules | #65 |
| Lists, generated content, numeric font features and other advanced typography | #66 |
| Fonts, images, URLs and external variables | #67 |
| Responsive selections of a recipe | #68 |
| More layout patterns | #69 |
| Design systems shared as packages | #70 |

## Host modes and versions

These are the modes and versions that the
[installation contract](../agent-install.md#qualified-hosts) states. They are the ones
of Alpha 1. The run of each mode with the exact archives of this version is **to be
measured on the final archives**.

| Host | Mode |
| --- | --- |
| Vite 8.3.1 | Rolldown, development and production |
| Next.js 16.3.8 | webpack, development and production |
| Next.js 16.3.8 | Turbopack, semantic development with `pandamstyle-next dev --turbopack` |
| Next.js 16.3.8 | Turbopack, production build in the separate `strict` mode |
| Rsbuild 2.2.11 with Rspack 2.2.8 | Development and production |

The manifests accept Node `^22.12.0 || ^24.0.0 || ^26.0.0`. Do not infer support for
another host version or mode. Without a host, `pandamstyle-agent check` and
`publish` need Linux.

## Known limits

### CSS without an expression

Two calibrated designs hold 1,902 declarations. 39 of them have no expression in this
version. With Alpha 1, 418 had none. Both numbers come from
[the effective coverage](../architecture/core-evolution-effective-coverage.md) and its
[record](../../tests/core-evolution/corpus/calibration/effective.v1.json), measured
with the compiler of the repository: **to be measured on the final archives**.

| Ticket | Count | Declarations |
| --- | ---: | --- |
| #64 | 12 | `transition` with a list of properties |
| #66 | 9 | `list-style` (3), `content` (2), `font-kerning`, `text-rendering`, `-webkit-font-smoothing`, `text-decoration: underline dotted` |
| #62 | 7 | `!important` (6), `font: inherit` |
| #65 | 3 | `font-display`, `font-family` and `font-weight` in `@font-face` |
| #67 | 2 | `src` in `@font-face`, a background with a variable that the design does not define |
| #82 | 2 | `direction` with an invalid value |
| No ticket | 4 | `clip` (2), `outline: none`, `-webkit-tap-highlight-color` |

An expression is not a migrated page. The other 1,863 declarations compile to the
same CSS, one at a time. Of these, 123 need an approval in the definition. The
measure sees neither the cascade between declarations nor a selector for another
element.

### What the migration of two pages found

Two reference pages were rebuilt with packed archives, and give the same pixels
and the same boxes as the originals in every state
([report](../research/ce-15.0-migration.md)). The run is **to be repeated on the
final archives**.

CSS that stayed in a separate stylesheet, or was written in another way:

- `list-style-type: none` and `font-variant-numeric: tabular-nums` (#66).
- The style, variant, stretch and features that `font: inherit` resets.
- `animation-name: none` beside a named keyframes resource (#64). Write the whole
  `animation`, as [property domains and resources](../reference/property-values.md#resources-and-property-domains)
  shows.
- `-webkit-app-region` builds only for the Electron profile alone.

Two of the faults found are repaired in this version: a refusal names what it
refused (#497), and the policy of a system color is written with the name of its
token (#498). These are still present:

- `:active` wins over `:disabled`, and some conditions of equal weight have no useful
  order. See the next section.
- `vite build --watch` fails its second build with `PMS_SESSION_CLOSED` (#506).

### Two conditions that match together

The place of a condition in a map does not decide which one wins. Two breakpoints
have the order of their widths, in `px`, `rem` and `em` (#504). With Alpha 1, only
those in `px` had it:

| Style, on a wide screen | Alpha 1 | Now |
| --- | --- | --- |
| `width: { medium: '20px', wide: '24px' }` | `24px` | `24px` |
| `width: { medium: '24px', wide: '20px' }` | `24px`: the smaller breakpoint wins | `20px` |

Here `medium` is `@media (min-width: 30rem)` and `wide` is
`@media (min-width: 48rem)`. A breakpoint in `px` against one in `rem` or `em` is
ordered with `1rem` as `16px`, and `PMS_MIXED_WIDTH_UNITS` warns about the pair.

The same width order applies when two breakpoints share other conditions
(#508). In `dark: { medium: '24px', wide: '20px' }`, with `dark` as
`@media (prefers-color-scheme: dark)`, a wide screen in dark mode gets
`20px`. The same holds inside a container, a supports test or a state.
The warning also covers nested widths.

Between other conditions of the same weight, such as `prefers-contrast` with
`forced-colors` or two ranges in `px` without nesting, the emitted order can still follow the declared
value. Nest the conditions, as
[the order of conditions](../reference/property-values.md#order-of-conditions) shows.

### Open issues that a project can meet

Each one was read, and was open, on 2026-12-28. The parts with a star are taken from
the issue. The others were seen again with the compiler of this draft.

| Issue | What a project sees |
| --- | --- |
| #474 | A keyframe with a longhand before its shorthand loses the longhand. In `application-order`, a longhand before `$use` drops the same one of the set. |
| #475 | The types accept a resource of the wrong kind in an `animation` tuple, which the compiler refuses. * A chain of 2,000 resources ends in `PMS_SESSION_INTERNAL`. |
| #478 | The stylesheet holds the keyframes of a private resource, also when no page uses it. Someone who guesses its name can confirm it. |
| #479 | A condition with both `all` and `marker` ignores the marker. A relationship can win over an own state in `:not()` or `:has()`. A wrong marker name is refused without the rule for names. |
| #482 | An ellipsis and a line clamp on one element show one line. An ellipsis has no effect on an inline element. * A property that `propertyDomains` can open is reported as a missing capability of the compiler. * |
| #488 | An empty condition map, `{ value: {} }`, is dropped without an error. A typing error in a `propertyDomains` key does not suggest the opt-in properties. With an entry for `gridTemplateColumns`, the compiler refuses `tracks` and the types still offer them. * |
| #489 | Two border records on one element do not follow the order of writing. |
| #493 | With declared targets, `paintOrder`, the `fill-box` and `stroke-box` clips, a repeating radial gradient with a `center`, and the `grab` cursor on Android WebView are refused as unknown. The types accept some shapes and dash lists that the compiler refuses. * |
| #506 | See the fault above. |

#481 is an unstable test of this repository. A project does not meet it.

## Migration from Alpha 1

Each row was found by running `0.1.0-alpha.1` from npm and the compiler of this
repository on the same input, unless it says otherwise. "Refused" means that a
project that was valid does not build. Regenerate all artifacts together: the
manifest and the generated types change. The nested-width rows compare against
the previous Alpha 2 draft.

These did not change: the pilot application and the two valid fixture projects of
Alpha 1 give the same CSS rules, and so do the five layout patterns. The 29 invalid
fixtures are still refused, one of them with another code (last table).

### Pages

| With Alpha 1 | What is seen now | Write instead |
| --- | --- | --- |
| A raw key in a style: `':hover': { opacity: 1 }`, `'@media (min-width: 40rem)': {}` | `PMS_UNKNOWN_CONDITION`, `conditions.raw-key` | Declare `hover: ':hover'` in `conditions`, then `_hover: { opacity: 1 }` |
| `opacity: 0.33`, `flexGrow: 1.5`, `flex: 13` | `PMS_FORBIDDEN_VALUE`, `structural-domain`. The defaults are steps of 0.05, and integers from 0 to 12 | An admitted number, or `propertyDomains: { opacity: { values: [0, 0.33, 1] } }` |
| `marginBlockStart`, `paddingBlockStart`, `insetBlockStart` | Output changes: the logical property, no longer the top side. In all three style resolutions | `marginTop`, `paddingTop`, `top` for the physical side |
| `marginBlockEnd`, `paddingBlockEnd`, `insetBlockEnd` | Output changes in the default style resolution: the logical property, no longer the bottom side | `marginBottom`, `paddingBottom`, `bottom` |
| `marginTop` and `marginBlockStart` on one element | Output changes: the physical one wins. With Alpha 1 the later one won | One of the two |
| `userSelect: 'none'` | Output changes: `-webkit-user-select` comes before `user-select` | Nothing |
| Two breakpoints in `rem` or `em` that match together on one property, also in range syntax | Output can change: the larger `min-width` wins, and the smaller `max-width`. With Alpha 1 the declared value could decide | Nothing. Check the page on a wide and on a narrow screen |
| A breakpoint in `rem` or `em` with one in `px`, on one property | The same, with `1rem` as `16px`, and the warning `PMS_MIXED_WIDTH_UNITS` | Both in one unit |
| Widths that share other conditions, such as `dark: { medium: '24px', wide: '20px' }` | The rules apply in width order. On a wide dark screen the value is `20px` | Check the page below, between and above the breakpoints |
| Widths that share a container, such as `box: { wide: '20px', medium: '24px' }` | Both queries keep their width tests. Previously one query subtracted the other and could become `@media not all`. The class for a rewritten query changes because its query is part of the class identity | Regenerate the stylesheet and compiled pages together |
| Nested ranges with equal lower ends, such as `(30em <= width <= 48em)` and `(30rem <= width <= 40rem)` in dark mode | The range ending at `40rem` wins where both match. This also applies to nested ranges in `px` | Check the page inside the overlap |
| Equal-weight nested arms with different conditions, such as `small.medium` and `small.portrait` with `small` and `medium` as maximum widths | Their order can change when width rules are grouped | Give the overlap its own arm if it needs a specific value |
| A breakpoint in `rem` or `em` with a media condition without a width, such as `prefers-contrast`, on one property | Output can change: the condition without a width wins, as it does with `px` | Nothing, or nest them to choose the value |
| `:focus-visible` or `:focus-within` with `:hover` on one property | Output changes: the focus state wins. With Alpha 1, `:hover` won | Nothing, or nest `hover` in the focus condition to give it back its place |

### Definition

| With Alpha 1 | What is seen now | Write instead |
| --- | --- | --- |
| A token value with `var()`, `env()`, `url()`, `attr()`, `round()` or a gradient function, `!important`, a comment, an escape or a brace, also when no page uses the token | `PMS_FORBIDDEN_VALUE`, `value-safety.*` | The plain value. `ref` for an alias, a `gradient` resource for a gradient. Keep `env()` and URLs in another stylesheet |
| A token group that is not CSS, such as a breakpoint `(min-width: 3px)` | `PMS_FORBIDDEN_VALUE`, `value-safety.token-kind` | A condition |
| A negative length on a padding, a gap, a radius or a font size, also in one theme only | `PMS_FORBIDDEN_VALUE`, `category-strict` | A token of zero or more. Margins and offsets keep negative ones |
| A `spacing` token `auto` on a padding, or one that holds a color | The same | A length. `auto` stays valid on margins |
| A `spacing` token `'8'`, a duration `'0'` or `'120'` | The same: no unit | `'8px'`, `'0s'`, `'120ms'` |
| More than four decimals, such as `0.00938em` or `1.33333` | The same, reason `precision` | `0.0094em`, `1.3333` |
| A recipe with one of these values or a raw key, also when no page uses it | The same codes, with the rule `definition.recipes.css.*` | As above |
| A condition `[data-open] [data-part]` or `[data-step=2]` | `PMS_UNKNOWN_CONDITION`, `definition.conditions.shape`, also when it is not used | `[data-open] &` on the part itself, `[data-step="2"]` |
| A condition with `::before:hover`, `:where(.x) &`, `:has(:has(a))`, `:not(> a)`, an `s` flag or a list in `@supports selector()` | The same | One selector on the element, with the pseudo-element last. An ancestor is an attribute or a marker |
| A condition with `::part()`, `:host()`, `@layer` or `@starting-style` | `PMS_UNKNOWN_CONDITION` | Keep the rule in another stylesheet |
| `@media (min-width: calc(40rem + 2rem))` | `PMS_UNKNOWN_CONDITION`, `value-safety.function-not-approved` | `@media (min-width: 42rem)` |
| `@supports (color: oklch(0 0 0))` | The same | Keep the test in another stylesheet. A color token can hold `oklch()` |
| A condition named `base` | `PMS_UNKNOWN_CONDITION` | Another name |
| `[data-open] &` | Output changes: the rule now matches. Alpha 1 wrote a selector that never matches the element | Nothing. Check the page: the style starts to apply |
| A list such as `:hover, :focus-visible` | Output changes: each arm keeps the class. With Alpha 1 the second arm had no class, so it matched any element of the page | Nothing. Check the page: the style stops applying elsewhere |
| A condition object with `marker` and `relation`, which Alpha 1 ignored | `PMS_UNKNOWN_CONDITION` until `markers` declares the name | `markers: ['card']`, then `props(markers.card, …)` on the other element |
| A field `resources`, `propertyDomains`, `enhancements`, `markers` or `meta`, which Alpha 1 ignored | Read and checked, with the code of its area | The documented form, or another name |
| A token group named `meta` | `PMS_INVALID_METADATA`, `metadata.unsupported-position` | Another name |
| A function, a `Date` or a class instance anywhere in the definition | `PMS_INVALID_DEFINITION`, `definition.shape` | Plain data |
| An empty `systemId`, or one over 128 bytes | `PMS_INVALID_DEFINITION`, `definition.system-id` | 1 to 128 bytes |
| `{ value: token('colors.ink') }` in a theme | Output changes: the override applies. Alpha 1 dropped it | Nothing, or remove the override |
| A conditional token with two widths under the same media or supports test | Its branches and emitted variable rules follow width order, such as `dark.medium` before `dark.wide`. Mixed `px` and font-relative widths can warn | Use one unit for both widths |

### Configuration, hosts and tools

Rows with a star were read in the sources, the types or the changelog, and not run
here.

| With Alpha 1 | What is seen now | Write instead |
| --- | --- | --- |
| `engineOptions` with `debug`, `enableMinifiedKeys`, `enableLTRRTLComments`, `legacyDisableLayers`, `useLegacyClassnamesSort`, `propertyValidationMode: 'warn'`, an unknown name, or a `classNamePrefix` that starts with a digit | `PMS_UNSUPPORTED_FEATURE`, `project.engine-options` | [The closed list](../reference/compiler-api.md#migrating-from-removed-surfaces) |
| No `targets` | New warnings for CSS that the default browsers lack. The build stays valid | Nothing. With `targets`, they are errors |
| Rsbuild: Lightning CSS rewrote and minified the stylesheet for the browsers of the application | Output changes: the stylesheet is delivered as the compiler wrote it, without color fallbacks | Choose colors that the browsers have |
| Next with webpack: the PostCSS plugins of the application ran on the stylesheet * | Output changes: they no longer do. Next still minifies it | Put the need in the definition |
| `pms-build` | The command is gone | `pandamstyle-agent check` and `publish`, on Linux. See [the table of each case](../reference/agent-cli.md#build-without-a-host) |
| `formatDiagnostic` | No longer exported | The fields of the diagnostic |
| `onDiagnostics` of `withPandamStyle` * | `PMS_UNSUPPORTED_FEATURE` | `check` on the attached owner |
| The page overlay and the four events of the Vite server that fed tools * | Gone. `pandamstyle:css-update` stays | `session.status` and `check` |
| A `TypeError` of the SDK * | A `PmsError` | [Its code](../reference/compiler-api.md#expected-errors-of-the-sdk) |
| `pandamstyle-next` exits with 1 * | A JSON record and the statuses 40 to 43 | [The record](../reference/compiler-api.md#failures-of-pandamstyle-next) |
| `manifest.supportedProperties`, manifest version 1 | `manifest.properties.byProperty`, version 3 | Read the new field |
| The types take any `number` for `opacity` and the flex factors | They list the admitted numbers | An admitted number |
| `PMS_TOKEN_NOT_PUBLIC` for a private token in a page | `PMS_UNKNOWN_TOKEN`, the same as for a missing one | Test the new code |
| The rule `supported-properties` | A suffix, such as `supported-properties.not-admitted` | Test the code, not the rule |

### Areas without a change

These were compared, and no refusal and no other output was found:

- Every literal that Alpha 1 lists for a property, one at a time. Only `userSelect`
  has other CSS.
- The order of the other properties, in one style that holds all of them, for the
  three style resolutions, with and without CSS layers.
- The order of 40 conditions on one property, except the two focus states and the
  widths in `rem` or `em`.
- Token values of the color, font family, shadow and easing categories, 30 in all.
- Slots, compound variants, theme parents and `useCSSLayers`, in the fixtures.

Not compared: the runtime in a page, the development servers, source maps, and Next
builds.

## Before a publication

The [Alpha 1 procedure](alpha1.md#final-publication-procedure) and its rollback rules
apply, with the version that the maintainer chooses and with
`@pandamstyle/agent` as a sixth package. Its dependency on the compiler puts it after
`@pandamstyle/compiler`. Still open for this version, from #459:

- The host modes, the performance budgets and the size budgets with the exact
  archives.
- The coverage and the migrated pages with the same archives.
- The review of this text, and the approval of the maintainer.
