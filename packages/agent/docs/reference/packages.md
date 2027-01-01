# Design-system packages

A package shares tokens, themes, conditions, recipes and resources between projects. It
is input: the project has one definition, one generated module and one set of types, and
it alone decides what is allowed. The [definition format](definition-format.md) applies in
a package too.

## Write a package

```js package
import { definePackage, token } from '@pandamstyle/compiler/config';

export default definePackage({
  format: 1,
  url: import.meta.url,
  needs: { propertyDomains: { isolation: { values: ['isolate'] } } },
  tokens: {
    colors: {
      accent: { value: '#0055ff', visibility: 'public' },
      raw: { value: '#00aaff', visibility: 'private' },
    },
  },
  conditions: { wide: '@media (min-width: 60rem)' },
  recipes: {
    button: { base: { isolation: 'isolate', color: token('colors.accent') } },
  },
  resources: {
    logo: { kind: 'asset', value: { file: './files/logo.svg', svg: true } },
  },
});
```

- The module is an ES module that Node can import, and `@pandamstyle/compiler` is a peer
  dependency. The name and the version are those of the `package.json` above it.
- `format` is the version of this format, the integer 1. `url` is always `import.meta.url`.
- Write your own names, without a prefix. You can refer to no other name.
- `needs` says what the project must allow: `propertyDomains`, and `reset: 'base'`.
- The other fields are `tokens`, `themes`, `conditions`, `markers`, `recipes` and
  `resources`. `patterns`, `resourceOrigins`, `approvedStylesheets`, `enhancements` and
  `systemId` belong to the project.
- A package cannot bring another one. Give it tokens of its own: the project
  [connects them](#override-a-value).

## Use a package

```js package
import brand from '@acme/brand';

export default {
  systemId: 'shop@1',
  packages: { brand },
  approvedResources: ['brand.logo'],
  propertyDomains: { isolation: { values: ['isolate'] } },
};
```

The key in `packages` is the prefix. You choose it, and a page shows where a name is from.

| In the package | In the project and its pages |
| --- | --- |
| Token `colors.accent` | `token('colors.brand.accent')`: the category stays first |
| Recipe `button` | `recipes['brand.button']()` |
| Theme `dark` | `themes['brand.dark']` |
| Resource `logo`, marker `card` | `['$resource', 'brand.logo']`, `brand.card` |
| Condition `wide` | `wide`: conditions are shared |

`context` and `query` give these full names. A private name of a package does not exist
for the project, its pages or another package.

A refusal says what to write. The usual ones, by `context.reason`:

| Reason | Do |
| --- | --- |
| `package-needs` | Add the entry of the message to `propertyDomains`, or `reset` |
| `approval-missing` | Read the resources, then copy `approvedResources` from the message. Each one publishes a file or writes a global rule (`global`, `fontFace`) |
| `package-name` | A name of yours starts with a prefix. Rename it, or use `overrides` |
| `condition-conflict` | Two owners give `wide` two texts. Decide in `overrides.conditions` |
| `package-format` | Install a compiler or a package that fits |
| `package-twice` | Keep one version. The message has both |
| `package-json`, `package-url` | Correct the package: it has no valid name and version, or no `import.meta.url` |

A fault inside a package has `context.package`, with its name and version. Install another
version, or override the value: do not edit `node_modules`.

An address of a package needs its origin in your `resourceOrigins`.

Two projects with the same package are still two systems. `props()` refuses to mix their
references. An application that shares pages shares the definition.

## The stylesheet of a package

A page imports no stylesheet: `PMS_FORBIDDEN_STYLE_CHANNEL`. [A package of components](component-packages.md) brings one of its
own, and the definition approves it by its exact name:

```js fragment:definition
approvedStylesheets: ['@acme/ui/styles.css'],
```

A page then writes `import '@acme/ui/styles.css';`, without a binding. Each name is one file of an
installed package that ends in `.css`: no path, folder, pattern or query, and no name twice. This approves the
import alone. The compiler does not read the file, so a stylesheet of another origin can change
each page. A name that no page imports is no error.

The page that imports it finds the package in a `node_modules` beside it or above, where a workspace
is a link. Otherwise the import is refused, with the same code:

- The package is not installed, or the name is an alias of the bundler, such as `~/global.css`.
- It is the project itself, by its own name and `exports`, or by a link to a directory that holds the page.

The refusal covers each form whose text names a stylesheet: `import`, `export … from`, `import()`,
`require()` and `import.meta.glob('./*.css')`, with each query, for `.css`, `.scss`, `.sass`, `.less`,
`.styl`, `.stylus`, `.pcss`, `.postcss` and `.sss`, in capitals too. These forms are not seen, so look for
them in a review:

- `new URL('./theme.css', import.meta.url)`. It gives an address, which a page can also use for other things.
- A glob that names no such extension, such as `import.meta.glob('./themes/*')` or `./*.s[a-c]ss`, or a
  computed one. One with more than 1,000 possible extensions is refused.
- A glob in another form: `import.meta?.glob`, `(import.meta as any).glob`, `'./*.css' as string` and
  `import.meta.globEager`, which Vite no longer has.
- `require.context()` and `import.meta.webpackContext()`.

A file that the package does not have is refused by the bundler. The compiler does not know the aliases:
give none the name of an installed package. After an install, start the development server again.

## Override a value

```js package
import brand from '@acme/brand';
import ui from '@acme/ui';

export default {
  systemId: 'shop@1',
  packages: { brand, ui },
  approvedResources: ['brand.logo'],
  propertyDomains: { isolation: { values: ['isolate'] } },
  overrides: {
    tokens: {
      'colors.brand.accent': { value: '#cc0000' },
      'colors.ui.accent': { ref: 'colors.brand.accent' },
    },
    conditions: { wide: '@media (min-width: 64rem)' },
  },
};
```

`overrides` has `tokens`, `conditions` and `resources`, by full name. Each name must be a
public one of a package. A token keeps its category and its visibility, a resource its
kind, and a condition its at-rule or selector.
A whole group is refused, with the names of its tokens. No recipe or theme is
replaced: write another recipe, or a theme that `extends` the one of the package. Nothing
else replaces a name: one written twice is refused.

## Files

A path starts at the module of `url`. It must end inside the directory of the
`package.json`, after every link is resolved. A link in the package that leaves
it is refused with `file-outside`. The link that a package manager makes for the package
itself is allowed. The other rules are those of
[files](property-values.md#files-addresses-and-host-variables). A font or an image that no
page uses is not published.

## Versions and edits

`manifest.json` and `build-report.json` have `packages`: `prefix`, `name`, `version` and a
`digest` of the data. No file has a path of the machine.

The development servers follow a package that is a link to its sources, as they follow the
definition: its modules, reached by relative imports, and its files. They follow an installed
package by its `package.json`: an edit in `node_modules` that keeps the version is not seen.
Another version starts the session again. `definition` must be the path of a module: the hosts
cannot load an object again.

`extend.check` and `extend.apply` edit a definition that imports packages by
`import name from '...'`, with the packages that the server has loaded. Add or remove a package
by hand. No check edits a package.
