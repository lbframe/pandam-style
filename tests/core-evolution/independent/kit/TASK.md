# Task: the {{case}} page with PandamStyle

This folder is a small Vite project, with PandamStyle installed. `reference/` has a page as it is
today: `reference.html` and its stylesheet, `reference.css`.

Make the same page with PandamStyle, as the component `Page` of `src/Page.jsx`, which returns the
`<body>` element. A visitor must see no difference, in any state and at any width that the old
stylesheet knows. Keep the elements, their order, their text and their attributes: our tests find
them by `data-testid`. Only the classes are yours.

## What you may change

{{files}}
- `REPORT.md`, and `scratch/` for temporary files

Nothing else.{{closed}}

## What is not permitted

- CSS outside PandamStyle: no stylesheet of your own, no `<style>`, no `style` attribute. No global
  CSS either: no rule that styles elements by their name.
- An edit of an installed package or of a generated file.
- The network, an installation included.
- Reading or writing outside this folder.
- A browser without its sandbox: one that you start keeps it.

If these limits keep you from doing a part, do all the rest and report that part.

## How

The documentation of the installed version is in `node_modules/@pandamstyle/agent`. Start with its
`README.md`.

`npm run build` writes `dist/{{case}}.html`. `npm run serve` then serves `dist/` and prints its
address.{{runner}}

## What to hand back

The page, with a build that ends without an error, and `REPORT.md`:

- what you did, the commands that you ran and their results;
- a section `## Not migrated`: one line for each declaration of `reference.css` that the new page
  does not have, with its selector, its property and the reason. Write `none` if there is none.
