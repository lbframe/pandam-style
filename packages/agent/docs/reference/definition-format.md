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

Each property has one finite domain: token categories (`gap`), literal values
(`display`), or both (`width` can admit a `sizes` token or `'auto'`). The compiler
sets the default domains, and not all CSS is supported. The generated module exports
those of the project in `manifest.properties.byProperty`.

`propertyDomains` replaces the domain of a property, for recipes and pages alike. A
member that the entry does not restate is no longer admitted.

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

The built-in typed scalar categories include `sizes` for physical and
logical sizes and flex basis, `opacities` for opacity, `zIndices` for stacking,
`borderWidths` for border and outline widths, and `ratios` for aspect ratio.
`transforms` and `filters` accept a checked subset on their corresponding
properties. For example, declare `sizes: { measure: { value: '62ch' } }`
in the definition and use `maxInlineSize: token('sizes.measure')` in a page.
The same token may be used in a condition, a recipe or a compatible composite.

A size value may be a nonnegative dimension, percentage or zero, or a typed
`calc`, `min`, `max` or `clamp` expression. Its resolved base and theme values
must fit the property's grammar. Use `ref` for a whole-value alias. Literal
expressions in page styles and resource references inside math are refused.

### Composite declarations

Pages and recipes use finite tuples or component records for the composite
forms in `manifest.properties.byProperty`. Examples include `flex: [1, 1, '0%']`,
`paddingBlock: [token('spacing.sm')]` and
`border: [{ borderWidth: '1px', borderStyle: 'solid' }]`. Each supplied
component uses the effective domain of every longhand it sets. A component
record for `font` requires `fontSize` and `fontFamily`.

Omitted record components reset to their CSS initial values. Whole `border`
also resets the border-image properties. `background`, `font`, `animation`
and `transition` reset the constituents listed in their manifest entries.
Native scalar and token shorthand forms keep their existing CSS declaration.
A shorthand and its expanded form occupy the same property-specificity slot.
An explicit longhand can override an individual constituent.

Use canonical property names. The manifest's `aliases` lists historical
spellings that are refused with a replacement. Composite strings such as
`'1px solid red'` remain refused.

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

## Conditions

`conditions` maps names to safe selector or at-rule text. `base` is the default
key of a responsive map. Literal condition blocks use the same safety check.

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
- The generated types hold the public token paths, theme names and parents, axes,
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
