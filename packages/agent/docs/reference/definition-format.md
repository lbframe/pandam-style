# Format of the design-system definition

For the author of a definition. To build or change a component,
[agent-use](../agent-use.md) is enough. The options of a host are in
[agent-install](../agent-install.md).

## Definition shape

The definition is a JavaScript module that exports a plain object. The host option
`definition` names it. It is the source of truth: the generated module is output and
MUST NOT be edited. `systemId` is a stable string of the project, and the other
fields are optional.

```js
import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'acme-ui@1',
  tokens: {
    spacing: {
      sm: { value: '8px', visibility: 'public' },
      md: { value: '16px', visibility: 'public' },
    },
    colors: {
      ink: { value: '#172033', visibility: 'private' },
      text: { primary: { ref: 'colors.ink', visibility: 'public' } },
    },
  },
  conditions: {
    wide: '@media (min-width: 48rem)',
    hover: ':is(:hover, [data-hover])',
  },
  themes: {
    light: { tokens: {} },
    dark: {
      tokens: {
        colors: { text: { primary: { ref: 'colors.ink' } } },
      },
    },
  },
  recipes: {
    button: {
      base: { display: 'inline-flex', padding: token('spacing.sm') },
      variants: {
        tone: { primary: { color: token('colors.ink') }, quiet: { opacity: 0.8 } },
        size: { sm: { gap: token('spacing.sm') }, md: { gap: token('spacing.md') } },
      },
      defaultVariants: { tone: 'primary', size: 'md' },
    },
    card: {
      slots: ['root', 'label'],
      base: { root: { display: 'grid' }, label: { color: token('colors.ink') } },
      variants: {
        size: {
          sm: { root: { padding: token('spacing.sm') } },
          md: { root: { padding: token('spacing.md') } },
        },
      },
      defaultVariants: { size: 'md' },
    },
  },
};
```

The page examples of these guides use this definition.

A token is a `value` or a `ref` to a token of the same category, without a cycle.
The first segment of its path is its category, which the property domains use:
`colors`, `spacing`, `sizes`, `radii`, `fontFamilies`, `fontSizes`, `fontWeights`,
`lineHeights`, `letterSpacings`, `shadows`, `durations`, `easings`. The paths of the
project are authoritative. Visibility is public by default. A `private` token serves
the definition, its recipes included, and no page can use it. Do not infer a token
from a raw CSS value.

### Property domains

