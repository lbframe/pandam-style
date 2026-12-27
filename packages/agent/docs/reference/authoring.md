# Consumer authoring reference

What [agent-use](../agent-use.md) does not have: property domains, errors at
runtime, the syntax of recipes and the generated types.

## Styles and tokens

```js
import { create, token, props } from '../.pandamstyle/design.pandamstyle.js';

const styles = create({
  shell: {
    display: 'flex',
    gap: token('spacing.md'),
    color: token('colors.text.primary'),
  },
});

export const shellProps = props(styles.shell);
```

Each property has one finite domain: token categories (`gap`), literal values
(`display`), or both (`width` can admit a `sizes` token or `'auto'`). The compiler
sets the default domains, and `propertyDomains` of the definition can narrow or
approve them. Read those of a project in `manifest.properties.byProperty`, an export
of the generated module. Not all CSS is supported. `propertyDomains` is
design-system author data: do not edit it to make page code compile.

## `props()` composition

At runtime, `props()` throws `PMS_UNVERIFIED_PROPS_SOURCE` for a raw object, an
unknown reference, a cyclic array, or references from two design systems.

## Recipes, slots and compounds

Recipes are declared under `recipes` of the definition:

| Field | Content |
| --- | --- |
| `base` | Shared style declarations |
| `variants` | Finite axes, each with finite string-keyed branches |
| `defaultVariants` | Optional string or boolean values of those axes |
| `slots` | Optional ordered list of slot names |
| `compoundVariants` | Optional ordered list of predicates, each with its `css` |

With `slots`, `base`, each branch and each `css` map slot names to declarations. A
slot that is left out has no style there.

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

A recipe uses a pattern through `patternStyles()`, which returns declarations that
the compiler validates. Pages use `patterns.*` only.

```js fragment:definition
recipes: {
  toolbar: {
    base: patternStyles('stack', { gap: token('spacing.sm') }),
  },
},
```

Import it from `@pandamstyle/compiler/config`. In a map of a parameter, `default` is
another name of `base`, and one map cannot have both.

## Themes and generated types

The generated types hold the public token paths, theme names and parents, axes,
values, defaults, slots and compounds of recipes, and the parameters and conditions
of patterns. Import them from the generated module. Do not write a parallel type or
cast around one.
