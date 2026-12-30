# Property values

See the [definition format](definition-format.md) for the authoring structure.

## Property domains

Each property has one finite domain: token categories (`gap`), literal values
(`display`), or both (`width` can admit a `sizes` token or `'auto'`). The
compiler sets the default domains, and not all CSS is supported. The generated
module exports those of the project in `manifest.properties.byProperty`.

`propertyDomains` replaces the domain of a property, for recipes and pages
alike. A member that the entry does not restate is no longer admitted.

```js fragment:definition
propertyDomains: {
  width: { values: ['auto', 'min-content'] }, // approve
  display: { values: ['flex', 'inline-flex', 'grid', 'none'] }, // narrow
  opacity: { values: [0, 0.8, 1] }, // finite numbers
},
```

- Use `values`, `tokens`, or both. Replace `range` with explicit values.
  Defaults are 0 to 1 in 0.05 steps for `opacity` and integers 0 to 12 for
  `flex`, `flexGrow` and `flexShrink`.
- List canonical literals such as `'18px'` or `'0'`, or explicitly approve
  `inherit`, `initial`, `unset` or `revert`.
- It cannot remove what a pattern emits, and one invalid entry refuses the whole
  definition.

Use `ref` for token aliases. Values refuse `var()`, `url()`, comments, escapes,
rule delimiters and `!important`. Numeric tokens must fit the property in every
theme. A `-4px` spacing token works on margins and offsets.

### Removals and CSS-wide keywords

`null` removes a declaration. In the last style of `props`, in a recipe variant or in a
declaration set, `marginLeft: null` takes away what an earlier one declared for
`marginLeft` under the same condition, and declares nothing. The cascade then decides:
a `margin` of the element, inheritance, or the browser.

- `{ hover: null }` removes only the `hover` arm of the property.
- In `application-order` and `legacy-expand-shorthands`, `margin: null` also removes
  the longhands that `margin` expands to.
- A property that the style could not declare, a component of a composite and
  `undefined` are refused.

`inherit`, `initial`, `unset` and `revert` are declarations: they win and lose as any
other value, and each property has to approve them. Two values are never approved.

- `revert-layer`: its result would change between native and lowered layers, and with
  the other rules of the project.
- `all`: it would reset what every other class of the element declares, in an order that
  no conflict rule describes. Write `null`, or a keyword on one property.

### Importance and the CSS of others

No style, token, condition or resource can hold `!important`, and the compiler never
emits it. The refusal has the reason `important`. Important declarations reverse the
order of the cascade layers: a shorthand would win over its longhands and a base value
over its states, and only where layers are native.

A stylesheet that the compiler did not write can still win over it:

- With `useCSSLayers`, a rule outside every layer wins, whatever its selector. Put it
  in a layer that comes before those of PandamStyle.
- Without layers, the more specific selector wins. A single class of another stylesheet
  loses to a longhand of PandamStyle.
- An `!important` rule wins in both cases.

