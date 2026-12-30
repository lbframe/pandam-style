# Responsive recipes

A recipe of the [definition](definition-format.md#recipes-slots-and-compounds) that names
conditions in `responsive` takes a map of them on any axis:

```js fragment:definition
recipes: {
  action: {
    responsive: ['wide'],
    variants: { size: { sm: { opacity: 0.8 }, lg: { opacity: 1 } } },
    defaultVariants: { size: 'sm' },
  },
},
```

A page writes `recipes.action({ size: { base: 'sm', wide: 'lg' } })`. At each width
the element is what `recipes.action({ size: 'sm' })` or `({ size: 'lg' })` gives there,
with the compounds that match in that state. A name left out keeps the value of the
smaller widths. Without `base` (or `default`), the smallest widths have the default of
the axis, or nothing of it. A computed key must be a constant of the page.

- Each name is one minimum width, of the viewport (`@media (min-width: 48rem)`) or of
  one container for the whole recipe, in one unit. Their order in the list means nothing.
- A recipe has at most 6 of them, and 1,000 rules for its states. Declarations that no
  selection changes cost nothing there: keep them in `base`.
- A later style in `props()` replaces a property in every state. An earlier one shows in
  the states where the selection does not declare the property.

Two things show only when the page runs. The build does not report them.

## A page style before the recipe

`props()` throws `PMS_UNVERIFIED_PROPS_SOURCE` with the rule `runtime.props-partial-state`
when an earlier style must stay in some states and cannot. Take a recipe `doc` with
`tone: { danger: { borderColor: token('colors.danger') }, quiet: {} }`, where `quiet` is
the default, and a page style `bordered` that sets `borderColor`:

- `props(styles.bordered, recipes.doc({ tone: { md: 'danger' } }))` throws. Below `md` the
  tone is `quiet`, which does not declare `borderColor`. A default does not change this:
  what counts is that one of the chosen values leaves the property out.
- `props(recipes.doc({ tone: { md: 'danger' } }), styles.bordered)` works: the later style
  wins in every state.
- With a `borderColor` in the `base` of `doc`, every state declares it and both work.

It happens in three cases. In the others, such as `color` or `opacity`, the earlier style
stays in the states that say nothing.

- The property has forms that declare different names, such as `padding`, `gap`,
  `borderColor`, `borderRadius` and `background`.
- A value of the recipe removes the property with `null`, and another one says nothing.
- The earlier style is itself a selection by conditions that sets the property.

The error names the property by its `context.conflictKey`, for example `kVAM5u`. Search
this key in the generated module: the class beside it, `["kVAM5u","x1wutgph"]`, has its
declaration in `styles.css`.

## An element outside of the container

If the conditions name a container, an element outside of it can lose the properties that
change, even their value for the smallest widths: without a container, neither a query
nor its negation is true. The rest of the recipe stays. Render such a recipe only inside
an element with that `containerName` and a `containerType`, or name viewport conditions.
