# Layout patterns

Every project has `stack`, `inline`, `grid`, `box` and `center`: see the
[definition format](definition-format.md#layout-patterns). In a map of one of their
parameters, `default` is another name of `base`, and one map cannot have both.

## Patterns that the definition adds

`patterns` lists the ones that pages need. The definition must then approve what they
write: a refusal has the exact entries to add.

| Pattern | Parameters | Use |
| --- | --- | --- |
| `container` | `size`: a `sizes` token; `gutter`: a `spacing` token | A centred width with a padding, also in a flex or grid parent |
| `queryContainer` | `name`: a name that a `@container` condition queries | The element that those conditions measure. Its content gives it no width: see below |
| `divider` | `orientation`: `horizontal`, `vertical`; `thickness`: a `borderWidths` token; `color`: a `colors` token | A line on an `hr`, or on a `role="separator"` |
| `float` | `placement`: `top-end` by default, or `top`, `middle`, `bottom` with `start`, `center`, `end`; `offsetBlock`, `offsetInline`: `spacing` tokens | A wrapper that centres its content on a corner or a side of the parent |
| `bleed` | `inline`, `block`: the `spacing` token of the padding of the parent | An element that leaves that padding |
| `visuallyHidden` | `when`: a name of `conditions` | A text for assistive technology |
| `linkOverlay` | `part`: `link` by default, `root`, `above` | A card where the whole surface is one link |

`part`, `name`, `when` and the two offsets take one value, never a map.

```js fragment:definition
patterns: ['container', 'divider', 'visuallyHidden'],
conditions: { unfocused: ':not(:focus-within)' },
propertyDomains: {
  inlineSize: { values: ['auto', '100%'] },
  margin: { values: ['0'], tokens: ['spacing'] },
  alignSelf: { values: ['flex-start', 'stretch'] },
},
```

- `visuallyHidden({ when: 'unfocused' })` is a skip link: hidden until it, or something
  in it, has the focus. A name of a media condition hides a label in that window only.
  Without `when` it is always hidden, so never put it on a control that takes the focus.
  Give a position to a scroll container around it.
- `linkOverlay` goes on three elements. The parent has `part: 'root'`, the one link has no
  parameter, and each other link or control has `part: 'above'`. No element between
  the root and the link can have a position. The focus and its ring stay on the link.
  A pointer cannot select the text under the link: give `above` to a text to copy.
  The definition needs `isolation: 'isolate'`, the condition `before: '::before'`, the
  resource `empty: { kind: 'content', value: [''] }` and the token `zIndices.above`, 1.
- `queryContainer` fills a block, a grid cell and a `stack`. In `patterns.inline()`, or where
  items are centred, its width is 0: give it a width, or `flex: 1` in a row.
- `float` needs a parent with a position. Its content stays on one line. An offset moves
  it to the inside, a negative token to the outside.
- `bleed` takes one length that is not negative. An element with a stated width moves and
  does not grow. A parent without that padding lets it overflow.
- `divider` draws a border, which forced colours keep. For a vertical one add
  `aria-orientation="vertical"`. It needs a flex or grid parent to have a height. A grid that centres its
  items gives a horizontal one no width: approve and add `justifySelf: 'stretch'`.
- A `min-width` in a container condition is physical. In vertical writing, write
  `min-inline-size`.

`patternStyles()` takes all of them in a recipe, without the list. In a recipe with
`responsive`, a page can select one pattern or another by width.

## Layouts that need no pattern

`flexWrap`, `objectFit` and `gridColumn` exist once
`propertyDomains` approves the value; the refusal in the page names the property.

| Layout | Write |
| --- | --- |
| Row or column with centred items | `patterns.inline({ gap })`; `patterns.stack({ gap, align: 'center' })` |
| Items that wrap | `flexWrap: 'wrap'` after `patterns.inline({ gap })` |
| Space that pushes the next items | `flex: 1` on an empty element, or `marginInline: 'auto'` on an item of a line that wraps |
| Square or circle | `width` and `height` with one token, `flexShrink: 0`, and a `radii` token |
| Fixed ratio | `aspectRatio` with a `ratios` token. It grows with taller content; add `overflow: 'hidden'` to clip |
| Image with a ratio | The same on the image, with `width: '100%'`, `blockSize: 'auto'` and `objectFit: 'cover'` |
| Item over several columns | `gridColumn: { wide: 'span 2' }`, under the condition that gives the columns, or `'1 / -1'` for all of them |
| As many columns as fit | A [`tracks` resource](property-values.md#grid-tracks-and-areas) with `auto-fit` |

## Bundles, recipes and patterns

A bundle is a [resource](property-values.md#named-resource-selections) of the kind
`declarations`, for a text style, a layer or an animation. `$use` selects it in a page, a
recipe, a slot, a compound or another bundle.

| Need | Use |
| --- | --- |
| Declarations that always go together | A bundle |
| A component with named choices | A recipe |
| A layout with a size, a place or a token chosen in the page | A pattern |

A bundle is worth its declarations at the place of its `$use`: a later declaration wins, and
`null` removes one. A style holds one `$use` at each level; pass two bundles to `props` as
two styles, the later one wins. A bundle with a value for `wide` cannot be used
inside `_wide`.
