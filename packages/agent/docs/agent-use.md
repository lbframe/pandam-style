# Agent contract: build with PandamStyle

This page is enough to build or change a component. Read another one only for
these questions:

| Question | Page |
| --- | --- |
| A diagnostic whose own text does not settle the repair | [agent-repair](agent-repair.md) |
| A word that the design system lacks | [agent-extend](agent-extend.md) |
| An authorized edit of the definition | [design-system reference](reference/design-system.md), then [recipes](reference/authoring.md#recipes-slots-and-compounds) |
| Property domains, generated types, errors of `props()` at runtime | [authoring reference](reference/authoring.md) |
| A refusal or an option of the command | [CLI reference](reference/agent-cli.md) |
| A project without PandamStyle | [agent-install](agent-install.md) |

## Objective

Build or change an interface with the design system of the project: compose its
vocabulary and let the compiler enforce the constraints. Do no micro-design.

## Prerequisites

The project MUST have a qualified host configuration, a definition and its
generated module. If not, stop and go to [agent-install](agent-install.md). You
MUST inspect the existing components and vocabulary before you add styles.

## Required sequence

1. [Read the vocabulary](#read-the-vocabulary), then the components near the
   change. Follow their conventions, accessibility included.
2. [Choose a primitive](#choose-a-primitive): reuse before you add.
3. Make a bounded change, with static values inside the declared domains.
4. Run `check`, repair the narrow cause of each diagnostic, and check again.
5. Run the dev or build command of the project.
6. Report as [below](#expected-checks-and-completion).

## Read the vocabulary

Look at the size of the definition, the module that the host configuration names.

- Up to about 8 kB, read it. It costs less than one `context`, and it also has the
  token values and the styles of the recipes.
- Above, ask. An answer of `context` stays near 7.5 kB, for a definition of 1.5 kB
  as for one of 53 kB. With a name in hand, use `query` to find entries and
  `describe` to get one whole: most answers have 2 to 5 kB.

Run these commands in the directory of the host configuration. They need no server
and write no file:

```sh
node_modules/.bin/pandamstyle-agent context --owner standalone \
  --input '{"task":{"objective":{"intent":"compose","text":"button colors spacing"}},"budget":{"bytes":16384}}'
node_modules/.bin/pandamstyle-agent query --owner standalone \
  --input '{"text":"spacing","filter":{"kinds":["token"]}}'
node_modules/.bin/pandamstyle-agent describe --owner standalone \
  --input '{"entity":{"kind":"address","address":{"recipe":"button"}}}'
node_modules/.bin/pandamstyle-agent check --owner standalone
```

`context` compares the words of `text` and does not guess: use names of components
and token categories. `summary.inputs.objective` counts the words that match
nothing, and the `capability` record lists the categories. Its
[other inputs](reference/compiler-api.md#task-context) include the files of a task.

`check` validates the sources. With exit status 21, the answer has diagnostics.

A running development server owns the project, and `--owner standalone` is then
refused with `owner-present`, whose message has the command to run. That command
asks the server, which takes a saved file as a new revision:

```sh
node_modules/.bin/pandamstyle-agent check --rev session
```

## Choose a primitive

| Use | When |
| --- | --- |
| Semantic token | The system has the value. Write `token('category.name')`, never a copy of the raw value |
| Direct style | A one-off declaration that no token or recipe covers, with a value that the compiler admits |
| Recipe | A reusable component with finite variants. Select an existing one instead of duplicating its branches |
| Slot recipe | A reusable component with named parts, each styled by its own member |
| Pattern | A stack, inline, center, grid or box layout. Do not restate it in CSS |
| Theme | A page or subtree needs another token mapping. Do not simulate it with color overrides |

If the system lacks a concept, name the missing vocabulary in your report or
[ask for it](agent-extend.md). Do not invent a token, variant, condition, recipe,
theme or property.

## Allowed actions

Change only the requested application source, and the definition only when that is
explicitly authorized.

## Composition contract

Import the generated module that the host configures, by its path from your file.
The names here are those of the
[example definition](reference/design-system.md#definition-shape):

```jsx
import {
  create,
  token,
  props,
  recipes,
  patterns,
  themes,
} from '../.pandamstyle/design.pandamstyle.js';

const styles = create({
  panel: {
    color: token('colors.text.primary'),
    padding: { base: token('spacing.sm'), wide: token('spacing.md') },
    _hover: { opacity: 0.8 },
  },
});
const layout = patterns.stack({ gap: token('spacing.md') });
const card = recipes.card({ size: 'md' });

export const Account = ({ dark }) => (
  <section {...props(dark && themes.dark, styles.panel, layout)}>
    <div {...props(card.root)}>
      <h2 {...props(card.label)}>Account</h2>
    </div>
    <button {...props(recipes.button({ tone: 'quiet' }))}>Close</button>
  </section>
);
```

- `create`, `token` and `patterns.*` are compiler inputs. If one runs, the host did
  not compile that source.
- `props()` takes compiled styles and themes, nested arrays of them, and `null`,
  `undefined` or `false`. It returns `{ className }` or `{}`. It takes no raw
  object, and no slot map: pass `card.root`, not `card`.
- In a conflict the later reference wins. Keep the order that you intend, and
  prefer one recipe that decides.

There are five patterns:

| Pattern | Parameters |
| --- | --- |
| `stack`, `inline` | `gap`; `align`: `start`, `end`, `center`, `stretch`, `baseline`; `justify`: `start`, `end`, `center`, `between`, `around` |
| `grid` | `columns`: integer 1 to 6; `gap`; `align` as above |
| `box` | `padding`, `paddingInline`, `paddingBlock` |
| `center` | `inline`: static boolean, never a responsive map |

`gap` and the paddings take a spacing token.

## Responsive behavior and finite selection

A style value or a pattern parameter can be a map of `base` and names declared in
`conditions` of the definition:

```js fragment:page
const columns = patterns.grid({ columns: { base: 1, wide: 3 } });
```

A state is a block named `_` and the condition, such as `_hover` above. Read what a
condition selects before you use it, and assume no breakpoint or state of another
CSS system. A raw selector or at-rule as a key is forbidden, also where `check`
does not refuse it.

Axes and values of a recipe are finite, and an axis that you leave out takes its
default, if it has one. `false` is a selection, not an absence. Do not generate
variant keys at runtime.

The generated declarations have the exact types: do not cast a refused selection
away.

## Forbidden patterns

- A raw color, spacing, breakpoint or other micro-design value where the system has
  a token, or a private token in a page.
- Dynamic style objects, computed token paths, slot names or variant domains. A
  value is a literal or an immutable local constant.
- The `style` attribute, or an edit of a generated file.
- A change of visual or product behavior that the user did not ask for.

There is no raw-style escape hatch. If the vocabulary cannot express the design,
stop and state what the system must add or what other styling should own.

## Expected checks and completion

After each meaningful change, run `check`, then the build or dev command of the
project: a successful typecheck does not replace the host compiler. The work is
complete when the interface compiles and what you were not asked to change looks as
before. Report the files changed, the vocabulary used, the checks with their
results, and each gap or limitation.
