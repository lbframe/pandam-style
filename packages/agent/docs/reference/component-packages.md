# Component packages

One package holds a design system and the React components that use it, and several projects
import it. The package is built once. It gives JavaScript, one stylesheet, its types and,
when a project has PandamStyle too, its tokens. [Design-system packages](packages.md) have the
rules of that last part.

## Write the package

These files are a whole package, `packages/ui`. Vite builds it.

```json file:package.json
{
  "name": "@acme/ui",
  "version": "1.0.0",
  "type": "module",
  "files": ["dist", "design", ".pandamstyle/design.pandamstyle.d.ts"],
  "sideEffects": ["**/*.css"],
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./styles.css": "./dist/pandamstyle/styles.css",
    "./tokens": "./design/tokens.js"
  },
  "scripts": {
    "build": "vite build && tsc -p tsconfig.json"
  },
  "dependencies": { "@pandamstyle/core": "0.1.0-alpha.3" },
  "peerDependencies": {
    "@pandamstyle/compiler": "0.1.0-alpha.3",
    "react": "^19.0.0"
  },
  "peerDependenciesMeta": { "@pandamstyle/compiler": { "optional": true } },
  "devDependencies": {
    "@pandamstyle/compiler": "0.1.0-alpha.3",
    "@pandamstyle/vite": "0.1.0-alpha.3",
    "@types/react": "^19.0.0",
    "react": "^19.0.0",
    "typescript": "^5.9.0",
    "vite": "8.3.1"
  }
}
```

The values are in a plain module, because the package and the projects both read them:

```js file:design/values.js
export const tokens = {
  colors: {
    accent: { value: '#0055ff' },
    onAccent: { value: '#ffffff' },
    text: { value: '#172033' },
  },
  spacing: { sm: { value: '8px' }, md: { value: '16px' } },
};
export const conditions = { wide: '@media (min-width: 40rem)', hover: ':hover' };
export const themes = {
  dark: {
    tokens: {
      colors: {
        accent: { value: '#66aaff' },
        onAccent: { value: '#101010' },
        text: { value: '#eeeeee' },
      },
    },
  },
};
```

```js file:design/system.js
import { token } from '@pandamstyle/compiler/config';
import { conditions, themes, tokens } from './values.js';

export default {
  systemId: 'acme-ui',
  tokens,
  conditions,
  themes,
  recipes: {
    button: {
      base: {
        display: 'inline-flex',
        color: token('colors.onAccent'),
        backgroundColor: token('colors.accent'),
        opacity: { base: 0.8, hover: 1 },
      },
      variants: {
        size: {
          sm: { padding: token('spacing.sm') },
          md: { padding: token('spacing.md') },
        },
      },
      defaultVariants: { size: 'sm' },
    },
  },
};
```

```js file:design/tokens.js
import { definePackage } from '@pandamstyle/compiler/config';
import { conditions, themes, tokens } from './values.js';

export default definePackage({
  format: 1,
  url: import.meta.url,
  tokens,
  conditions,
  themes,
});
```

```js file:vite.config.js
import { pandamstyle } from '@pandamstyle/vite';

export default {
  plugins: [
    pandamstyle({ definition: './design/system.js', roots: ['./src'] }),
  ],
  build: {
    lib: { entry: './src/index.ts', formats: ['es'] },
    emptyOutDir: false,
    rolldownOptions: {
      external: [/^react(\/|$)/, '@pandamstyle/core'],
      output: {
        preserveModules: true,
        preserveModulesRoot: 'src',
        entryFileNames: '[name].js',
      },
    },
  },
};
```

```json file:tsconfig.json
{
  "include": ["src"],
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "declaration": true,
    "emitDeclarationOnly": true,
    "strict": true,
    "jsx": "react-jsx",
    "module": "esnext",
    "moduleResolution": "bundler",
    "target": "es2022"
  }
}
```

```tsx file:src/Button.tsx
import type { ReactNode } from 'react';
import { props, recipes } from '../.pandamstyle/design.pandamstyle.js';

type Selection = NonNullable<Parameters<typeof recipes.button>[0]>;

export function Button({
  size,
  id,
  children,
}: Selection & { id?: string; children?: ReactNode }) {
  return (
    <button type="button" id={id} {...props(recipes.button({ size }))}>
      {children}
    </button>
  );
}
```

```tsx file:src/Details.tsx
'use client';

import { useState, type ReactNode } from 'react';
import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
import { Button } from './Button.js';

const styles = create({
  closed: { display: 'none' },
  panel: {
    display: { base: 'none', wide: 'block' },
    color: token('colors.text'),
  },
});

export function Details({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div onClick={() => setOpen(!open)}>
      <Button>More</Button>
      <p {...props(open ? styles.panel : styles.closed)}>{children}</p>
    </div>
  );
}
```

```tsx file:src/Theme.tsx
import type { ReactNode } from 'react';
import { props, themes } from '../.pandamstyle/design.pandamstyle.js';

export function Theme({
  name,
  children,
}: {
  name: 'light' | 'dark';
  children?: ReactNode;
}) {
  return (
    <div {...props(name === 'dark' ? themes.dark : themes.base)}>
      {children}
    </div>
  );
}
```

