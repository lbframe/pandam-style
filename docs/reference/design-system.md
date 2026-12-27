# Design-system reference

The author data that the compiler reads. The options of a host are in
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

`propertyDomains` replaces the domain of a property, for recipes and pages alike. A
member that the entry does not restate is no longer admitted.

```js fragment:definition
propertyDomains: {
  width: { values: ['auto', 'min-content'] }, // approve
  display: { values: ['flex', 'inline-flex', 'grid', 'none'] }, // narrow
  opacity: { values: [0, 0.8, 1] }, // finite numbers
},
```

- An entry has `values`, `tokens` or `range`, inside the standard domain of the
  compiler. `range`, `{ min, max }` or `{ min }`, and free numbers exist only for
  `opacity`, `flex`, `flexGrow` and `flexShrink`.
- It cannot remove what a pattern emits, and one invalid entry refuses the whole
  definition.

Both fields change what the system promises. They are decisions of its author, never
a repair for page code. Each enters the registry digest when it is declared.

## Conditions

`conditions` maps a name to the text of a selector or an at-rule. `base` is the
default key of a responsive map, not a condition.

## Themes

A theme overrides declared tokens with values or references of the same category.
`extends` names its parent: another theme without a cycle, or `base`, the implicit
parent, whose name is reserved. A theme authorizes no new value in a page.

## Recipe definitions

[Recipes, slots and compounds](authoring.md#recipes-slots-and-compounds) has the
syntax. The system owns its recipes, and they may use private tokens. Slot recipes
are in `recipes` too: there is no `slotRecipes`.

## Validation boundary

The host build validates the definition with the pages. A change of it regenerates
styles, manifest and types together. Without authorization for that change, report
the missing vocabulary.

An optional `meta` describes an entity for agents. It grants nothing and changes no
style. [Metadata of a definition](compiler-api.md#metadata-of-a-definition) has its
places, fields and limits.
