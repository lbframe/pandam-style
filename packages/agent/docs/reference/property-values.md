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

Typed scalar tokens are written by the definition author. A page selects a
public token or an approved literal or keyword from its property domain.

| Category | Properties | Value |
| --- | --- | --- |
| `sizes` | Physical and logical width and height, their min/max forms, and `flexBasis` | A nonnegative length or percentage, unitless zero, a supported dimension expression, or a size keyword allowed by the property |
| `opacities` | `opacity` | A number from 0 to 1 or a percentage from 0% to 100% |
| `zIndices` | `zIndex` | A bounded signed integer |
| `borderWidths` | Physical and logical border widths, and `outlineWidth` | A nonnegative length or unitless zero |
| `ratios` | `aspectRatio` | A positive number or two positive numbers separated by `/` |
| `transforms` | `transform` | `none` or checked `translate`, `translateX`, `translateY`, `rotate` and `scale` functions |
| `filters` | `filter` | `none` or checked `blur` and `grayscale` functions |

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

A value that the browser targets of the project lack is refused by the target
diagnostic. On the default targets this includes `stretch`,
`contentVisibility` and `last baseline` on `alignContent`.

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
| `shadow` | Ordered layers with `x`, `y`, `color`, optional `blur`, `spread` and boolean `inset` | `boxShadow` |
| `gradient` | Ordered linear gradients, each with a `colors` list and optional `to …` direction | `backgroundImage` |
| `border`, `font`, `animation` | The property’s existing one-item component tuple | `border`, `font`, `animation` respectively |
| `declarations` | A style rule with ordinary declarations, named conditions and optional `$use` | `$use` |
| `keyframes` | A record of declarations keyed by `from`, `to` or offsets from `0%` to `100%` | `animationName` or the `animationName` component of an animation tuple |

Shadow lengths use zero or a `spacing` token with a single length in every
theme. Blur is nonnegative. Shadow and gradient colors use `colors` tokens.
Each gradient has two to sixteen colors, and each structured layer list has
one to sixteen layers. Keyframes use static declarations and unique offsets.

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