```ts file:src/index.ts
export { Button } from './Button.js';
export { Details } from './Details.js';
export { Theme } from './Theme.js';
```

- `systemId` belongs to this package alone. No other package and no project has the same.
- `build.lib` gives the class names a prefix of their own, made from `systemId`. Without it a page
  with two systems shows wrong styles, and no message says so. Another bundler does not do it: set
  `engineOptions: { classNamePrefix: 'acme' }` in the options of the plugin. Set it too when a
  configuration has `build.lib` for the command `build` alone: the server and `check` read the one of
  `serve`, and give other names than the build. It is not `x`, and no other
  package has the same.
- `preserveModules` keeps `'use client'` in its own file. Next reads it there. Vite warns
  that the directive can be lost: with one file for each module it stays.
- `emptyOutDir: false` keeps `dist` whole while a project runs. Otherwise each build removes
  the files first, and the development server of the project can lose the package
  until it starts again. Remove `dist` by hand before a release.
- Keep `.js` in the relative imports of the TypeScript files: `./Button.js` is `Button.tsx`. The types
  keep the name, and a project with `moduleResolution: nodenext` finds no other one. Its wrong
  selections then pass, and with `skipLibCheck` no error says so.
- Import no stylesheet in the components. Node, which renders them on a server, cannot load it.
- Do not set `useCSSLayers`, `reset` or a `global` resource here. With layers, a plain `button {}`
  of a project wins over the components. The two others change the whole page of each project.
- Ship `.pandamstyle/design.pandamstyle.d.ts`. The types of the components import it, and without it each
  selection is `any` and no error says so. A project without TypeScript needs none of this: a wrong
  value throws `PMS_INVALID_VARIANT_VALUE` when the component runs.

## Use it in a project without PandamStyle

Load the stylesheet once, in the entry of the application or in `app/layout` of Next:

```jsx file:without/App.jsx
import '@acme/ui/styles.css';
import { Button, Details, Theme } from '@acme/ui';

export function App({ dark = false }) {
  return (
    <Theme name={dark ? 'dark' : 'light'}>
      <Button size="md">Send</Button>
      <Details>All the details</Details>
    </Theme>
  );
}
```

Nothing else is needed: no plugin, no compiler, no configuration. The stylesheet is loaded whole, also
the rules of components that the project does not use.

## Use it in a project with PandamStyle

The definition adds the tokens, and approves the stylesheet by its exact name:

```js file:with/design.js
import ui from '@acme/ui/tokens';

export default {
  systemId: 'shop',
  packages: { ui },
  approvedStylesheets: ['@acme/ui/styles.css'],
};
```

```jsx file:with/App.jsx
import '@acme/ui/styles.css';
import { Button, Details, Theme } from '@acme/ui';
import { create, props, themes, token } from '../.pandamstyle/design.pandamstyle.js';

const styles = create({
  page: {
    display: 'grid',
    padding: token('spacing.ui.md'),
    color: token('colors.ui.text'),
  },
  note: { display: 'none' },
});

export function App({ dark = false }) {
  return (
    <Theme name={dark ? 'dark' : 'light'}>
      <main {...props(dark ? themes['ui.dark'] : themes.base, styles.page)}>
        <Button size="md">Send</Button>
        <Details>All the details</Details>
        <p {...props(styles.note)}>Hidden</p>
      </main>
    </Theme>
  );
}
```

- With Next, `designSystemFile: 'design.pandamstyle.js'` gives the generated module the name of this page.
- **One switch, two systems.** The components read the variables of the package, the pages those of the
  project. So each theme is put on twice, from one value, as above. Content that React renders
  elsewhere, such as a dialog in `body`, needs a `Theme` around it there.
- **`approvedStylesheets`** is a list of files of installed packages that end in `.css`: no path, folder,
  pattern or query. A page then writes `import '<name>';`, without a binding. Without the entry the import is
  refused with `PMS_FORBIDDEN_STYLE_CHANNEL`. [The rules](packages.md#the-stylesheet-of-a-package) say
  which package counts.
- **The order of the two stylesheets does not matter.** No class of one is in the other.
- `overrides` and the themes of the project change its own pages. The components keep the values that they
  were built with. To change them, change the package.
- `props()` refuses to mix references of the two systems. A project changes a component by its props.
- The package imports no generated module of the project, so `roots` does not name it.

## One repository with workspaces

`packages/ui` and `apps/site` in one repository work as npm workspaces, and the project needs
nothing more. pnpm, and Yarn with `node_modules`, give the same links, and no test covers them. React has one
version in the whole repository: two copies break the hooks of the components.

The project loads `dist`. After an edit of the package, build it again, or keep `vite build --watch`
running there. An open page then shows the edit.

With `pandamstyle-next` and Turbopack, the root of Turbopack is the nearest directory with a
`node_modules` that holds both the project and the installed `next`. When the package is a link to
a place outside of it, name a directory above both in `turbopack.root`.

## Several packages

- Two packages with components work on one page when each has its own `systemId`. Load both
  stylesheets.
- A package that uses the components of another one names it in `peerDependencies`. The project then has one
  version, and loads its stylesheet once.
- Two versions of one package on one page do not work. They give the same names to other values, and the
  stylesheet that comes last decides for both. Make the versions one.
