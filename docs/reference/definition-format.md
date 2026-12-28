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

A property accepts the token categories and literal choices in its effective domain.
See [property values](property-values.md) for domain overrides, composite forms
and their reset rules.

### Enhancements

`enhancements` names emitted features that are optional, with a fallback. The browser
targets of the application require every other one.

```js fragment:definition
enhancements: [
  { feature: 'value:text-wrap/pretty', fallback: { kind: 'degrade' } },
  { feature: 'selector::has', fallback: { kind: 'degrade', note: 'static layout' } },
],
```

- `feature` is `property:<name>`, `value:<property>/<keyword>`, `function:<name>`,
  `selector::<pseudo>`, `at-rule:<name>[/<kind>]` or `media:<feature>`.
- `degrade` accepts that an engine ignores the feature. The build reports it as
  degraded (`PMS_TARGET_ENHANCEMENT_DEGRADED`, a warning), never as equivalent.
  `alternative-value` is reserved and refused.

`propertyDomains` and `enhancements` change what the system promises. They are
decisions of its author, never a repair for page code. Each enters the registry
digest when it is declared.

### Named resources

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
See [property values](property-values.md#named-resource-selections) for
consumer syntax.

## Conditions

`conditions` maps names to approved selector, media, supports or container
text. Only the definition author supplies this text. A definition can also
name an intersection with `{ all: ['wide', 'hover'] }`. One name in `all`
creates an alias. The manifest exposes the same normalized condition tree.

Pages, recipes and patterns use names. Use `_wide: { _hover: { opacity: 1 } }`
in a style block or `opacity: { base: 0.8, wide: { hover: 1 } }` in a
property map. A map can omit the base. `base` and `default` name the same arm.
The compiler rejects paths over eight conditions, repeated conditions in the
same path, contradictory intersections and raw selector or query keys.

A selector qualifies the element carrying the generated class. Use
`[data-open] &` for an ancestor test. Top-level descendant, child and
sibling combinators after the class are refused. Quote numeric attribute
values. A pseudo-element must come last in its branch, outside functions.
For example, `:hover::before, :focus::before` anchors each branch separately.
An intersection can expand to at most 64 branches. Use separate rules if a
branch would require different pseudo-elements.

## Themes

A theme overrides declared tokens with values or references of the same category.
`extends` names its parent: another theme without a cycle, or `base`, the implicit
parent, whose name is reserved. A theme authorizes no new value in a page.

## Recipes, slots and compounds

The system owns its recipes, and they may use private tokens. They are declared under
`recipes`, slot recipes too: there is no `slotRecipes`.

| Field | Content |
| --- | --- |
| `base` | Shared style declarations |
| `variants` | Finite axes, each with finite string-keyed branches |
| `defaultVariants` | Optional string or boolean values of those axes |
| `slots` | Optional ordered list of slot names, for a component with named parts |
| `compoundVariants` | Optional ordered list of predicates, each with its `css` |

Slot names are unique and safe: `constructor`, `prototype` and `__proto__` are
refused, as a slot and as an axis. The diagnostic for a slot speaks only of unique
names. With `slots`, `base`, each branch and each `css` map slot names to
declarations. A slot that is left out has no style there.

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

## Layout patterns

There are five patterns. Pages call them as `patterns.*`. A recipe uses one through
`patternStyles()`, which returns declarations that the compiler validates.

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
- The generated types hold the public token paths, resource names, theme names and parents, axes,
  values, defaults, slots and compounds of recipes, and the parameters and conditions
  of patterns. Import them from the generated module. Do not write a parallel type or
  cast around one.

## Validation boundary

The host build validates the definition with the pages. A change of it regenerates
styles, manifest and types together. Without authorization for that change, report
the missing vocabulary.

An optional `meta` describes an entity for agents. It grants nothing and changes no
style. [Metadata of a definition](compiler-api.md#metadata-of-a-definition) has its
places, fields and limits.
