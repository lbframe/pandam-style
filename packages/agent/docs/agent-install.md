# Agent contract: install PandamStyle

## Objective

Install the Alpha package for the detected, qualified host and make the
existing project compile with PandamStyle available. Installation MUST preserve
the current styling system and visible behavior. Installation MUST NOT perform
a migration unless the user also requested one.

## Prerequisites and inspection

Before editing files, the agent MUST inspect:

- Framework and version from the manifest and lockfile.
- Actual bundler and how the project starts it. Do not infer this from a
  framework default.
- Package manager from the repository's lockfile and package-manager field.
- Existing scripts, config format (ESM/CJS), TypeScript/JavaScript settings,
  source roots, generated-output paths, and local changes.
- Existing styling dependencies, global CSS imports, design tokens, themes,
  and generated files. Do not remove or rewrite them during installation.

Read the current package metadata and [support records](#qualified-hosts) before
choosing a host package. Exact versions below are compatibility evidence, not
permission to widen a peer range.

## Qualified hosts

| Status | Host configuration | Install integration | Required command/config behavior |
| --- | --- | --- | --- |
| Supported and compatibility-qualified | Vite `8.3.1` on Rolldown | `@pandamstyle/vite` | Register `pandamstyle({ definition, roots })` in the Vite plugin list. |
| Supported and compatibility-qualified for component tests | Vitest `4.1.11` on Vite `8.3.1`, with jsdom | `@pandamstyle/vite` | Vitest reads the configuration above. [Component tests](reference/component-tests.md) has the other versions and the limits. |
| Supported and compatibility-qualified | Next.js `16.3.8` with webpack | `@pandamstyle/next` | `backend: 'webpack'`; use explicit `next dev --webpack` and `next build --webpack`. |
| Supported and compatibility-qualified for semantic development | Next.js `16.3.8` with Turbopack | `@pandamstyle/next` | `backend: 'turbopack', publicationMode: 'semantic-dev'`; run dev through `pandamstyle-next dev --turbopack`. |
| Supported and compatibility-qualified for production build (separate strict mode) | Next.js `16.3.8` with Turbopack | `@pandamstyle/next` | Set `publicationMode: 'strict'`; run `pandamstyle-next build --turbopack`. |
| Supported and compatibility-qualified | Rsbuild `2.2.11` / Rspack `2.2.8` | `@pandamstyle/rsbuild` | Register `pandamstyle({ definition, roots })` in Rsbuild plugins. |

This table is the Alpha 3 compatibility contract. The
[API reference](reference/compiler-api.md) describes the packages and the
diagnostics. Package manifests declare peer
ranges for installation; they do not qualify additional host versions or modes.

Check the installed Node version against each package's declared `engines`
before editing. The engine field is a package requirement; it does not widen the
qualified host/version combinations in this table.

The supported Next.js projects use the App Router. The Pages Router is not supported.

Other bundlers, other versions, Next custom output modes, a competing Next
deployment adapter, webpack worker compilation, a build cache of Rsbuild on the
disk (`performance.buildCache`), the browser mode and the coverage of Vitest, and strict
Turbopack development are unsupported or not qualified. `semantic-dev` is only for the
qualified Turbopack development command; strict production build is a separate
mode. If the detected setup does not match the table, stop before package/config
edits and report the mismatch.

### A strict policy for styles

PandamStyle needs no exception in a Content Security Policy. Its styles are files of the
application, and its code writes no `<style>` element, no `style` attribute and no rule. The styles
of PandamStyle work with this header on every host of the table, in development and in production:

```text
style-src 'self'; style-src-attr 'none'; style-src-elem 'self'
```

- Do not add `'unsafe-inline'`, a hash or a nonce for PandamStyle.
- A definition with a font or an image of the project needs `font-src 'self'` or `img-src 'self'`,
  when the policy limits them. A resource with a `url` needs the origin of that address.
- **Vite in development, with a CSS file that the application itself imports:** Vite writes that file
  in a `<style>` element, so the header refuses it and those styles are missing. Its production build
  is right. For such an application, send the header in production only.
- In development the console also shows refusals that belong to the host. PandamStyle keeps its styles,
  and an edit arrives. With Vite and Rsbuild it is the error overlay, which then has no style: read
  its text, or the terminal. With Next.js it is the development tools and the error page.
- In production no host has a refusal. A `style` attribute that the application itself renders on the
  server is refused: move it to a variant.

The policy says nothing about scripts: each host has its own needs there.

## Allowed actions

1. Resolve the package manager and Alpha package version from the checked-out
   release instructions or package registry tag. Keep all direct PandamStyle
   packages on the same Alpha release.
2. Add `@pandamstyle/core`, `@pandamstyle/compiler`, and exactly one host package
   as direct dependencies. `core` is imported by generated runtime output;
   `compiler/config` is imported by a design-system definition. Add them
   directly so Plug'n'Play and non-hoisting package managers can resolve them.
   Also add `@pandamstyle/agent` as a direct dev dependency at the exact
   installed version of `@pandamstyle/compiler`. It has the `pandamstyle-agent`
   binary for [machine-readable validation](#expected-checks), and these guides
   at the installed version. If the matching package is unavailable, report
   that check as unavailable and continue the host checks.
3. Add the host package integration to the existing config without replacing
   unrelated plugins or config callbacks. Create a design-system definition
   only if none exists; use the project's vocabulary and never invent a visual
   system as part of installation.
4. Set `roots` to the existing app-local JavaScript/TypeScript directories that
   contain PandamStyle-authored modules. Keep the generated output outside those
   roots. Do not use a broad repository root without checking what it covers.
   If the project has no PandamStyle-authored app code yet, create a dedicated
   empty source directory for future modules (for example, `src/pandamstyle`)
   and use only that directory as the root. Do not include the general app source
   tree just to activate the adapter; keep existing CSS imports and styling code
   outside the covered roots until those files intentionally adopt PandamStyle.
   This is also valid for Next.js with webpack, except with `0.1.0-alpha.2` and
   earlier: there, a root MUST cover the `app` directory that holds the root layout.
   Without it the pages have no style and no message says so
   ([#518](https://github.com/lbframe/pandam-style/issues/518)). If the compiler of
   such a version refuses existing code in that directory, stop and report it.
5. Update only the script/config entry needed to launch the selected qualified
   host mode. Preserve existing script names and behavior where possible.

For a project that already has an earlier version, change the versions together, then
follow [Changes between versions](reference/version-changes.md).

For npm, the direct dependency form is:

```sh
npm install --save-exact @pandamstyle/core@0.1.0-alpha.3
npm install --save-dev --save-exact @pandamstyle/compiler@0.1.0-alpha.3 \
  @pandamstyle/vite@0.1.0-alpha.3 @pandamstyle/agent@0.1.0-alpha.3
```

If npm does not have this version, it is a candidate that is not published. Follow
the install link of the repository's README instead: it names the guide of the published
version. When the task names the candidate, ask for its archives. The versions are exact, because `install.plan` accepts no range. The tag `@alpha`
gives the current Alpha release: with it, keep `--save-exact`, and give the four
packages one version. Keep them on one version whenever the lockfile changes. Do not rely on bare package
requests or treat npm's `latest` tag as the stable PandamStyle channel. The
first stable PandamStyle release will make `latest` authoritative for stable
installation.

Replace `@pandamstyle/vite` with `@pandamstyle/next` or
`@pandamstyle/rsbuild` for the detected host. Use the equivalent `pnpm add`,
`yarn add`, or `bun add` operation, with its option for exact versions, while preserving the repository's package
manager and lockfile. If the Alpha tag is not available, stop and report the
registry/version mismatch; do not silently install a stable or local workspace
copy.

### Host configuration shapes

Adapt these fragments to the existing file format, config callback, roots and
plugins. Do not overwrite a user's existing config.

Vite:

```js
import { pandamstyle } from '@pandamstyle/vite';

export default {
  plugins: [
    pandamstyle({
      definition: './design.pandamstyle.config.js',
      roots: ['./src'],
      outDir: './.pandamstyle',
    }),
  ],
};
```

Next.js webpack:

```js
import { withPandamStyle } from '@pandamstyle/next';

const nextConfig = {};

export default withPandamStyle({
  backend: 'webpack',
  definition: './design.pandamstyle.config.js',
  roots: ['./app', './components'],
})(nextConfig);
```

The roots above are examples; include only directories that exist, and keep `./app`
for webpack with `0.1.0-alpha.2` and earlier. The adapter adds the stylesheet to each
`layout.js`, `.jsx`, `.ts` or `.tsx` in `app` or `src/app`, and changes nothing else in
a layout outside the roots. The Pages Router is not supported
([#523](https://github.com/lbframe/pandam-style/issues/523)): put the pages that use
PandamStyle styles below such a layout. A warning names the pages where the adapter did
not find the stylesheet. It does not stop the build, and it can also name a page that
has no need of it.

The generated module of Next.js is `.pandamstyle/design.js`; the other hosts write
`.pandamstyle/design.pandamstyle.js`, the name in the page examples.

Start and
build with the explicit `--webpack` flag. For Turbopack semantic development,
select `backend: 'turbopack'` and `publicationMode: 'semantic-dev'`, then invoke
`pandamstyle-next dev --turbopack`. For a supported production build, set
`publicationMode: 'strict'` and invoke `pandamstyle-next build --turbopack`.
Do not set `semantic-dev` for webpack, build, or start; strict Turbopack dev is
not qualified.

Rsbuild:

```js
import { defineConfig } from '@rsbuild/core';
import { pandamstyle } from '@pandamstyle/rsbuild';

export default defineConfig({
  plugins: [
    pandamstyle({
      definition: './design.pandamstyle.config.js',
      roots: ['./src'],
      outDir: './.pandamstyle',
    }),
  ],
});
```

Styles are in JavaScript and TypeScript modules: `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts` and
`.tsx`. Write them as ES modules: no host compiles styles behind `require`, and the build of
Vite takes no `import` in a `.cjs` file. JSX is the one of React, with its automatic runtime.
Each host refuses a `.vue`, `.svelte`, `.astro`, `.mdx`, `.mts` or `.cts` file below a root that
imports the generated module, with `PMS_UNSUPPORTED_FEATURE` and the name of the file.
A file can hide that import, and then no host names it: an alias that is not the path, another
module that passes the import on, a link to a file outside the roots, an `import()` or a `require`
with a computed name, or an import between two strings that look like a comment. Recipes keep
their styles there. `create` stops when it runs, and says that the compiler must transform it.

The definition imports author helpers from `@pandamstyle/compiler/config`;
generated application modules import from the configured generated file.
Consult the [definition format](reference/definition-format.md) only when defining
a new system is required.

## Instruction file of the project

Agents that work on the project later need two paths. If the project already has an
instruction file for agents, such as `AGENTS.md`, ask the user whether you can write
to it, and add only these lines, with the paths that exist in this project:

```text
The interface uses PandamStyle. To build or change a component, read
node_modules/@pandamstyle/agent/docs/agent-use.md first.
The vocabulary is in design.pandamstyle.config.js.
```

Keep the rest of the file. Without that permission, change nothing and give the lines
in the report. Create no instruction file unless the user agrees to it. No script of
a package makes this write.

## Forbidden behavior

- MUST NOT rewrite existing CSS, CSS-in-JS, utility classes, tokens or themes.
- MUST NOT remove styling dependencies or change rendered design as an
  installation side effect.
- MUST NOT add PandamStyle runtime APIs or unsupported host integrations.
- MUST NOT broaden `roots` to conceal coverage gaps or add `passthroughUncovered`
  as a blanket workaround.
- MUST NOT hand-edit generated output or weaken TypeScript/build checks to hide
  failures.
- MUST NOT bundle installation with migration, benchmark claims, or design
  refreshes.

## Expected checks

After configuration, run the repository's package-manager install in frozen or
lockfile-preserving mode when available, then its existing type/lint checks.
Run the host's normal production build. Start the supported dev command, verify
the application opens, make one temporary local style edit in an existing
PandamStyle-covered file, verify the host observes it, then restore that edit.
For Next Turbopack, use the qualified wrapper command. Do not run a command for
an unsupported backend just to see whether it happens to work.

For a machine-readable validation result, use the project's local
`pandamstyle-agent` binary when the selected release includes
`@pandamstyle/agent` with the matching compiler version. With the development
server running, check its current revision from the project root. This needs Linux
and the grant `consult`, which is the default.

```sh
node_modules/.bin/pandamstyle-agent check --owner attach --rev session
```

Read `operation` and `outcome` from the JSON envelope on stdout. If
`session.attach` fails, report the refusal and stop that check. Do not start a
second owner. For a `check` response, keep the revision and diagnostics with
the result. A project without a host is
[built with `publish`](reference/agent-cli.md#build-without-a-host).
Keep the host build and dev checks above. Validation alone proves neither
publication nor application behavior. See the
[CLI reference](reference/agent-cli.md) for exit
statuses and owner selection.

If the project has no safe dev smoke path, report that as unverified. Do not
claim a passing build or dev behavior without running it.

## Machine workflow for a declared Vite build

`install.plan` accepts `{ "host": "vite", "mode": "build" }` on a workspace
binding with `consult`. It discovers the project from files without executing
configuration or package scripts. This path requires Linux with procfs,
a compatible Node release, Vite 8.3.1, and direct, exact PandamStyle
dependencies on the compiler's Alpha version. The project needs an npm
`package-lock.json` (version 2 or 3) with matching root declarations and package
versions, the matching project-local installed manifests, and its existing
`build` script set to `vite build`. It also needs an existing
`design.pandamstyle.config.mjs` and an app-local `src/pandamstyle` directory.
Keep existing styling outside those covered roots until adoption.

In `result.plan`, a `ready` plan names the final write (`vite.config.mjs`), its temporary sibling
(`stagingFile`), the declared `buildScript`, and the plan ID and digest. An
`unconfigured` result identifies a missing prerequisite. Other host/mode
combinations and existing Vite configs that would need composition return
`unsupported-capability`. An `integrated` result identifies a byte-for-byte
match of the proposed config and has no planned writes.

After inspecting the plan, invoke `install.apply` with its `planId`,
`planDigest`, and a `scope` of exactly two project-relative paths, the planned
write and the staging file. A missing or an additional path is refused with
`out-of-scope`. The workspace
requires explicit `mutate-sources` authority. With the CLI, run these as
separate commands.

```sh
node_modules/.bin/pandamstyle-agent install.plan \
  --input '{"host":"vite","mode":"build"}'
node_modules/.bin/pandamstyle-agent install.apply --grant mutate-sources \
  --input '{"planId":"<from install.plan>","planDigest":"<from install.plan>","scope":["vite.config.mjs","<staging file from install.plan>"]}'
```

Apply rechecks the installation inputs and publishes the complete config
without replacing an existing file. The receipt gives the written path,
content SHA-256, and plan digest. A stale plan, missing scope, or occupied
staging path requires inspection. On interruption, plan again to observe
current state. An explicitly repeated, still-current request whose final bytes
already match returns `already-integrated` with an empty write receipt. When an
input changed since the plan, the repeated request is stale.

A failure of the file system has its own reason: `project-unreadable`,
`project-read-only`, `storage-full` or `hard-links-unavailable`. Any other one is
`install-io-failed`.

The config is a new file, so this write uses neither the source journal nor
the exclusive source writer lease of the compiler. Its guarantees are:

- **Staging file.** Apply reads the staging file again just before it gets its
  final name. Other bytes, or another file under that name, answer
  `staging-changed`. The file stays, and no config is published.
- **Forced termination.** `vite.config.mjs` is either absent or complete. A
  process killed before publication can leave the plan's staging file. Nothing
  proves who wrote that file, so it stays for inspection, the same plan answers
  `staging-occupied`, and a fresh plan uses another staging path. A process
  killed right after publication can leave the staging path as a second name of
  the config. Repeating the same request removes that name. No journal records
  the interruption. Neither this write nor the journal promises durability
  after a power loss.
- **Second writer.** Two applies can run together. One publishes. The other
  answers `stale-revision`, `staging-occupied`, `staging-changed` or `already-integrated`, and
  replaces nothing. There is no busy answer.
- **Changes during the call.** Apply repeats the inspection after writing the
  staging file. A change that another program makes to `package.json`, the
  lockfile or the definition, or a config it creates under another name,
  between that inspection and the publication is not detected. The journal
  excludes this only because its host declares every writer. Stop other writers
  of the project first, and plan again afterwards to confirm `integrated`.
- **Live owner.** Apply does not look for a live Project Service owner and does
  not advance its revision. Restart the host to load the new config.

Dependency provisioning and build execution require separate authorization.
Run the reported build script only after authorizing execution of the project's
config. The Vite adapter then uses the existing Project Service to validate
the definition and publish artifacts. The install receipt records a config
write. Build output and compiler artifacts provide separate evidence. The
workspace SDK, CLI and [MCP server](reference/compiler-api.md#agent-mcp-server)
share the registry schema. The server offers `install.apply` only when it was
launched with `--grant mutate-sources`.

## Stop conditions

Stop before editing if the host/version/backend is outside the table, package
version resolution is ambiguous, config composition would discard user config,
or a required adapter combination is explicitly unsupported. Stop after install
if a host check fails; preserve the failure and diagnose it with
[agent-repair](agent-repair.md). Do not migrate styling to get installation to
pass.

## Completion report

Report host and exact versions, package manager, direct packages added,
config/scripts/files changed, the lines added to the instruction file or proposed for
it, styling system preserved, commands and results, unverified checks, and any stop
condition. Distinguish install success from migration status.
