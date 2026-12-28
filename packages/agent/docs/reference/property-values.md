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
explicit longhand can override an individual constituent. In this default mode a longhand wins in either source order.

Generated resets are recorded as nonrequired target uses. The components an
author supplies still require their usual target support. In `application-order` and
`legacy-expand-shorthands`, a composite and overlapping declarations in the same
block follow source order. The browser maps logical sides to the writing mode.
Blocks without composites keep the existing priorities, removals and native
shorthand expansion, including historical horizontal mappings.

When combining refs, `props` selects precompiled classes in order. It reports
`PMS_UNSUPPORTED_FEATURE` with rule `runtime.composite-order` if a native
projection could have lost a needed declaration or the remaining overlap
requires more order positions than the compiler supplied. For example, a
legacy native `margin` uses inline edges and cannot reliably override a
`marginBlock` tuple in vertical writing. Put the declarations together in
one style block. Rebuild generated artifacts and upgrade core together.

Use canonical property names. The manifest's `aliases` lists historical
spellings that are refused with a replacement. Composite strings such as
`'1px solid red'` remain refused.
