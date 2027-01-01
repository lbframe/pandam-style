# Identities and incremental builds

This page says what each identity of a build covers, and what a warm session, a cold
process and a host promise about it (CE-12.2, #75).

## The rule

After each accepted edit, a warm session publishes the bytes and the identities that a new
process gives for the same files. After a refused edit, nothing on the disk changes, and
the diagnostics are those of a new process.

A host can declare an edit in one revision, and in a later one the deletion or the rename
that was saved with it. When the edit takes away the import of a file that is gone, the
first revision already leaves that file out. An importer that stays is refused by its name.
A deletion that no declared edit touches is seen when it is declared.

No output depends on the path of the checkout, the working directory, the order of the
files or of the requests, the time, the time zone, the locale or the browserslist file of
the host. A browserslist that cannot be read refuses the build.

These fields say how or where a build ran, so they are not compared:

| Where | What |
| --- | --- |
| `build-report.json`, `coverage.json` | `incremental`, `revisionId`, `generationId`. Roots are absolute. A file is named from the working directory of the process, or absolutely when it is outside of it |
| `.<output>.pms-state.json` | The record of those two files, the revision, and two digests that cover them |
| Diagnostics and receipts | `revision`, and the digests of a receipt, which cover the report |

## What each input moves

`x` means that the identity changes when this input does. The table is a test: it changes
each input in one project and reads this page. A `-` in the columns `css map`, `page` and
`session` can be an `x` in a project whose pages use that member.

- `registry` is `registryDigest`, in every file and in the first line of `styles.css`.
- `page` is the compiled code of one page. `artifact set` is `artifactSetDigest`.
- `css map` holds the place of each class name in the stylesheet. It moves when the new name
  of a class has another length or another place, so an edit of one value can leave it.
- `session` is no identity: it says that a page is compiled again.

| Input | registry | module | types | manifest | css | css map | page | artifact set | report | session |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `definition.systemId`, `definition.conditions`, `definition.recipes`, `resources: shadow`, `resources: border`, `resources: font`, `resources: declarations`, `resources: keyframes`, `resources: mask`, `resources: tracks`, `resources: autoTracks`, `resources: clipShape`, `resources: dashArray`, `resources: asset`, `resources: counterStyle`, `resources: fontFeatures`, `resources: fontVariations`, `resources: quotes`, `resources: counter`, `resources: counterGroup`, `resources: hyphen` | x | x | x | x | x | x | x | x | x | x |
| `definition.markers`, `definition.patterns`, `definition.enhancements`, `definition.packages`, `definition.overrides`, `tokens.radii`, `tokens.fontWeights`, `tokens.lineHeights`, `tokens.letterSpacings`, `tokens.shadows`, `tokens.easings`, `tokens.sizes`, `tokens.filters`, `tokens.transforms`, `tokens.opacities`, `tokens.zIndices`, `tokens.ratios`, `resources: global`, `resources: fontFace`, `resources: variable` | x | x | x | x | x | - | - | x | x | - |
| `definition.themes`, `bytes of a resource file`, `file of a package`, `resources: gradient`, `resources: animation`, `resources: filter`, `resources: transform`, `resources: areas`, `resources: floatShape`, `resources: scrollbarColors`, `resources: svgMarker` | x | x | x | x | x | - | x | x | x | x |
| `definition.propertyDomains`, `version of a package`, `tokens.colors`, `tokens.spacing`, `tokens.fontFamilies`, `tokens.fontSizes`, `tokens.durations`, `tokens.borderWidths`, `resources: background`, `resources: content` | x | x | x | x | x | - | - | x | x | x |
| `definition.resourceOrigins`, `definition.approvedResources`, `definition.approvedStylesheets`, `module of a package, the same data` | - | - | - | - | - | - | - | - | - | - |
| `definition.reset` | x | x | x | x | x | x | - | x | x | - |
| `definition.meta`, `metadata of a member` | - | - | x | x | - | - | - | x | - | - |
| `order of the definition` | - | x | x | x | x | - | - | x | - | - |
| `source file` | - | - | - | - | x | x | x | x | x | x |
| `source file, no style` | - | - | - | - | - | x | x | - | - | x |
| `imported module`, `place of a package`, `package.json of a package, the same version`, `engineOptions.enableFontSizePxToRem`, `engineOptions.enableLegacyValueFlipping`, `engineOptions.enableMediaQueryOrder`, `engineOptions.maxRelayDepth`, `engineOptions.propertyValidationMode` | - | - | - | - | - | - | - | - | - | x |
| `way to the design system`, `another page` | - | - | - | - | - | x | - | - | x | x |
| `designSystemFile` | - | - | - | - | - | x | - | x | x | x |
| `roots`, `engineOptions.enableLogicalStylesPolyfill` | - | - | - | - | - | - | - | - | x | x |
| `useCSSLayers` | - | - | - | - | x | x | - | x | x | x |
| `auditPolicy` | - | - | - | - | - | - | - | - | x | - |
| `targets` | - | - | - | x | - | - | - | x | x | x |
| `engineOptions.classNamePrefix` | - | x | - | - | x | x | x | x | x | x |
| `engineOptions.styleResolution` | - | - | - | - | - | - | x | - | - | x |

What follows from it:

- `artifactSetDigest` covers the module, the types, the manifest and the stylesheet. It
  does not cover the code of the pages, the CSS map or the reports: `styleResolution`
  changes the code of a page and nothing else. The key of a page is its own digest.
- The stylesheet declares the variables that a rule or the code of a page reads. So the
  first use of a token in a page, or its last one, changes the rules of the tokens too.
- `registryDigest` does not cover the order of a definition, its descriptions, the targets
  or the engine options. Do not use it alone as the key of a cache.
- `resourceOrigins`, `approvedResources` and `approvedStylesheets` only refuse. `maxRelayDepth` changes a page only when more modules
  than that lie between it and the design system: its import is then refused.
- The files of a resource are inputs: their names in the output hold a digest of the bytes.
- A package counts by its prefix, name, version and data, and by the bytes of its files. Its
  place does not count: linked or installed, it gives the same output. Another version
  compiles each page again, and so does each other edit of its `package.json`.
- The digests are taken after the target transformation.
- The packages of the compiler and of the runtime have one version. The compiler keeps no
  cache on the disk, so a new version compiles each page again. `compilerContractVersion`
  and `abiVersion` say whether two sets can be used together.

## When a publication fails

A write that fails leaves the old files or the new ones, never some of each. A process
that ends between two writes can leave the output directory absent; the next session
restores it before it builds. In both cases the next publication is whole, and nothing
stays beside the output. A second process on the same output is refused.

## The final stylesheet of each host

| Host | The file that a page loads | It keeps | To find the canonical file |
| --- | --- | --- | --- |
| Vite | `pandamstyle/styles.css` | Every byte | Its SHA-256 is `artifacts.css.sha256` in `artifacts.json` |
| Rsbuild | `static/css/<name>.<hash>.css` | The first line and the rules | The first line has the `registryDigest`. `pandamstyle/styles.css` beside it is the canonical file |
| Next | `.next/static/css/<hash>.css` | The rules. Next minifies, and can drop the first line | Compare the rules with `.pandamstyle/styles.css`: `hostCssIdentity` in `tools/pms/host-css-identity.mjs` |
| Next with Turbopack | `.next/static/chunks/<hash>.css` | The rules. The minifier writes a color or a list shorter | The same. The adapter keeps `:dir()` and `light-dark()` out of the rewrites of Turbopack |

The CSS map leads each class to the `create()` call that wrote it, also for a rule of the
target transformation. A rule of the definition has no place in a page. Vite writes the map
as `styles.css.map` without a link in the stylesheet, which would change its bytes.

A host that keeps compiled pages between two runs needs one file that changes with them.
For Next this is the generated module, which holds the `registryDigest`. The definition
file alone is not enough, because it imports packages and other modules. The
plugin for Rsbuild does not see a page that Rspack keeps on the disk, so it refuses that
cache at the start: `performance.buildCache`, or a `cache` in `tools.rspack` of another type than `memory`.

## What a development server follows

| Input | An edit is seen |
| --- | --- |
| The definition file, and the files that its resources and packages name | Yes |
| A linked package: its `package.json`, and the modules that `url` reaches by relative imports inside the package | Yes |
| An installed package: its `package.json` | Yes |
| The modules of an installed package that keeps its version | No |
| Any other module or JSON file that the definition loads, directly or not, inside the project or outside of it | Yes, and its deletion and its return |
| A file that the definition reads by itself, such as with `fs` | No |
| A `package.json` that was not there, or a second copy of a package installed nearer to the definition | No |

After an edit that is not seen, start the server again. A build always reads each file. A
definition given as an object cannot be loaded again: only the files of its resources and the
`package.json` of its packages are read again.

The definition is all the files that its evaluation loaded (#564). Node keeps each module
that a process imported, and no call removes one. So Rsbuild, Next and `vite build --watch`
load the definition in a worker, whose memory goes with it: once at the start, and once for
each edit. A load takes 30 to 70 ms. The worker shares no `globalThis` with the configuration
of the host. `rsbuild build --watch` knows that it watches only when it runs, so it has loaded
the definition in its own process before. The development server of Vite loads it in a Vite
environment of its own. A build of one run loads the definition as before.

While an edit is refused, the accepted output stays. The page shows the refusal, with the
file at fault, until a save corrects it.

## The test

`incremental-matrix.js` makes projects from the registrations and edits them at random. A
new kind of property, resource or pattern is covered without an edit. A new kind of input
is one entry of `EDITS`, and one row above. A package is real files, linked or installed,
and the cold process has them at another path. A field of the definition, a field of the
configuration or an engine option without a row fails `incremental-identity-test.js`.

```sh
PMS_INCREMENTAL_SEEDS=1,2,3,4 PMS_INCREMENTAL_STEPS=100 \
  yarn jest --config jest.config.js incremental-matrix-test
```

A second run of random steps only moves files, and declares each step in two parts: the
edits and the deletions, in both orders. The name of the test has the seeds. One seed gives the same steps each time.
