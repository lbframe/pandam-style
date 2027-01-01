# PandamStyle Alpha 3 candidate

**Version:** `0.1.0-alpha.3`. **Candidate, not published.** npm has `0.1.0-alpha.2`.
The project owner approves each publication in writing, for one version
([#459](https://github.com/lbframe/pandam-style/issues/459) has the last one). Until then
no tag, GitHub release or dist-tag names this version.
The install link of the [README](../../README.md#install-with-your-agent) names the published
version: a publication changes it to its own tag.

The [Alpha 2 notes](alpha2.md) stay valid for `0.1.0-alpha.2`.
[Changes between versions](../reference/version-changes.md) is the guide for a project that
moves to this version, and the [changelog](../../CHANGELOG.md) lists every change by area.

## Scope

This version continues the core evolution, [#39](https://github.com/lbframe/pandam-style/issues/39).
It is not the end of it: the performance budgets are not frozen, and the final review
([#85](https://github.com/lbframe/pandam-style/issues/85)) has not run. It makes no claim of
complete parity with StyleX or PandaCSS, and none about the agent operations, which have their own
plan. API and behavior may still change, and it is not presented as production-stable.

[What is proved of each capability](../research/ce-15.2-proof-matrix.md) has one row for each of
the 48 capabilities, with its tests. They were compared with StyleX 0.19.1 and PandaCSS 2.2.0;
[a later look](../research/ce-15.2-upstream-refresh.md) says what the newer versions change.

## What is new since Alpha 2

| Area | Ticket |
| --- | --- |
| Order of conditions, fallback values, `null` as a removal | #62 |
| Animation names from `keyframes` resources, motion, transitions and transforms | #63, #64 |
| Global rules, a reset, font faces and counters | #65 |
| Font features, lists, generated content and writing modes | #66 |
| Font files, images, addresses and variables of the host | #67 |
| Responsive selections of a recipe | #68 |
| Seven more layout patterns | #69 |
| Design systems shared as packages | #70 |
| One [package of React components](../reference/component-packages.md) for several projects, also in a repository with workspaces | #580 |
| One verdict of the types and the compiler | #74 |
| Incremental builds that give the bytes of a new process | #75 |
| Variables only for tokens that something reads | #76 |
| Component tests with Vitest, also beside a development server | #79, #560 |
| A strict policy for styles on each host, without an exception | #81 |
| Column rules, one easing for each transition | #82 |
| 54 more properties that a definition can approve | #582, #601 |
| One order of the border records and their parts | #595 |
| An edit of any module that the definition imports is followed | #560, #564 |
| `.vue`, `.svelte`, `.astro` and `.mdx` files are refused by their name | #583, #588 |
| Edits during a refusal, and edits of a package, in development | #563, #594, #597 |

These gave a wrong style without a message, and no longer do:

| Case | Now | Ticket |
| --- | --- | --- |
| An attribute and a state of one marked element | The attribute wins | #575 |
| An attribute and a state inside `:has()`, `:is()` or `:where()` | The attribute wins | #530 |
| The same selector, with its attribute in another place | One weight | #578 |
| A frame or a `$use` with two properties of one side | The order of a style | #474 |
| `textShadow` with a token that has `inset` or a spread | Refused | #529 |
| Two global rules, one condition in two spellings | Refused | #533 |
| `create`, or `ds.create`, behind more modules than `maxRelayDepth` | Refused, with the chain | #558, #614 |

## Hosts

The hosts, versions and modes are those of the
[installation contract](../agent-install.md#qualified-hosts). One row is new: component tests with
Vitest 4.1.11 on Vite 8.3.1. Next.js is supported with the App Router only.

## Browsers

[CE-13.4](../research/ce-13.4-browsers.md) has the runs.

| Browser | What is known |
| --- | --- |
| Chromium | Every qualification runs in it |
| Firefox 142, Electron 44.7 | The values of the compiled CSS, and the pages of the four hosts |
| Safari, iOS, Edge, Android | Not qualified: nobody ran them. The Linux build of WebKit ran, which is not Safari |

The default targets are Chrome, Edge and Android Chrome 120, Firefox 121, Safari and iOS 18.2. They
are read from public data, and no browser ran at these first versions.

## Known limits

### Accepted limits

The [scope decision of 2027-01-01](../architecture/core-evolution-scope-2027-01-01.md) accepts them.
They are not proved.

| Capability | The limit |
| --- | --- |
| CAP-02, keywords | `revert-layer` is refused everywhere: its result would change with `useCSSLayers` |
| CAP-09, borders, and CAP-28, cascade | Only the default style resolution promises the order of a logical side beside a physical one. `application-order` and `legacy-expand-shorthands` [do not](../reference/property-values.md#which-declaration-wins): 56 and 252 of 812 pairs differ there |

### Pending

CAP-47, performance, and CAP-48, the published archives.

### Left out

- 18 properties that Chrome, Firefox or Safari lacks, until the three have them (#601):
  [the list](../architecture/core-evolution-scope-2026-12-31.md). They are refused.
- Deferred, not supported, in [#460](https://github.com/lbframe/pandam-style/issues/460):
  registered custom properties (CAP-37), anchor positioning (CAP-38), view transitions (CAP-39),
  scroll timelines, starting styles and `@scope` (CAP-40), and source formats other than JavaScript
  and TypeScript modules (CAP-42), such as Vue, Svelte, Astro and MDX.
- `!important`, `outline: none` and `-webkit-tap-highlight-color`.
  [The migration guide](../agent-migration.md#cascade-animation-and-motion) says what to write.

Two calibrated designs hold 1,902 declarations.
[11 of them](../architecture/core-evolution-effective-coverage.md) have no expression: three are
invalid CSS, and eight are refused on purpose. An expression is not a migrated page.

### One stylesheet

An application has one stylesheet. The first page also loads the rules of the other routes, and a
navigation loads none ([ADR 0012](../architecture/adr/0012-one-stylesheet.md)).

### Open issues that a project can meet

Each one was open on 2027-01-01. The text is from the issue, and nothing was measured again here.

| Issue | What a project sees |
| --- | --- |
| #427 | Next: a file that changes while the server starts stays old until its next save or request |
| #470 | Rsbuild: a file created just after an import that names it can stay unseen until the next save. Seen once |
| #521 | Next with webpack: `global-error` and `global-not-found` have no PandamStyle stylesheet, without a message |
| #526 | Vite: `.pandamstyle` can keep the previous generation with `sharedPlugins` and two environments. The next edit repairs it |
| #571 | In development, a definition that needs a loader of the host, such as `--import tsx`, may not load. A link that points to another file is not followed |
| #615 | Rsbuild: a watch build does not see that the link of a design-system package was removed |
| #598 | Next with Turbopack: repeated edits of a large font can end with `PMS_TRANSPORT_RETENTION_LIMIT` |
| #475, #547 | The types accept a few forms that the compiler refuses |
| #479 | A condition with both `all` and `marker` ignores the marker |
| #482 | An ellipsis and a line clamp on one element show one line. An ellipsis has no effect on an inline element |
| #493 | With declared targets, `paintOrder`, the `fill-box` and `stroke-box` clips and a few others are refused as unknown |
| #542 | The two historical style resolutions get block sides wrong in vertical text |
| #550 | The approval of a resource of a package is by name: a new version can give that name to another kind |

Four more limits have no open issue:

- Next development, also without PandamStyle: an edit saved while the page reloads can be missing
  until the next save (#569).
- Rsbuild development (#604): a save loads the page once with one environment, and twice with
  several, such as a browser and a server. One more load comes when a page was opened, reloaded or
  still loading in the five seconds after a save, when a publication failed, or when Rspack reports
  one save twice. A save without a change loads the page once. With a server that takes more than
  five seconds for a document, a page can stay old until the next load. With one environment and a
  slow connection to the development server, a page that loads during a save can keep the old
  stylesheet until the next load (#633).
- Vite, also without PandamStyle: no module can import a file whose name has a `%`, a `#` or a `?`.
  A script of the HTML can name one with a `%`, but an edit of it needs a page load by hand.
- Two versions of one package of components on one page do not work: the last stylesheet wins. These
  packages were tried with npm workspaces only, not with pnpm or Yarn (#580).

## Moving from Alpha 2

[Changes between versions](../reference/version-changes.md#from-010-alpha2) has each refusal and
each change on the screen, with the text before and after. Install the six packages in one exact
version, run `check`, then look for what no diagnostic names:

- an animation name: it comes from a `keyframes` resource now;
- two conditions of one weight on one property, and a state beside an attribute;
- a border record beside another one, on one element;
- a stylesheet of your own that names a generated variable, class or animation;
- a field of the definition that had no meaning before, such as `packages`, `patterns` or `reset`.

Regenerate the module, the types, the manifest and the stylesheet together.

## The candidate archives

This is the one place that says how the archives are made and used. A test, a measure or a
migration of the candidate installs these archives, never the packages of the workspace.

### Make them

From a clean tree at the commit to test, with the dependencies of `yarn.lock` installed:

```sh
node tools/pms/package-qualification.js --candidate-archives <output>
```

`--offline` after `--candidate-archives` makes `npm install` read its cache only. The
output has:

- `removal-gate-archives/`: the six archives, by package and version.
- `candidate.v1.json`: the version, the commit, its tree, the toolchain, and for each archive
  its SHA-256, its npm integrity and the size and SHA-256 of each file.
- `report.json`: the result of each check.

The record has no time and no path. Two runs on one commit, from two directories, give
the same archives and the same record when Node.js, npm, zlib and the `umask` are the
same. Another zlib or `umask` gives an archive with other bytes: then the digest of the
archive differs, and those of its files do not.

### Check them

```sh
node tools/pms/candidate-record.js archives <candidate.v1.json> <directory with the archives>
node tools/pms/candidate-record.js installed <candidate.v1.json> <project>
```

The first refuses a changed, missing or added archive. The second reads each copy of the six
packages in `node_modules` of the project, nested ones and those of pnpm too. It refuses
another version, a changed, missing or added file, and a link that leaves the project, such
as one to the workspace. Run it before a test and write the `commit` and the digests with
the result.

### What a later fix makes void

- A commit that changes a packed file gives other archives. Make them again, and write a new
  record. Never edit an archive or a record.
- A result holds for the digests that it names. When the archive of `core` or
  `compiler` changes, each result with the old one is void. When the archive of a host or of
  `agent` changes, the results that used that package are void.
- A commit that changes no packed file gives the same archives with another `commit` in the
  record. The results stay valid. Compare the digests to prove it.
- The release workflow does not take these files. It publishes what the `tests` run of the
  release commit packed. Compare the digest of each file with the record.

### What is checked, and where

| Check, on the installed archives unless it says otherwise | Where |
| --- | --- |
| Clean tree, exact pins, exports, licences and notices, no added file, no test, no private path, no secret. On the archives | The command |
| Each file against the archive and the record, without the workspace | The command |
| Each entry imports, each executable answers, the types of each entry | The command |
| Two source maps that lead to a source, a font file and an image of a definition | The command |
| [The removal gate](../../tools/README.md#removal-gate) | The command |
| Each of these refuses a wrong archive | CI, `tests`, job `static` |
| Install from the registry, the types in the projects of each host, the SDK, the agent and its MCP server, each host mode in development and production | CI, `tests`, job `pandamstyle-packages` and the host jobs |

The command starts no host and no browser. A green command is not a release qualification.
