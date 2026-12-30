# Build or change a component

## Vocabulary

The host configuration (Vite, Next, Rsbuild) names the definition: the tokens,
`conditions`, themes and recipes. Read it, then the components near
your change, and keep their conventions, accessibility included. Above about 7 kB,
ask [`context`](reference/agent-cli.md#read-the-vocabulary) instead.

## Example

Import the generated module. Names are examples.

```jsx
import { create, token, props, recipes, patterns, themes } from '../.pandamstyle/design.pandamstyle.js';

const styles = create({
  panel: {
    color: token('colors.text.primary'),
    padding: { base: token('spacing.sm'), wide: token('spacing.md') },
    _hover: { opacity: 0.8 },
  },
});
const layout = patterns.stack({ gap: token('spacing.md') });
const card = recipes.card({ size: 'md' });

export const Account = ({ dark, tone }) => (
  <section {...props(dark && themes.dark, styles.panel, layout)}>
    <h2 {...props(card.label)}>Account</h2>
    <button {...props(recipes.button({ tone }))}>Close</button>
  </section>
);
```

## Rules

- Prefer a recipe to a new style, a pattern (`stack`, `inline`, `grid`, `center`,
  `box`) to layout CSS, a theme to color overrides.
- Use a token or finite literal admitted by the property, directly or in a constant.
  A token must fit the property in every theme.
  Only a recipe selection can come from a prop, like `tone`: a declared value,
  `undefined` for the default or, with `responsive`, a map of them:
  `size: { base: 'sm', wide: 'lg' }`.
- Use declared names: `wide` in a property map, `_hover` in a block.
  `check` refuses raw selector and at-rule keys.
  If two can match together, order does not decide:
  [nest one](reference/property-values.md#order-of-conditions).
- A `private` token is not for components: `check` calls it unknown.
- A style belongs to its file. Share a component or recipe, not a `create()`.
- `props()` takes one slot (`card.label`), never `card`. The later argument wins.
- A marker condition matches only where an element applies it:
  `props(markers.card, styles.root)`, with `markers` from the generated module.
  The manifest names its marker. Never type the class.
- Do not edit generated files, cast a refusal away, or change what was not asked.
- If the definition lacks a word, stop and report it. Do not invent it, write a raw
  value, or edit the definition without authorization.

## Proof

Beside the host configuration, run this, then the project build:

```sh
node_modules/.bin/pandamstyle-agent check --owner standalone
```

Repair what a diagnostic names. A typecheck proves neither. When both exit 0,
report files, results and any gap, and stop.

## Another page, only for

- a diagnostic that leaves the repair open: [agent-repair](agent-repair.md)
- a request for a missing word: [agent-extend](agent-extend.md)
- an authorized edit of the definition:
  [definition-format](reference/definition-format.md)
- a project without PandamStyle: [agent-install](agent-install.md)