[Global rules and the reset](#global-rules-reset-fonts-and-counters) are weaker than
every class. Their section says how the CSS of others meets them.

### Typed scalar tokens

Typed scalar tokens are written by the definition author. A page selects a
public token or an approved literal or keyword from its property domain.

| Category | Properties | Value of the token |
| --- | --- | --- |
| `sizes` | Physical and logical width and height, their min/max forms, and `flexBasis` | A nonnegative length or percentage, unitless zero, a supported dimension expression, or a size keyword allowed by the property |
| `opacities` | `opacity` | A number from 0 to 1 or a percentage from 0% to 100% |
| `zIndices` | `zIndex` | A bounded signed integer |
| `borderWidths` | Physical and logical border widths, and `outlineWidth` | A nonnegative length or unitless zero |
| `ratios` | `aspectRatio` | A positive number or two positive numbers separated by `/` |
| `transforms` | `transform` | `none`, or checked `translate`, `translateX`, `translateY`, `rotate` and `scale` functions |
| `filters` | `filter` | `none`, or checked `blur` and `grayscale` functions |

The last column is what a token holds, not what a property takes. A token can hold
`none`, but `transform: 'none'` and `filter: 'none'` are refused until an entry
approves the literal. The entry replaces the domain, so name the category again, which
needs a declared token:

```js
import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'acme-keys@1',
  tokens: { transforms: { pressed: { value: 'translateY(1px)' } } },
  conditions: { active: ':active', reducedMotion: '@media (prefers-reduced-motion: reduce)' },
  propertyDomains: { transform: { values: ['none'], tokens: ['transforms'] } },
  recipes: {
    key: {
      base: {
        transform: { active: token('transforms.pressed'), reducedMotion: 'none' },
      },
    },
  },
};
```

For example, declare `sizes: { measure: { value: '62ch' } }` and use
`maxInlineSize: token('sizes.measure')` in a page, state or recipe.
Length units include viewport and container units. Size expressions can nest
`calc`, `min`, `max` and `clamp`, with compatible dimensions for sums,
products by a number and division by a nonzero number. Every resolved base and
theme value must fit its property. Use `ref` for a whole-value alias.

### Layout domains

A layout value beyond the defaults is admitted by `propertyDomains`, like any
other. These properties have no default at all, so a page cannot use them until
the definition approves a value: `visibility`, `contentVisibility`, `contain`,
`isolation`, `flexWrap`, `order`, `alignContent`, `justifyItems`,
`justifySelf`, `placeItems`, `placeContent` and `placeSelf`. Until then they
are absent from the manifest and the types.

```js fragment:definition
propertyDomains: {
  flexWrap: { values: ['nowrap', 'wrap'] },
  position: { values: ['relative', 'absolute', 'sticky', 'fixed'] },
  minBlockSize: { values: ['0', '50%', 'min-content'] },
},
```

- Every width and height row, physical or logical, takes a nonnegative length
  or percentage, `auto` or `none` as CSS has it, `min-content`, `max-content`,
  `fit-content` and `stretch`, and `sizes` or `spacing` tokens.
- A logical margin, padding or inset longhand takes what the physical one takes:
  margins and insets are signed and take `auto`; padding is neither.
- Each alignment property takes its own keywords. The `safe` and `unsafe`
  positions and anchor centering are not admitted. A `place*` shorthand takes
  one keyword that both of its longhands take.
- A `spacing` token that holds a keyword is usable only where the property
  takes it: `auto` on margins and insets, `normal` on gaps. One that holds a
  colour, a list or a function that gives no length is usable on none of them.
- An `alignItems` or `justifyContent` override must keep the values that the
  patterns emit.
- In the default style resolution, block and inline longhands emit their logical
  property, so they follow the writing mode. `application-order` and
  `legacy-expand-shorthands` still emit the bottom side for
  `marginBlockEnd`, `paddingBlockEnd` and `insetBlockEnd`.

A color property approves only the color literals of its standard domain, such as
`transparent` or `CanvasText`. Any other color, a system color such as `Mark`
included, is refused as a literal: declare it as a token in `tokens.colors`.

A value that the browser targets of the project lack is refused by the target
diagnostic. On the default targets this includes `stretch`,
`contentVisibility` and `last baseline` on `alignContent`.

That diagnostic gives the key for an `enhancements` policy. For a keyword that a
color token holds, it has the name of the token in the definition, for example
`value:token(colors.mark)/mark`, and stays the same when the class prefix or the
hash changes. A policy is refused when its token is not declared, after a rename
for example, or when its key has a generated name, such as
`value:--x1v26g0l/mark`.

Scrolling, tables, columns and containers work the same way. No default
has `overflowX`, `overflowY`, `overflowBlock`, `overflowInline`,
`overflowClipMargin`, `overscrollBehavior` and its axes, `scrollSnapType`,
`scrollSnapAlign`, `scrollSnapStop`, `scrollbarGutter`, `scrollBehavior`,
`scrollMargin` and `scrollPadding` in every form, `tableLayout`, `captionSide`,
`emptyCells`, `columns`, `columnCount`, `columnWidth`, `columnFill`,
`columnSpan`, `breakBefore`, `breakAfter`, `breakInside`, `orphans`, `widows`,
`containerType` or `containerName`.

```js fragment:definition
propertyDomains: {
  overflowY: { values: ['auto', 'hidden'] },
  scrollSnapType: { values: ['y mandatory'] },
  scrollPaddingBlockStart: { tokens: ['spacing'] },
  containerName: { values: ['card'] },
  containerType: { values: ['inline-size'] },
  display: { values: ['flex', 'grid', 'inline-flex', 'table', 'table-cell'] },
},
```

- `scrollMargin` takes lengths, negative ones included. `scrollPadding` takes
  `auto`, or a length or percentage of zero or more. Both take `spacing` tokens.
- `containerName` takes one identifier that the definition chooses. A condition
  such as `@container card (min-width: 20rem)` queries it; nothing checks that
  the two names agree.
- `display` can approve the table values.
- A physical axis wins over a logical one, and a longhand over its shorthand.
  `overflow: visible` beside a scrolling axis computes to `auto`.
- `application-order` and `legacy-expand-shorthands` refuse `overflowBlock`,
  `overflowInline`, `scrollMarginBlockStart` and `scrollMarginBlockEnd`, which
  they would write on a physical side.
- On the default targets the logical overflow axes, `overflowClipMargin`, the
  `overscrollBehavior` axes, `orphans`, `widows` and `breakBefore: avoid` give
  the target diagnostic.

### Grid flow and placement

`gridAutoFlow`, `gridRow`, `gridColumn`, `gridArea`, `gridRowStart`,
`gridRowEnd`, `gridColumnStart` and `gridColumnEnd` have no default. Approve
the values that pages need. Tracks and areas are
[resources](#grid-tracks-and-areas).

```js fragment:definition
resources: {
  page: { kind: 'areas', value: [['nav', 'main'], ['nav', 'foot']] },
},
propertyDomains: {
  gridAutoFlow: { values: ['row', 'row dense'] },
  gridColumn: { values: ['auto', 'span 2', '1 / -1'] },
  gridArea: { values: ['auto', 'nav', 'main', 'foot'] },
  gridRowStart: { values: [2] },
},
```

- A line is `auto`, a number from 1 to 1000 or -1 to -1000, a name, a number
  and a name (`'2 mark'`), or a span of at least 1 (`'span 2'`, `'span mark'`).
  A lone number is a number, not a string. `gridRow` and `gridColumn` take one
  or two lines, `gridArea` up to four, separated by `' / '`.
- An `areas` or `tracks` resource of the definition must define each name, or
  the approval is refused with `property-domains.unresolved-name`. The
  area `'main'` gives the lines `'main-start'` and `'main-end'`, so `'main'` and
  `'main-start'` resolve, and `'span main'` does not.
- The compiler does not know the parent of an element. Check that the parent
  uses the layout that defines the name: CSS puts an item with an unknown name
  in an implicit track, without an error.
- In the default style resolution `gridRowStart` wins over `gridRow`, and
  `gridRow` over `gridArea`, in any order. In the two others the last one wins.
  Undo a placement with `'auto'` on the same property.
- `grid` and `gridTemplate` are refused. Group a layout in a `declarations`
  resource.

### Text flow, ellipsis and clamp

`textAlign` and `whiteSpace` have a default domain. The properties below have
none: a project has one only when `propertyDomains` approves a member.
`verticalAlign`, `textIndent` (also with `spacing` tokens), `wordBreak`,
`overflowWrap`, `hyphens`, `textOverflow`, `lineClamp`, `textWrap`,
`textWrapStyle`, `textWrapMode` and `whiteSpaceCollapse`.

```js fragment:definition
propertyDomains: {
  lineClamp: { values: [2, 3, 'none'] },
  textOverflow: { values: ['ellipsis', 'clip'] },
  overflowWrap: { values: ['anywhere', 'break-word'] },
  textIndent: { values: ['2em'], tokens: ['spacing'] },
},
```

`verticalAlign` acts on inline and table-cell elements. `hyphens: 'auto'` needs
the element's language in the markup.

`textOverflow` and `lineClamp` set what their values need, whatever those
properties' domains, and take no CSS-wide keyword.

| Page value | Declarations |
| --- | --- |
| `textOverflow: 'ellipsis'` | `overflow: hidden`, `white-space: nowrap`, `text-overflow: ellipsis` |
| `textOverflow: 'clip'` | `overflow: revert`, `white-space: revert`, `text-overflow: clip` |
| `lineClamp: 3` | `display: -webkit-box`, `-webkit-box-orient: vertical`, `overflow: hidden`, `-webkit-line-clamp: 3` |
| `lineClamp: 'none'` | `display: block`, `overflow: visible`, `-webkit-line-clamp: initial` |

- `'clip'` undoes `'ellipsis'`, also under a condition.
- A page's own `display`, `overflow` or `whiteSpace` wins over these. Beside
  `lineClamp`, declare no `textOverflow`, and no `display` but `'none'`.
- Neither breaks words: add `overflowWrap: 'anywhere'` for long ones.
- Both need `property-specificity`; elsewhere only `'clip'` compiles, alone.
- The default browser targets refuse `textWrapStyle`, `textWrapMode`,
  `whiteSpaceCollapse`, and `textWrap` other than `'balance'`. Write
  `textWrap: 'balance'` to balance lines and `whiteSpace` to control wrapping
  and spaces. `'pretty'` has no equivalent.
- An explicit `whiteSpace` decides whether text wraps, over `textWrap`.

### Fonts, lists, generated content and writing modes

No row here has a default; approve members through `propertyDomains`. Several
keywords have one spelling, in the order of CSS; a refusal gives it.

| Rows | Values |
| --- | --- |
| `fontStretch` | a width keyword such as `condensed`, or a percentage |
| `fontStyle` | also `oblique`, without an angle |
| `fontVariantNumeric` | `normal`, or `lining-nums` or `oldstyle-nums`, `proportional-nums` or `tabular-nums`, `diagonal-fractions` or `stacked-fractions`, `ordinal`, `slashed-zero` |
| `fontVariantCaps`, `fontVariantLigatures`, `fontVariantEastAsian`, `fontVariantPosition` | the CSS keywords |
| `fontVariantAlternates` | `'normal'`, `'historical-forms'` |
| `fontKerning`, `fontOpticalSizing`, `fontSynthesisWeight`, `fontSynthesisStyle`, `fontSynthesisSmallCaps` | the CSS keywords |
| `textDecorationLine` | `none`, or `underline`, `overline` and `line-through` |
| `textDecorationStyle`, `textDecorationSkipInk`, `textUnderlinePosition` | the CSS keywords |
| `textDecorationThickness` | `auto`, `from-font`, a length or percentage of 0 or more, `spacing` tokens |
| `textEmphasisStyle`, `textEmphasisPosition` | `none`, or `filled` or `open` with a shape; `over` or `under`, then `right` or `left` |
| `textEmphasisColor` | as `color`, `colors` tokens |
| `textTransform`, `textRendering`, `textAlignLast`, `lineBreak` | the CSS keywords |
| `tabSize`, `wordSpacing` | a number or length of 0 or more; `normal` or a length |
| `listStyleType`, `listStylePosition` | a counter style of CSS or `none`; `inside`, `outside` |
| `quotes` | `auto`, `none` |
| `content` | `normal`, `none` |
| `counterReset`, `counterIncrement`, `counterSet` | `none` |
| `writingMode`, `textOrientation`, `textCombineUpright` | the CSS keywords; `none`, `all` |
| `direction`, `unicodeBidi` | the CSS keywords |
| `rubyPosition`, `rubyAlign` | `over`, `under`; the CSS keywords |

A structure is a named resource that the definition writes and a page selects:

```js fragment:definition
conditions: { before: '::before' },
propertyDomains: {
  fontVariantNumeric: { values: ['tabular-nums', 'tabular-nums slashed-zero'] },
  content: { values: ['none'] },
},
resources: {
  alternates: { kind: 'fontFeatures', value: [['ss01', 1], ['cv05', 2]] },
  grade: { kind: 'fontVariations', value: [['GRAD', 88]] },
  french: { kind: 'quotes', value: [['«', '»'], ['“', '”']] },
  section: { kind: 'counter', value: { start: 0, step: 1 } },
  figure: { kind: 'counter', value: {} },
  chapter: {
    kind: 'counterGroup',
    value: [
      ['$resource', 'section'],
      { counter: ['$resource', 'figure'], value: 0 },
    ],
  },
  number: {
    kind: 'content',
    value: [
      { counters: ['$resource', 'section'], separator: '.', style: 'decimal' },
      ' ',
    ],
  },
},
recipes: {
  steps: {
    slots: ['list', 'item'],
    base: {
      list: { counterReset: ['$resource', 'section'] },
      item: {
        counterIncrement: ['$resource', 'section'],
        content: { before: ['$resource', 'number'] },
      },
    },
  },
},
```

- **Fonts.** Use the property before the feature: `fontVariantNumeric`, not `tnum`, and
  `fontWeight` or `fontStretch`, not the axes `wght` or `wdth`. `fontFeatures` and
  `fontVariations` are for a tag that no property has. One of them replaces every tag of
  an earlier one. A web font needs `stretch` in its [face](#global-rules-reset-fonts-and-counters).
- **Counters.** A counter is a resource, so an undeclared name is refused where it is
  written. `counterReset` and `counterSet` write its `start`, `counterIncrement` its `step`.
  `counterGroup` changes several on one element, or gives one another integer. Its CSS
  name is made by the compiler: do not refer to it. Put `counterReset` on the parent of
  the elements that count, because browsers differ for siblings.
- **Content.** The parts are a text, `{ counter, style }`, `{ counters, separator, style }`,
  `{ quote }` (`open`, `close`, `no-open`, `no-close`) and `{ attr }`: a `data-*` name,
  `'aria-label'`, `cite`, `datetime`, `href`, `lang` or `title`. A `style` is a counter style of
  CSS or a `counterStyle` resource. A page writes no text. Images are not admitted yet.
- **Text** keeps every character as text. Refused: control characters except a new line, half
  of a character, the invisible characters that open or close a direction, `</`, `<!`, and
  more than 512 characters. The text is in the stylesheet, also that of a private
  resource: never put a secret there.
- **Assistive technology.** A screen reader can read generated text and list markers, or
  skip them, so the page must be complete without them. For an ornament, end the
  list with `{ alt: '' }`. Firefox 121 lacks it and then drops the declaration, so
  the default browser targets refuse it. The definition can accept that with an
  `enhancements` entry for `property:content/alt-text`: give the text without `alt` as
  the base, and the other one under `@supports (content: "x" / "y")`.
- **Direction.** Write `dir` in the markup, or `<bdi>` around a name. `dir` isolates the
  text, works without the stylesheet and matches `:dir()`. `direction` changes the layout
  only: use it for an element whose markup is not yours.
- `writingMode` turns the lines; sizes and spacing follow with logical properties such as
  `inlineSize`. A native control becomes vertical from Chrome 124.
- The default browser targets refuse `rubyAlign`, `'sideways-rl'` and `'sideways-lr'`,
  `'full-width'` and `'full-size-kana'` of `textTransform`, `all` of `textDecorationSkipInk`, and
  `sub` and `super` of `fontVariantPosition`, which Chrome and Safari do not draw when the font
  lacks them.

### Order of conditions

When two conditions match, their place in the map or the block does not decide which
one wins for a property. Their weight does. From light to heavy: `@supports`, the
pseudo-classes, `@media`, `@container`, an attribute such as
`[aria-disabled="true"]`, a pseudo-element.

- Common pseudo-classes, from light to heavy: `:checked`, `:invalid`, `:hover`,
  `:focus-within`, `:focus`, `:focus-visible`, `:active`, `:disabled`. So `disabled`
  wins over each state of a pointer or a keyboard, and `[aria-disabled="true"]` does
  too. To give the combination a value, write `disabled: { base, active }`.
- Two media conditions have the same weight. For widths in `px`, `rem` or `em`, the
  larger `min-width` wins, and the smaller `max-width`. A `max-width` wins over a
  `min-width`. `(width >= 48rem)` is a `min-width`, and `(width > 48rem)` wins over it.
- The same order applies when two width queries share the same other conditions.
  For example, inside one dark-mode condition, `wide` at `48rem` wins over
  `medium` at `30rem` on a wide screen.
- A range in `rem` or `em`, such as `(30rem <= width <= 48rem)`, wins over a
  single end. The same holds for a range in `px` inside shared conditions.
  Of two ranges in one unit, the larger lower end wins, then the smaller upper end.
  `not (max-width: 30px)` is a lower end.
  Without nesting, a range in `px` wins over a range in `rem` or `em`, and an
  `em` lower end wins over an equal `rem` lower end before the upper end is checked.
- `1rem` and `1em` count as `16px`, the default of browsers. A reader can set another
  font size. For example, `32rem` is narrower than `480px` at a font size of
  `14px` and wider at `16px`. No fixed order works for both readers. The warning
  `PMS_MIXED_WIDTH_UNITS` names the first style, recipe or token where such a pair
  meets on one property. Write both widths in one unit.
- A media condition without a width, such as `prefers-contrast`, wins over a query of
  one width, also when both are inside the same condition.
- Two media conditions without a width take the order of what they ask, from light to
  heavy: a height, a ratio or a resolution, `orientation`, hover and pointer, `update`,
  `scripting`, `display-mode`, `color-gamut`, `dynamic-range`, `prefers-reduced-data`,
  `prefers-color-scheme`, `prefers-reduced-transparency`, `prefers-reduced-motion`,
  `prefers-contrast`, `inverted-colors`, `forced-colors`, `print`. So `forced-colors`
  wins over `prefers-contrast`. A larger minimum wins, and a smaller maximum.
- Two `@container` conditions follow the same rule for sizes: a height, then a width.
  `style()` wins over a size, and `scroll-state()` over both.
- A guard does not change the order of the states: `:active:not(:disabled)` wins over
  `:hover:not(:disabled)`. When two selectors have one weight, the states that must
  hold on the element decide, the heaviest first, then those of another element, as in
  `:has(:active)`. A state inside `:not()` does not count. A list counts as its
  heaviest state. The specificity of CSS stays: `:hover:not(:disabled)` wins over a bare
  `:active`, so write the same guard on each state.
- Two `@supports`, two attributes, or two selectors with the same states, take the
  alphabetical order of their CSS text: the later one wins.
- Two widths that cannot be compared, such as the list `(min-width: 48rem), print` or a
  width in `cm`, take the alphabetical order of their CSS text too.
- The declared value never decides between two conditions.

The weights of nested conditions add up, so a nested condition wins over each of its
parts, and `hover: { active }` wins over `disabled`. Write the value for both conditions inside one of them:

```js fragment:definition
conditions: {
  active: ':active',
  disabled: ':disabled',
  medium: '@media (min-width: 30rem)',
  wide: '@media (min-width: 48rem)',
  moreContrast: '@media (prefers-contrast: more)',
  forcedColors: '@media (forced-colors: active)',
},
recipes: {
  key: {
    base: {
      opacity: { active: 0.8, disabled: { base: 0.5, active: 0.4 } },
      padding: {
        base: token('spacing.sm'),
        medium: { base: token('spacing.md'), wide: token('spacing.sm') },
      },
      color: {
        moreContrast: {
          base: token('colors.ink'),
          forcedColors: token('colors.text.primary'),
        },
        forcedColors: token('colors.text.primary'),
      },
    },
  },
},
```

`wide` needs no arm of its own, because `medium` always matches with it.
`forcedColors` needs one: it can match without `moreContrast`.

### Fallback values

The `value` of a token can be a list of 2 to 8 values. The browser uses the last one
that it knows. Write the value that every browser knows first.

```js
export default {
  systemId: 'acme-ui@1',
  conditions: { wide: '@media (min-width: 48rem)' },
  tokens: {
    sizes: { page: { value: ['100vh', '100dvh'], visibility: 'public' } },
    colors: {
      accent: {
        value: { default: ['#3b5bdb', 'oklch(0.55 0.2 264)'], wide: '#2b3a55' },
        visibility: 'public',
      },
    },
  },
};
```

A page writes `token('sizes.page')`. It cannot write a list itself.

- A list stands where one value can: in `tokens`, in a theme, or in an arm. The
  conditions around it decide first, so `wide` wins over both values of `default`.
- It holds strings and numbers. A reference, a condition, a CSS-wide keyword and a
  repeated value are refused with the place in the list. So is a list in
  `fontFamilies`: a font stack is already one.
- Every value passes the checks of the property that uses the token.
- The compiler puts each value after the first under an `@supports` that declares it.
  Two declarations of one custom property would never fall back: a browser accepts any
  text there, and an unknown value then gives the inherited or the initial value.
- A list in `shadows` is tested as a `box-shadow`. A later value with `inset` or a
  spread length passes that test, so it has no fallback in `textShadow`.
- The browser targets require the first value. The others are optional: where a browser
  lacks one, the build reports `PMS_TARGET_ENHANCEMENT_DEGRADED`.

### Conditional token values

The `value` of a token, in `tokens` or in a theme, can be the condition map of a
style. Each arm is a literal or a `token()` of the same category. A map needs a
`default` arm.

```js fragment:definition
themes: {
  brand: {
    tokens: {
      colors: {
        text: { primary: { value: { default: token('colors.ink'), wide: '#2b3a55' } } },
      },
    },
  },
},
```

A token can use the conditions made only of `@media` and `@supports`. The compiler
declares a token on the root and on theme elements, so a selector, a marker or a
container query would not test the element that uses the token. It refuses them: use
that condition in a style.

- When several arms match, the order is the one of style rules: `@media` weighs more
  than `@supports`, and the weights of nested conditions add up. Widths under the
  same conditions follow width order. Widths under different conditions have no
  defined order. An arm with fewer width conditions wins over one with more, at the
  same weight. When two other arms tie, the later arm wins.
- An arm that refers to a conditional token takes the whole value of that token.
  The arms of the outer map still decide first.
- A theme override replaces the whole value of the token, with its arms.
- An alias of the base keeps the base value of its target. When a theme overrides
  the target and the alias must follow, give the alias a `ref` or a map in that
  theme. A child theme that overrides the target then moves the alias too.
- A theme inside another theme starts again from the base. `themes.base` is the
  reset. Of two themes on one element, the later one applies.
- Every arm of every theme passes the checks of the property or resource that uses
  the token. A cycle through any arm is refused.

A page uses the token as any other. Do not add the same condition around it. The
`conditions` of a token in `manifest.tokens` name the conditions of its own map.

### Borders, outlines and focus

Side widths, styles (`dashed` and `none` when approved), colours and radii exist
as other properties do. These have no default, so `propertyDomains` has to
approve a member: `outlineStyle`, `outlineOffset` (also `spacing` tokens),
`borderCollapse`, `borderSpacing` (also one or two lengths of a `spacing`
token), `borderImageSource` (`none`, and `gradient` resources),
`borderImageSlice`, `borderImageWidth`, `borderImageOutset` and
`borderImageRepeat`.

```js fragment:definition
propertyDomains: {
  outlineStyle: { values: ['solid', 'auto'] },
  outlineOffset: { values: ['-2px', '2px'] },
},
```

- `outline: [{ outlineStyle: 'solid' }]` exists with `outlineStyle`, and
  `borderImage: [{ borderImageSource: 'none' }]` with `borderImageSource`. A
  `borderImage` record offers the approved fields. Both need
  `property-specificity`.
- No style turns the focus ring off: `outlineStyle` has no `none` or `hidden`,
  and it and `outline` take no CSS-wide keyword. A focus shadow adds to the
  browser's ring, which forced colours keep when they drop the shadow.
- A ring for the whole system is a `declarations` resource whose longhands sit
  under a condition that names `:focus-visible`.
- Do not combine two border records that set the same longhand on one element:
  their order is not always the one of CSS (`border` wins over `borderInline`).
  Write one record, and change single values with longhands.

### Interaction and form controls

`cursor`, `touchAction`, `resize`, `appearance`, `accentColor`, `colorScheme`,
`fieldSizing` and `WebkitAppRegion` exist only once `propertyDomains` approves a
value. `userSelect` and `pointerEvents` default to `'none'`: approve `'text'`,
`'all'` or `'auto'` the same way. `caretColor` takes `colors` tokens, and
`'auto'` when approved.

```js fragment:definition
propertyDomains: {
  cursor: { values: ['pointer', 'default', 'not-allowed', 'text'] },
  userSelect: { values: ['none', 'text'] },
  touchAction: { values: ['manipulation', 'pan-x pan-y'] },
  accentColor: { values: ['auto'], tokens: ['colors'] },
},
```

- `cursor` takes the CSS keywords, not images.
- `touchAction` takes `auto`, `none`, `manipulation`, or `pan-x`, `pan-left` or
  `pan-right`, then `pan-y`, `pan-up` or `pan-down`, then `pinch-zoom`, each
  optional and in that order.
- `resize` takes `none`, `both`, `horizontal`, `vertical`, `block`, `inline`.
- `appearance` takes `none`, `auto`, `textfield`, `menulist-button`. Vendor
  forms such as `-webkit-user-select` are written by the compiler, never by a
  page.
- `appearance: 'none'` removes what draws a control. The focus ring stays. A
  checkbox or radio loses its box, its checked mark and, without a size, the
  area a pointer can hit: give it a size and style `:checked`, or keep `auto`.
- `colorScheme` takes `normal`, `light`, `dark`, `light dark`, `dark light`,
  `only light`, `only dark`.
- The default browser targets refuse `fieldSizing` and the one-way pans such as
  `pan-left`.

`WebkitAppRegion` (`'drag'`, `'no-drag'`) is Electron CSS. A definition that
approves it builds only when the declared targets are
`{ profiles: ['pandamstyle:electron@1'] }` and nothing else; otherwise it is
refused with `PMS_TARGET_CAPABILITY_INCOMPATIBLE`.

### Media, shapes and SVG paint

No row here has a default; approve members through `propertyDomains`.

| rows | values | tokens |
|---|---|---|
| `objectFit` | `fill contain cover none scale-down` | - |
| `objectPosition` | one or two of a side, `center` or a length-percentage | - |
| `clipRule`, `fillRule` | `nonzero evenodd` | - |
| `fillOpacity`, `strokeOpacity` | 0 to 1, or 0% to 100% | `opacities` |
| `strokeWidth` | a number or length-percentage of 0 or more | `spacing` |
| `strokeDasharray` | `none`, or one such number or length | - |
| `strokeDashoffset` | any number or length-percentage | `spacing` |
| `strokeLinecap` | `butt round square` | - |
| `strokeLinejoin` | `miter round bevel` | - |
| `strokeMiterlimit` | a number of 1 or more | - |
| `vectorEffect` | `none non-scaling-stroke` | - |
| `paintOrder` | `normal`, or `fill`, `stroke` and `markers` in any order | - |
| `shapeOutside` | `none` | - |
| `shapeMargin` | a length-percentage of 0 or more | `spacing` |
| `shapeImageThreshold` | 0 to 1 | - |

`fill` and `stroke` also take `none` where approved. A number stays an SVG user
unit: the compiler adds no `px`.

A shape or a dash list is a named resource that the definition writes and a page
selects with `['$resource', name]`:

```js fragment:definition
resources: {
  dots: { kind: 'dashArray', value: [1, 4] },
  notch: {
    kind: 'clipShape',
    value: [{ polygon: [[0, 0], ['100%', 0], ['50%', '100%']] }],
  },
  round: { kind: 'floatShape', value: [{ circle: '50%', box: 'margin-box' }] },
}
```

`clipShape` is for `clipPath`, `floatShape` for `shapeOutside` and `dashArray`
for `strokeDasharray`. A shape is one entry: `inset` (1 to 4 offsets, with
`round` radii), `circle` (a radius, with `at`), `ellipse` (two radii, with
`at`) or `polygon` (3 or more points, with `fillRule`), a `box`, both, or
`'none'`. A radius can be `closest-side` or `farthest-side`. Offsets and points
are lengths, percentages or `spacing` tokens. `path()`, URL references and
image shapes are not admitted. CSS applies several of these rows to SVG or
replaced elements only; the compiler does not know the element.

## Composite declarations

Pages and recipes use finite tuples or component records for the composite forms
in `manifest.properties.byProperty`. Examples include `flex: [1, 1, '0%']`,
`paddingBlock: [token('spacing.sm')]` and
`border: [{ borderWidth: '1px', borderStyle: 'solid' }]`. Each supplied
component uses the effective domain of every longhand it sets. A component
record for `font` requires `fontSize` and `fontFamily`.

Omitted record components reset to their CSS initial values. Whole `border` also
resets the border-image properties. `background`, `font`, `animation` and
`transition` reset the constituents listed in their manifest entries. A
shorthand and its expanded form occupy the same property-specificity slot. An
explicit longhand overrides an individual constituent in either source order.
Generated resets are recorded as nonrequired target uses. The components an
author supplies still require their usual target support.

Use the default `engineOptions.styleResolution` of `property-specificity`
for composites. In `application-order` and `legacy-expand-shorthands` the
compiler refuses tuples, component records and the `none` presets for
`flex`, `animation` and `transition` with `PMS_UNSUPPORTED_PROPERTY_FORM`
(`supported-properties.composite-mode`). Use admitted longhands or a native
value such as `flex: 1` or `margin: token('spacing.sm')`. Generated types
describe the vocabulary across modes and may still accept a composite.
The compiler checks the configured mode before emitting any classes.

Use canonical property names. The manifest's `aliases` lists historical
spellings that are refused with a replacement. Composite strings such as
`'1px solid red'` remain refused.

### Named resource selections

An optional `resources` collection declares reusable structured values and
declaration sets. Each entry has a `kind`, a `value` and optional `visibility`
of `public` (the default) or `private`. Names start with an ASCII letter or
underscore and can contain up to 64 ASCII letters, digits, underscores and
hyphens. To alias a resource, use `['$resource', name]` as the value and keep
the same kind.

```js fragment:definition
resources: {
  edge: { kind: 'border', value: [{ borderStyle: 'solid' }] },
  surface: {
    kind: 'declarations',
    value: { border: ['$resource', 'edge'], display: 'flex' },
  },
},
```

| Kind | Checked value | Use in a style |
| --- | --- | --- |
| `shadow` | Ordered layers with `x`, `y`, `color`, optional `blur`, `spread` and boolean `inset` | `boxShadow`, and `textShadow` when no layer has `spread` or `inset` |
| `gradient` | Ordered gradients, each with a `colors` list and the fields below | `backgroundImage` |
| `background`, `mask` | Ordered layers, the first on top, with the fields below | `background`, `mask` |
| `filter` | Ordered filter functions, one in each entry | `filter`, `backdropFilter` |
| `border`, `font`, `animation` | The property’s existing one-item component tuple | `border`, `font`, `animation` respectively |
| `tracks` | [Track list](#grid-tracks-and-areas) | `gridTemplateColumns`, `gridTemplateRows` |
| `autoTracks` | Track sizes, without repeat or names | `gridAutoColumns`, `gridAutoRows` |
| `areas` | Rows of area names | `gridTemplateAreas` |
| `declarations` | A style rule with ordinary declarations, named conditions and optional `$use` | `$use` |
| `keyframes` | A record of declarations keyed by `from`, `to` or offsets from `0%` to `100%` | `animationName` or the `animationName` component of an animation tuple. A `propertyDomains` entry for `animationName` [shuts them out](#resources-and-property-domains) |
| `counterStyle` | [A counter style](#global-rules-reset-fonts-and-counters) | `listStyleType` |
| `fontFeatures`, `fontVariations` | [`[tag, number]` pairs](#fonts-lists-generated-content-and-writing-modes) | `fontFeatureSettings`, `fontVariationSettings` respectively |
| `counter`, `counterGroup` | `{ start, step }`; a list of counters | `counterReset`, `counterIncrement`, `counterSet` |
| `quotes`, `content` | Pairs of marks; a list of parts | `quotes`, `content` respectively |
| `global`, `fontFace` | [Rules and fonts of the system](#global-rules-reset-fonts-and-counters) | None. Only the definition uses them |

Shadow lengths use zero or a `spacing` token with a single length in every
theme. Blur is nonnegative. Shadow and gradient colors use `colors` tokens.
Each gradient has two to sixteen colors, and each structured layer list has
one to sixteen layers. Keyframes use static declarations and unique offsets.

`animationName` takes only a `keyframes` resource, declared as `pulse` is
[below](#resources-and-property-domains). There is no built-in animation, and a
written name such as `'spin'` is refused, also when another stylesheet defines it.
The stylesheet has an `@keyframes` rule only when a style that names it is
published. Its name comes from the emitted frames: two equal animations are one
rule, and an edit of a frame gives another name. A frame refuses `!important`, a
condition and an `animationName`. By default a longhand wins over its shorthand in
a frame, as in a style.

An undeclared, incompatible or cyclic reference stops compilation. A public
resource cannot reference a private resource or select a private token.
Recipes can use private resources for their compiled styles. The generated
resource vocabulary contains only public names, kinds and properties.
In page code, private and undeclared names receive the same diagnostic.

Find public resources and their applicable properties in `manifest.resources`
when the definition declares them. Select one with a static `['$resource', name]`
tuple in the applicable property. A declaration set uses `$use` in the same
position as an ordinary declaration. Put selections inside a named condition
when they should apply only under that condition.

For the definition above, select the set in a style with
`$use: ['$resource', 'surface']`. The generated types include public resource
names and their applicable properties.

Named border, font and animation values follow the same mode, resets and
conflicts as their direct component tuples. The declaration set is applied
at the authored `$use` position and still uses the property policy. The
definition of a public shadow or gradient also admits its checked layer
form on the corresponding property. Existing scalar token references keep
their CSS variable behavior.

### Resources and property domains

A `propertyDomains` entry is the whole domain of its property. An entry for
`animationName`, `boxShadow`, `textShadow`, `filter` or `gridTemplateColumns` admits
no resource there, and an entry has no way to name one. An entry for
`animationName` that approves `'none'` thus refuses every `keyframes` resource, also
inside an `animation` resource. It can approve `'none'` and the CSS-wide keywords,
and no name of an animation.

To stop an animation under a condition, add no entry. Select an `animation` resource
and use `'none'`, which that property takes by default:

```js fragment:definition
conditions: { reducedMotion: '@media (prefers-reduced-motion: reduce)' },
resources: {
  pulse: { kind: 'keyframes', value: { from: { opacity: 1 }, to: { opacity: 0.5 } } },
  attention: { kind: 'animation', value: [{ animationName: ['$resource', 'pulse'] }] },
},
recipes: {
  badge: {
    base: {
      animation: { base: ['$resource', 'attention'], reducedMotion: 'none' },
    },
  },
},
```

Do not set `animationName` beside it: a longhand wins over `animation: 'none'`, also
under the condition.

### Grid tracks and areas

```js fragment:definition
resources: {
  shell: { kind: 'tracks', value: ['232px', { min: 0, max: '1fr' }] },
  thirds: {
    kind: 'tracks',
    value: [{ repeat: 3, tracks: [{ min: 0, max: '1fr' }] }],
  },
  cards: {
    kind: 'tracks',
    value: [
      { repeat: 'auto-fill', tracks: [{ min: '12rem', max: '1fr' }] },
    ],
  },
  shellAreas: { kind: 'areas', value: [['nav', 'main'], ['nav', '.']] },
  noTracks: { kind: 'tracks', value: ['none'] },
},
```

A page writes `gridTemplateColumns: ['$resource', 'shell']`, or one per
condition: `{ base: ['$resource', 'noTracks'], wide: ['$resource', 'shell'] }`.
Only the definition writes the structure.

| Entry of a track list | CSS |
| --- | --- |
| `'232px'`, `'20%'`, `0`, a `sizes` or `spacing` token | A fixed size |
| `'1fr'`, `'auto'`, `'min-content'`, `'max-content'` | The same |
| `{ min, max }` | `minmax()`; `min` is not in `fr` |
| `{ fitContent: '20rem' }` | `fit-content()` |
| `{ repeat, tracks }` | `repeat()` with a count, `'auto-fill'` or `'auto-fit'` |
| `{ names: ['main-start'] }` | Line names |
| `{ subgrid: [['a'], ['b']] }`, alone | `subgrid` and its line names, or `[]` |

- A bare `'1fr'` column grows with its content, such as a long word. Write
  `{ min: 0, max: '1fr' }` to keep it in the container.
- With `'auto-fill'` or `'auto-fit'`, every track of the list needs a fixed
  size, or a fixed `min` or `max`.
- A token must hold one nonnegative length or percentage in every theme.
- `['none']` undoes a track list or an area map, `['auto']` automatic tracks.
- Each area is one rectangle, all rows have the same length, and `'.'` is an
  empty cell.
- `subgrid` works only in a grid item that is itself a grid. The compiler checks
  the browser targets of the project, not the parent of the element.
- A `propertyDomains` entry for `gridTemplateColumns` is its whole domain: it
  excludes `tracks` resources there. The `grid` pattern keeps its columns.

A wrong entry is `PMS_INVALID_RESOURCE`: its context has the path in the value
and a reason, such as `auto-repeat-fixed-size` or `area-rectangle`.

### Layered effects

A definition writes the layers and the numbers; a page selects the name.

```js
import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'acme-effects@1',
  tokens: {
    colors: {
      ink: { value: '#172033', visibility: 'public' },
      haze: { value: 'rgb(23 32 51 / 0.2)', visibility: 'public' },
    },
  },
  resources: {
    glow: {
      kind: 'gradient',
      value: [{ type: 'radial', center: { x: 'left', y: '20%' },
        colors: [token('colors.ink'), { color: token('colors.haze'), at: '60%' }] }],
    },
    hero: {
      kind: 'background',
      value: [
        { image: ['$resource', 'glow'], blend: 'screen', repeat: 'no-repeat',
          size: { width: '40px' }, position: { x: { right: '8px' }, y: 'top' } },
        { image: { direction: '45deg',
          colors: [token('colors.haze'), token('colors.ink')] },
          color: token('colors.haze') },
      ],
    },
    glass: { kind: 'filter', value: [{ blur: '8px' }, { saturate: 1.8 }] },
    clear: { kind: 'filter', value: ['none'] },
  },
};
```

| Field | Values |
| --- | --- |
| `image` | One gradient, the name of a `gradient` resource that holds one, or `'none'` |
| `position` | `{ x, y }`: an edge, `'center'`, an offset from left or top, or `{ right: '8px' }` |
| `size` | `'auto'`, `'cover'`, `'contain'` or `{ width, height }` |
| `repeat` | A CSS keyword, or `{ x, y }` |
| `origin`, `clip` | A box; `clip` also takes `'text'` on a background, `'no-clip'` on a mask |
| `attachment`, `blend`, `color` | Background only. The last layer alone takes `color` |
| `composite` | Mask only: `add`, `subtract`, `intersect`, `exclude` |

A gradient has a `type` (`linear`, the default, `radial` or `conic`) and an
optional boolean `repeating`. A linear one takes a `direction`, a radial one
`shape`, `extent` and `center`, a conic one `from` and `center`. A color is a
token, or `{ color, at }` with one or two positions.

Filter functions are `blur`, `brightness`, `contrast`, `saturate`, `grayscale`,
`invert`, `opacity`, `sepia`, `hueRotate` and `dropShadow`. A length or
percentage is a literal such as `'8px'` or, for a length, a `spacing` token.
Shadow lengths stay tokens or zero. No field takes a URL.

- `['none']` as the value of a list kind undoes the property. Select such a
  resource under a condition to take the effect back there.
- `background` and `mask` set every longhand, so each list undoes the others. A
  page's own `backgroundColor` or `backgroundSize` wins over them, but not over
  a list under a condition. They need `property-specificity`.
- One of these properties that `propertyDomains` overrides takes no resource.
- For one value over the layers of `backgroundImage`, approve
  `backgroundPositionX`, `backgroundPositionY`, `backgroundSize`,
  `backgroundRepeat`, `backgroundAttachment`, `backgroundOrigin` or
  `backgroundBlendMode`. `mixBlendMode` is approved the same way.
- The default browser targets refuse a stated `origin` or `clip` on a mask,
  `clip: 'text'` and `attachment: 'fixed'`.
- In forced colors the browser drops gradients and shadows. Text painted through
  `clip: 'text'` with a transparent `color` then shows in the system color.
- For right-to-left pages, select a mirrored resource under a `:dir(rtl)`
  condition: CSS positions are physical.

### Global rules, reset, fonts and counters

Only the definition writes CSS that is not on a class. A page, a recipe and a pattern
have no way to do it.

```js
import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'global-rules-example@1',
  reset: 'base',
  tokens: {
    colors: { ink: { value: '#111' }, link: { value: '#0645ad' } },
    fontFamilies: {
      body: { value: [['$resource', 'inter'], 'system-ui', 'sans-serif'] },
    },
  },
  conditions: { hover: ':hover' },
  resources: {
    page: {
      kind: 'global',
      value: {
        elements: ['root'],
        style: { color: token('colors.ink'), fontFamily: token('fontFamilies.body') },
      },
    },
    links: {
      kind: 'global',
      value: {
        elements: ['a'],
        style: { color: { base: token('colors.link'), hover: token('colors.ink') } },
      },
    },
    inter: {
      kind: 'fontFace',
      value: {
        family: 'Inter',
        faces: [{ src: [{ local: 'Inter' }], weight: [100, 900], display: 'swap' }],
      },
    },
    arrows: {
      kind: 'counterStyle',
      value: { system: 'cyclic', symbols: ['→'], suffix: ' ' },
    },
  },
};
```

**`global`.** `elements` is a list of `root` and of names of HTML elements. It takes no
class, id, attribute, `*` or combinator. A state or a pseudo-element is a declared
condition in `style`, which takes what the style of a recipe takes, private tokens
included. Two global rules cannot give one element the same property under the same
condition: the refusal has the reason `global-conflict` and names both. Their order in the
definition changes nothing.

**`reset`.** `'base'` is the only value. Without the field there is no reset. It sets:

| Elements | Declarations |
| --- | --- |
| Every element, `::before`, `::after` | `box-sizing: border-box` |
| `body`, headings, `p`, `blockquote`, `figure`, `pre`, `dl`, `dd`, `ul`, `ol`, `menu` | `margin: 0` |
| `img`, `svg`, `video`, `canvas` | `display: block; max-width: 100%` |
| `img`, `video` | `height: auto` |
| `button`, `input`, `select`, `textarea` | The font, line height and letter spacing are inherited |

It undoes no state of the browser. `display` skips an element with `hidden` or `popover`, and
`margin` and `height` skip one with `popover`: these elements keep the values of the browser.
A lone `height` attribute on an `img` or a `video` is ignored: set the height with a class.

**Order.** The reset is the weakest, then the global rules, then each class, whatever its
property or condition, with and without `useCSSLayers`. Between two global rules, the
[weights of conditions](#order-of-conditions) decide. They have no specificity, so a bare
`:active` wins over `:hover:not(:disabled)`, unlike in a class. Inheritance is weaker than every
rule: a color on `root` does not reach a link that has a global color of its own. A theme
changes a token below its element, so a color that `root` sets keeps the value of the root.
`revert` in a class gives the value of the browser, not that of the reset.

The CSS of another library meets them like this:

| Rule of the other library | With `useCSSLayers` | Without |
| --- | --- | --- |
| Outside every layer | Wins over the reset, the global rules and the classes | An element selector wins over the reset and the global rules. Against a class its specificity decides |
| In a layer declared before ours | Loses | Loses |
| In a layer declared after ours | Wins | Loses |

The compiler does not order the layers of others. To put such a layer below, write
`@layer vendor;` before the stylesheet of PandamStyle.

**`fontFace`.** One family and its faces. `src` is required; `weight` is a number or a
range, `stretch` a percentage without its sign, as `75`, or a range, `style` is `normal`, `italic` or `oblique`, `display` a keyword of `font-display`,
`unicodeRange` a list such as `['U+0-FF', 'U+20AC']`. A token of `fontFamilies`, in the base
or in a theme, names the font in its list of families, and only then the faces are in the
stylesheet. `src` takes `{ local: '<name>' }` only: a file or a URL is refused with the
reason `font-source`. One family is one resource, and two faces that match the same
characters are refused.

**`counterStyle`.** `system` with `symbols`, or with `additiveSymbols` for `additive`, and
optional `prefix`, `suffix`, `negative`, `range`, `pad` and `fallback`. A page writes
`listStyleType: ['$resource', 'arrows']`. The property also takes [approved
keywords](#fonts-lists-generated-content-and-writing-modes).
Symbols are strings, never images.

The names of `global` and `fontFace` resources are not in the vocabulary. The
stylesheet shows the elements and declarations, the family, the names of local fonts and
the symbols, and the value of a font token shows its families.