A property accepts the token categories and literals of its domain.
[Property values](property-values.md) has domain overrides, composite forms,
their resets, global rules, `reset`, `resourceOrigins`, files and
[named `resources`](property-values.md#named-resource-selections).

### Enhancements

`enhancements` names emitted features that are optional, with a fallback. The browser
targets require every other one.

```js fragment:definition
enhancements: [
  { feature: 'value:text-wrap/pretty', fallback: { kind: 'degrade' } },
  { feature: 'selector::has', fallback: { kind: 'degrade', note: 'static layout' } },
],
```

- `feature` is `property:<name>`, `value:<property>/<keyword>`,
  `value:token(<token>)/<keyword>`, `function:<name>`, `selector::<pseudo>`,
  `at-rule:<name>[/<kind>]` or `media:<feature>`.
- `degrade` accepts that an engine ignores the feature. The build reports it as
  degraded (`PMS_TARGET_ENHANCEMENT_DEGRADED`, a warning), never as equivalent.

`propertyDomains` and `enhancements` change what the system promises. They are
decisions of its author, never a repair for page code. Each enters the registry
digest when declared.

## Conditions

`conditions` maps names to approved selector, media, supports or container
text. A definition can also name an intersection with
`{ all: ['wide', 'hover'] }`. One name in `all` creates an alias. The manifest has
the same tree.

Pages, recipes and patterns use names. Use `_wide: { _hover: { opacity: 1 } }`
in a style block or `opacity: { base: 0.8, wide: { hover: 1 } }` in a
property map. A map can omit the base. `base` and `default` name the same arm.
The compiler rejects paths over eight conditions, repeated conditions in the
same path, contradictory intersections and raw selector or query keys. Map order does
not decide [which one wins](property-values.md#order-of-conditions).

A selector qualifies the element carrying the generated class. Use
`[data-open] &` for an ancestor test. Top-level descendant, child and
sibling combinators after the class are refused. Quote numeric attribute
values. A pseudo-element must come last in its branch, outside functions.
For example, `:hover::before, :focus::before` anchors each branch separately.

`markers` and `{ marker, relation, selector }` conditions relate elements; see
[relationships](compiler-api.md#markers-and-relationships).

## Themes

A theme overrides declared tokens with values or references of the same category.
`extends` names its parent: another theme without a cycle, or `base`, the implicit
parent, a reserved name. A theme authorizes no new value in a page.

A token's `value`, also in a theme, can be a
[condition map](property-values.md#conditional-token-values) or a
[fallback list](property-values.md#fallback-values).

## Recipes, slots and compounds

The system owns its recipes, declared under `recipes`, slot recipes too: there is no
`slotRecipes`.

| Field | Content |
| --- | --- |
| `base` | Shared style declarations |
| `variants` | Finite axes, each with finite string-keyed branches |
| `defaultVariants` | Optional string or boolean values of those axes |
| `slots` | Optional ordered list of slot names, for a component with named parts |
| `compoundVariants` | Optional ordered list of predicates, each with its `css` |
| `responsive` | Optional list of conditions that a selection can use |

Slot names are unique and safe: `constructor`, `prototype` and `__proto__` are
refused, as a slot and as an axis. With `slots`, `base`, each branch and each `css`
map slot names to declarations. A slot that is left out has no style there.

```js fragment:definition
recipes: {
  notice: {
    slots: ['root'],
    variants: {
      tone: { plain: {}, quiet: {} },
      size: { sm: {}, md: {}, lg: {} },
    },
    compoundVariants: [
      {
        tone: 'quiet',
        size: ['sm', 'md'],
        css: { root: { opacity: 0.8 } },
      },
    ],
  },
},
```

A compound applies when every axis that it names matches; an array holds
alternatives. The order is `base`, the branches in the order of the axes, then the
matching compounds in their order. A later declaration wins. Two compounds with an
equivalent predicate are refused.

### Responsive selections

A recipe that names conditions in `responsive` takes a map of them on any axis:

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
the axis, or nothing of it.

- Each name is one minimum width, of the viewport (`@media (min-width: 48rem)`) or of
  one container for the whole recipe, in one unit. Their order in the list means nothing.
- A recipe has at most 6 of them, and 1,000 rules for its states. Declarations that no
  selection changes cost nothing there: keep them in `base`.
- A later style in `props()` replaces a property in every state. An earlier one shows in
  the states where the selection does not declare the property.

Two things show only when the page runs. The build does not report them:

- **`props()` can throw** `PMS_UNVERIFIED_PROPS_SOURCE`
  (`runtime.props-partial-state`) when a page style comes before a selection that declares
  one of its properties in some states only. This happens with
  `props(styles.box, recipes.card({ size: { wide: 'lg' } }))` if `size` has no default:
  below `wide` the recipe says nothing. The page style must stay there, and it cannot in
  three cases: the property has forms that declare different names (such as `padding`,
  `gap`, `borderColor`, `borderRadius` and `background`), a branch removes it with `null`,
  or the earlier style is itself a selection by conditions. To avoid it, declare the
  property in the `base` of the recipe, so that every state has it, or put the page style
  after the recipe.
- **An element outside of the container** that the conditions name can lose the properties
  that change, even their value for the smallest widths: without a container, neither a
  query nor its negation is true. The rest of the recipe stays. Render such a recipe only
  inside an element with that `containerName` and a `containerType`, or name viewport
  conditions.

## Layout patterns

Pages call them as `patterns.*`. A recipe uses one through `patternStyles()`, which
returns declarations that the compiler validates.

| Pattern | Parameters |
| --- | --- |
| `stack`, `inline` | `gap`; `align`: `start`, `end`, `center`, `stretch`, `baseline`; `justify`: `start`, `end`, `center`, `between`, `around` |
| `grid` | `columns`: integer 1 to 6; `gap`; `align` as above |
| `box` | `padding`, `paddingInline`, `paddingBlock` |
| `center` | `inline`: static boolean, never a responsive map |

`gap` and the paddings take a spacing token. Every parameter but `inline` can be a map
of `base` and names of `conditions`. There, `default` is another name of `base`, and
one map cannot have both.

```js fragment:definition
recipes: {
  toolbar: {
    base: patternStyles('stack', { gap: token('spacing.sm') }),
  },
},
```

Import `patternStyles` from `@pandamstyle/compiler/config`.

## What a page gets

- `create`, `token` and `patterns.*` are compiler inputs. If one runs, the host did
  not compile that source.
- `props()` takes compiled styles, themes, patterns and selections, nested arrays of
  them, and `null`, `undefined` or `false`. In a condition, write `null` or use `&&`:
  the compiler refuses the word `undefined` there. It returns `{ className }` or `{}`.
  At runtime it throws `PMS_UNVERIFIED_PROPS_SOURCE` for a raw object, an unknown
  reference, a cyclic array, or references from two design systems.
- In a selection, an axis that is left out or `undefined` takes its default, if it has
  one. `false` is a selection, not an absence. A value from a prop is checked at
  runtime, and an undeclared axis or value throws. Do not generate the keys.
- The generated types hold the public token paths, theme names and parents, axes,
  values, defaults, slots and compounds of recipes, and the parameters and conditions
  of patterns. Import them from the generated module. Do not write a parallel type or
  cast around one.

## Validation boundary

The host build validates the definition, then the pages,
[in stages](../agent-repair.md#read-the-diagnostic): an error hides the later ones.
Without authorization for a change of the definition, report the missing vocabulary.

An optional `meta` describes an entity for agents. It grants nothing and changes no
style. [Metadata of a definition](compiler-api.md#metadata-of-a-definition) has its
places, fields and limits.
