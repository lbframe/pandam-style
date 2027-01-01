# Changelog

## Unreleased

The sources are the candidate `0.1.0-alpha.3`, which is not published.
[Changes between versions](docs/reference/version-changes.md) says who has to do something,
with the text before and after.

### Tests

- Component tests with Vitest 4.1.11 on Vite 8.3.1 (#79). Vitest starts Vite without updates,
  and `@pandamstyle/vite` then took no save: watch mode kept the old design system, and a
  refusal stayed after its correction. Both now follow each save, and each new, renamed or
  deleted file, in a workspace too. The compiled copies in the output directory are no longer
  run as tests. A request after a start that failed names the cause, not a closed session. A
  reporter or a `vcsProvider` can be a file of the project.
  [Component tests](docs/reference/component-tests.md) has the configuration and the limits.
- Component tests run beside a development server, and two projects of a workspace can share one
  root (#560). A test run writes no output and reads none. Its module and stylesheet come from the
  sources, with the fonts and images as `data:` addresses. So a run no longer leaves the types on
  the disk: a CI that runs `tsc` builds first. An agent no longer attaches to a test run.
- `createProjectSession` has `publication: 'none'`, for a session that takes no lease and writes
  nothing (#560). [The API reference](docs/reference/compiler-api.md#compiler-project-service)
  has its rules.

### Properties

- 53 more properties can be approved with `propertyDomains` (#582). Layout and scrolling: `float`,
  `clear`, `zoom`, `boxDecorationBreak`, `page`, `containIntrinsicSize` and the four names of one axis,
  `overflowAnchor`, `scrollbarWidth`, `scrollbarColor`. Text: `fontVariant`, `fontPalette`,
  `fontSizeAdjust`, `hyphenateCharacter`, `textAutospace`, `textBox`, `textBoxTrim`,
  `textBoxEdge`, `WebkitTextFillColor`, `WebkitTextStroke` and its two longhands. SVG: the
  geometry `cx` to `ry`, the markers, the gradient stops, `textAnchor`, `alignmentBaseline`,
  `baselineShift`, the filter colors, `colorInterpolation` and `shapeRendering`. The rest:
  `maskMode`, `maskType`, `imageOrientation`, `printColorAdjust`, `transformBox` and `willChange`.
  None has a default. [Property values](docs/reference/property-values.md) has the values, and
  what is refused.
- Three kinds of resource are new: `scrollbarColors`, `hyphen` and `svgMarker` (#582).
- `hyphenateLimitChars` can be approved with `propertyDomains` (#601): one to three limits, such as
  `6` or `'6 3'`. The default browser targets refuse it. 18 planned properties that Chrome, Firefox
  or Safari lacks stay refused until the three ship them:
  [the decision](docs/architecture/core-evolution-scope-2026-12-31.md) has the list.
- Two border properties that set the same side have one order in the default style resolution
  (#595): the more specific one wins, in one style, in `props()`, in recipes and in resources.
  Before, the alphabet decided between two records, such as `border` and `borderInline`, and
  between a record and a part, such as `borderTop` and `borderWidth`. So `borderTop`, then
  `borderColor`, keeps the color of the record. A stylesheet with a record of a side or an axis,
  or a list on `borderInlineStyle` or `borderInlineWidth`, can have its rules in another place.
  Elements without two such properties render as before, and every other stylesheet is the same.
  [Which declaration wins](docs/reference/property-values.md#which-declaration-wins) has the order,
  and [Changes between versions](docs/reference/version-changes.md#what-changes-on-the-screen) says
  how to find these elements.
- In `application-order`, `margin`, `padding`, `inset`, `borderColor`, `borderStyle`, `borderWidth` and
  their axes now remove each earlier logical longhand (#595). `paddingInlineStart` stayed after a
  later `padding`. The page says which pairs the two other style resolutions do not promise.
- A frame and a `$use` give what the same declarations give in a style, in the three style
  resolutions (#474). In `application-order` and `legacy-expand-shorthands` a frame took its
  declarations as text, and a property that `$use` or a later line wrote again kept its first
  place. The default gives the same output as before.
- `textShadow` refuses a `shadows` token with `inset` or a spread length, at the place of the use
  (#529). A browser dropped that declaration without a word, and with it the earlier values of a list.
- The refusals of `clip`, of `outline: none` and of `-webkit-tap-highlight-color` name what to write
  instead (#520), and so does the [migration guide](docs/agent-migration.md#cascade-animation-and-motion).

### Order of conditions

- An attribute inside `:has()`, `:is()` or `:where()` wins over the states there (#530):
  `:has([aria-invalid="true"])` over `:has(:focus-visible)`. The states won before.
  [Order of conditions](docs/reference/property-values.md#order-of-conditions) has the rule for a list.
- A selector has one weight for one meaning (#578). `:hover[aria-selected="true"]` weighed less than
  `[aria-selected="true"]` alone, so its style was lost, and `[data-open]::before` less than
  `::before`. The place of an attribute no longer counts, and a pseudo-element keeps its
  weight after a function. Two other definitions change (#614): a parent, `[data-theme] &`, now
  wins over `:not([data-z])`, where the declared values decided before, and an attribute with two
  colons in its value, `[data-key="a:b:c"]`, weighs as each other attribute. It lost to `:hover`.
  The default conditions keep their output.

### Browsers

- The styles of PandamStyle work on each host with the header
  `style-src 'self'; style-src-attr 'none'; style-src-elem 'self'`, in development too, without a
  nonce or an exception (#81). In development, Vite writes a CSS file that the application itself
  imports in a `<style>` element, which this header refuses.
  [Installation](docs/agent-install.md#a-strict-policy-for-styles) says which refusals of the console
  belong to the host.
- The CSS of the compiler is now compared with plain CSS in Firefox, in Electron 44.7 and in the
  Linux build of WebKit too (#81). No output changed. Safari, iOS, Edge and Android are not
  qualified: there, the browser targets of a project say only what the public data of support says.

### Builds

- Next with Turbopack builds an MDX page below a root that does not import the generated module
  (#590). It stopped with `PMS_STALE_REVISION`.
- Each host names a `.vue`, `.svelte`, `.astro` or `.mdx` file below a root that imports the
  generated module, with the accepted formats (#583, #588). It reads the text of the file, so it
  does not see an alias that is not the path, an import through another module, a link to a file
  outside the roots or a computed name: `create` then stops with `PMS_UNCOMPILED_CREATE`. Rsbuild
  and Next gave the error of their bundler. Vite refused each `.vue` file of the project; one
  that does not import that module now passes.
- Each host names a `.mts` or `.cts` module below a root that imports the generated module too (#85).
  Vite and Rsbuild did not compile it, so `token()` stopped in the page, and Next with Turbopack had
  no rule for it. Next with webpack gave it to the compiler, and now refuses it like the others:
  rename it to `.ts`. This is also so for a module with recipes only, which Vite and Rsbuild did
  run. An `import type` is no such import, but `import { type X }` is one.
- Rsbuild with a web and a node environment prints no error for a correct edit that replaces a
  compilation that still runs (#627), in development and with `build --watch`. It printed
  `PMS_STALE_REVISION: The asset compilation was superseded.`, then built the edit. An error that
  stays is printed by the compilation that replaces it. A file that is saved in the short time between
  its read by the bundler and the end of the build still gives
  `PMS_STALE_REVISION: A loaded source changed during compilation`, then the build of the edit.
- `vite dev` follows an edit of a module that the definition imports, directly or not (#560).
  The page kept the old design system until a save of the definition itself. A save that empties
  the file first no longer gives a refusal that stays, and a server that closes while it loads
  the definition no longer waits for ever. An `import()` with a computed name is followed too.
- `vite dev` no longer reloads the page of a project with design-system packages when the watcher
  tells the unchanged definition as a new file during the start (#481).
- `vite dev` no longer loads a page again when nothing in the definition or its packages changed
  (#587). The first page of a server that started just after a package was written could load twice.
- `vite dev` ends as a new server does after each edit (#594). A file that was broken and
  repaired within 50 ms could stay refused, and so could a package that was removed and came
  back. A change of the design system during a refusal left the old generated module on the page
  after the repair. A subpath import of that module, or its own address, kept the first one
  until the server started again.
- `vite dev` shows an edit that was made while another file was refused, also in modules that
  accept hot updates (#597). The page kept the old module until a reload by hand.
- With Vite, a definition that does not load (a missing file, wrong syntax, a `throw`) gives each
  page and each test `PMS_INVALID_DEFINITION` with the cause and the file, until the correction
  (#560). They kept the last design system, and only the log named the failure. An edit that
  leaves the definition as it is no longer reloads the page.
- Next, Rsbuild and `vite build --watch` follow an edit of each module that the definition loads
  (#564): imported directly or not, JSON, or outside of the project. They kept the old design
  system until a restart. A deleted module is refused until it returns. The accepted output stays
  during a refusal, and the page of each development server names the file. In development Next
  and Rsbuild evaluate the definition in a worker, so it shares no `globalThis` with the
  configuration. Modules of a package installed in `node_modules` still need a restart.
- A `designSystemFile` that leaves `outDir`, by `..`, an absolute path or a link, is refused with
  `PMS_INVALID_CONFIG` (#561). It could overwrite the module of another project. Rsbuild took the
  last part of the path, without a word: a name in a directory of `outDir` now keeps its directory.
- `styles.css` declares only the variables of the tokens that something reads (#76): a rule,
  a recipe, used or not, or a `token()` in a page. An override in a theme alone does not keep
  a token. A large system with 300 tokens loses 13% of its compressed CSS. The classes, the
  module, the types and the manifest do not change. A stylesheet of your own that names a
  hashed variable, such as `var(--x1abc)`, can lose it: use `token()`. The selection holds
  inside one session: compile server and client code in one project whose roots cover both.
- An edit always reaches the stylesheet (#75). A development session could keep the old
  `styles.css` when the new text of a rule had the same length and the same short digest as
  the old one, such as a font token that goes from `Ac` to `BB`.
- `rsbuild dev` compiles each page again after an install of another version of a design-system
  package (#597). The stylesheet was the new one, and the pages could keep the classes and the
  generated module of the old version until a restart.
- `rsbuild build --watch` builds again after the correction of a refused edit (#524). It kept
  the refusal until a new start, and a definition that did not load ended the watch without a
  word. The output of the last accepted build stays during a refusal, also with
  `mode: 'development'`. An edit of a file that no module imports is now built too.
  When the files of the design system cannot be written, the error is printed, and the next edit
  builds again (#617).
  A publication no longer starts another build. With two environments, this second build could
  begin before the end of the first one: files of `dist` were then missing, or the build never ended.
- `pandamstyle-agent --owner standalone` answers when it has released the output directory (#566).
  A server that started at the answer could find the directory still held.
- A linked design-system package can go away and come back during development (#603). `vite dev`
  and `vite build --watch` served it on after its link in `node_modules` was removed, and
  `vite dev` also after its directory of fonts and images was. They now show the cause. Once the
  package is complete again, each host serves it without a restart: Next kept the refusal when the
  link or the `package.json` came back, and `rsbuild dev` when the `package.json` did.
- `rsbuild dev` ends with the error when its session cannot open (#592), as `vite dev` does: for
  example when another process holds the output directory. It kept running, and each page was a 404.
  `startDevServer()` now waits for the session, and rejects with that error, also when the server
  closes before its first compilation. In middleware mode `afterListen()` does the same.
- Rsbuild with a web and a node environment: a save during a compilation could stay refused with
  `mixed-host-revisions` until the next save (#563). Rspack can tell one of the two compilers alone
  of a change. The other one now starts again by itself, with the files that it missed.
- An edit can be saved together with the deletion of the file that it imported (#78). A
  development server could publish the deleted rule once more, then refuse each edit with
  "Covered file could not be read" until a restart. A module that still imports the file is
  now named in the refusal.
- A module that is deleted and quickly written again is found again (#570). The files that
  import it could keep `PMS_COVERAGE_GAP` in a development server until a restart.
- `next build` on webpack keeps its cache between two runs. A page is now compiled again
  after an edit of a module that the definition imports. Before, it could keep classes that
  the new stylesheet does not have.
- `engineOptions.maxRelayDepth` now has an effect on the compiled page. The compiler always
  followed 16 re-exporting modules. A project that sets a lower number, and has a longer
  chain, must raise it.
- An import of `create` or another helper through more modules than `maxRelayDepth` is refused,
  `PMS_COVERAGE_GAP`, rule `coverage.relay-depth`, with the chain and the number to try
  (#558), also when a module on the way has `export * as ds` and the page reads `ds.create`
  (#614). Its styles were not compiled, `check` said nothing, and the page threw an error.
- A correction of `designSystemFile` alone is enough. A session could still refuse the
  imports of the right name until it read the whole project again.
- The order of the rules no longer follows the locale of the machine. An English machine
  keeps its output.
- `coverage.json` names the import that brings a file now, and a refusal no longer says that
  a file of an earlier revision was analysed. The message for a root that does not exist
  has the path in the project, not the absolute one.
- Two modules that import each other keep their source digest when the file that brings them
  is deleted and comes back.
- The memory of a session no longer grows with each new value of a token.
- [Identities and incremental builds](docs/architecture/incremental-identity.md) says what
  each identity covers, and how to find the canonical stylesheet from the one of a host.

### Design-system packages

- A new page, [Component packages](docs/reference/component-packages.md), has a whole package of React
  components with its design system, for projects with and without PandamStyle (#580). The suites
  of Vite and Rsbuild build it, from its archive and as the link of a workspace.
- `@pandamstyle/vite` gives the class names of a library, `build.lib`, a prefix made from its
  `systemId`, unless `engineOptions.classNamePrefix` names one (#580). Two stylesheets on one page
  gave one name to the same declaration, each with another weight, and styles of a library or of
  the project were lost. The names change in each library, and nothing else does.
- `approvedStylesheets` in the definition names the stylesheets of installed packages that a page can
  import, such as `'@acme/ui/styles.css'` (#580). Every other one stays refused, and the refusal of
  one of a package says what to write. The compiler does not read the approved file. The package is
  one of `node_modules`, or a workspace (#622): an alias of the bundler and the name of the project itself
  are refused where a page imports them.
- Projects can share tokens, themes, conditions, recipes, fonts and images in a package (#70).
  The package exports `definePackage()`, and the project adds it in `packages` under a prefix
  that it chooses: `token('colors.brand.accent')`, `recipes['brand.button']`. The project
  approves the files, the global rules and the property values of a package, and a refusal has
  the entries to write. `overrides` replaces a public value. A private name of a package stays in it.
  `manifest.json` and `build-report.json` say which version each name comes from. The development
  servers follow a linked package and a new installed version.
  [Design-system packages](docs/reference/packages.md) has the rules. A project without
  `packages` keeps its output.

### Layout patterns

- A definition can add seven patterns (#69): `patterns: ['container', 'queryContainer',
  'divider', 'float', 'bleed', 'visuallyHidden', 'linkOverlay']`, or some of them. It must
  approve what they write, and a refusal has the entries to add. A page that calls an
  unknown pattern, such as `hstack`, is told what to write. The reference says when a
  bundle, a recipe or a pattern is right. A project without the list keeps its output. A
  field named `patterns` had no effect before.

### Recipes

- Responsive selections (#68). A recipe that names minimum widths in `responsive` takes a
  map on each axis: `recipes.button({ size: { base: 'sm', md: 'lg' } })`. In each state the
  element is exactly what the static selection gives, compounds and slots included. The
  rules are compiled before the page runs, and the types accept only these names. A recipe
  without `responsive` keeps its output.
  [Responsive recipes](docs/reference/responsive-recipes.md) has the rules and limits.
- A computed key of a recipe selection, `{ [axis]: 'sm' }`, is the constant that it names.
  Before, the compiler read the name of the constant as the axis. A key without a constant is
  refused at its place.

### Types and diagnostics

- The types and the compiler give one verdict on a style (#74). An extra field in a record
  or a layer, an empty condition map, and `base` beside `default` are now errors of the
  types too. The compiler takes `null` on a property that only a resource supplies, such as
  `mask`, and refuses a token used as a condition block or as a whole style, which wrote
  nothing. A resource no longer shows a property that `propertyDomains` closes to it. A
  `$use` that is no reference, a `null` namespace and a computed namespace name have a
  located diagnostic. A `counterStyle` with a list as its value has one too. The generated
  types gain 207 bytes. A style that is annotated with `PmsStyleRule` or another exported
  type is accepted as before.
- A stylesheet is refused in a covered file with each query and fragment too, such as
  `@acme/ui/theme.css?inline`, and in `export … from` (#620). Both passed. A relative import with a
  query, such as `./theme.css?inline`, was refused as a file that is not found: it now has
  `PMS_FORBIDDEN_STYLE_CHANNEL`. A file outside `roots` that no covered file imports can still read
  `styles.css?raw`. [Changes between versions](docs/reference/version-changes.md#searches) has a search.
- A covered file is refused for three more ways to bring outside styles in (#625): a style library in
  `export … from`, such as `@stylexjs/stylex`; a stylesheet of a package or an alias that ends in
  `.pcss`, `.postcss`, `.sss` or `.stylus`, or in capitals, such as `.CSS`; and
  `import.meta.glob('./*.css')`. [Packages](docs/reference/packages.md#the-stylesheet-of-a-package)
  names the forms that are not seen, such as `new URL('./theme.css', import.meta.url)`.
- `import.meta.glob` with large groups no longer takes all the memory of Node (#631). The end of the
  pattern decides, so groups before it cost nothing, and `'./{a,b}…/*.{css,js}'` is refused however
  many there are. A pattern with more than 1,000 possible extensions is refused too.
  [Search 5](docs/reference/version-changes.md#searches) now finds each form that is refused, also a
  glob on several lines, `*.{c,sc}ss` and `./x.vue?type=style&lang=postcss`.
- `props(card.root)` on a recipe that the definition does not declare says
  `unknown recipe "card"` (#83). The reason was that a recipe selection has no style member,
  without the name.

### CSS properties

- A definition can approve `columnRuleWidth`, `columnRuleStyle`, `columnRuleColor`,
  `imageRendering`, `dominantBaseline` and `forcedColorAdjust`, and `WebkitFontSmoothing` when
  Electron is the only target (#82).
- `transitionTimingFunction` takes a list, with one easing for each property (#82).
  [Property values](docs/reference/property-values.md) has the values. A definition that uses
  none of them gives the same output.

### Typography

- Fonts, lists, generated content and writing modes (#66): 42 properties exist once
  `propertyDomains` approves a value, among them `fontVariantNumeric`, `listStyleType`
  keywords, `writingMode` and `direction`. `fontStyle` can approve `oblique`, and
  `textDecorationLine` several lines. The definition writes font features and variations,
  quotes, counters and generated content as resources, and a page selects them by
  name. An `asset` can be the image of a list or a part of `content`. A `fontFace` can
  declare a `stretch`. A project that uses none of them keeps its
  output.

### Global rules

- The definition can own the CSS that is not on a class (#65). A `global` resource puts a
  style on `root` or on HTML elements, `reset: 'base'` adds a small reset, a `fontFace`
  resource declares an installed font that a font token names, and a `counterStyle`
  resource gives a value to `listStyleType`. Each class wins over them, with and without
  `useCSSLayers`. A project that declares none of them keeps its output.
- The definition can name a font file, an image, an `https:` address and a variable of the
  host (#67). An `asset` resource gives an image to `backgroundImage` and to the layers of a `background` or `mask`, a
  `fontFace` takes `{ file }` and `{ url }`, and a `variable` resource uses the font of
  `next/font`. Files are published in `assets/` beside `styles.css`. An address needs its
  origin in `resourceOrigins`. `build-report.json` has `loads`, what a content policy must
  allow. Each host serves the files, Next with Turbopack too, below its base path or asset
  prefix (#584).
- A string never changes the rule around it (#538). Without `useCSSLayers`, an attribute value of a
  condition or an address with `::` or `{` broke the rule. An SVG file can start with a doctype
  that has no internal subset. A `variable` cannot take a name that the compiler gives to tokens.
- Two `global` resources with one property of one element are refused also when their conditions
  are one condition in two spellings, such as `:hover:focus` and `:focus:hover` (#533). The page
  names what is not compared.

### Hosts

- `rsbuild dev` loads the open page once for an accepted save, and twice with several environments
  (#604). It loaded it two or three times: the client of Rsbuild, a second compilation of the same
  bytes that the adapter started, and the adapter each asked for a load. With a server, a page that
  was opened or loaded during a save no longer keeps the old document: it is loaded once more.
  [The page of the adapter](packages/rsbuild/README.md) has each case.
- `pandamstyle-next` with Turbopack works in a repository with workspaces, without configuration
  (#580). npm, pnpm and yarn install `next` above the application, and Turbopack reads no file
  above its root, which was the application. The root is now the nearest directory with a
  `node_modules` that holds both, or what `turbopack.root` or `outputFileTracingRoot` names.
- Next with Turbopack: a `:dir(rtl)` condition and a `light-dark()` value work (#78).
  Turbopack made a list of languages of the first and two undeclared variables of the
  second, so a right-to-left page kept its left-to-right styles and the color was lost. The
  adapter keeps both out of that step, for the CSS of the application too, and refuses
  `experimental.lightningCssFeatures.include` with one of them.
- Rsbuild refuses a build cache on the disk at the start, `performance.buildCache` or a
  `cache` of Rspack that is not the memory cache (#552). The second build failed, and a development server
  could serve pages with the classes of an earlier design system.
- Rsbuild with a web and a node environment: a development server publishes again after a
  round that a newer one replaced (#78). It refused each later edit with
  `PMS_STALE_REVISION`.

### Vite

- An edit made while another file is refused also reaches the open page when the name of its file has
  a space, an accent or another sign that an address encodes, or when the page asks for it with a
  query (#612). When the page asked during a second refusal, it kept the old module.
- A development page with a `base` other than `/` has the stylesheet at its first load. The
  adapter wrote the base twice in the link.
- A development server no longer stops after a save of a definition that imports a module of
  the project (#78). It never took a definition whose import came after it, and did not close
  either (#428). A module with styles that the definition no longer imports is compiled
  at once for a page that uses it.
- The first page of a development server no longer loads twice (#78). Vite met
  `@pandamstyle/core` only then, prepared it, and could load the page again. The browser now
  reads it as it is, unless `optimizeDeps.include` names it.
- The development server serves the stylesheet and its files for `GET` and `HEAD` only (#538).

### Cascade

- The class of a theme weighs more than the base with each accepted `classNamePrefix` (#580). With a
  prefix that has `-` or `_`, only the place of its rule decided.
- Fallback values and order (#62): the `value` of a token can be a list, `['100vh', '100dvh']`. The
  browser uses the last value that it knows. `null` in a style, a recipe or a
  declaration set removes what an earlier one declared for that property. The refusal
  of `!important` has one reason, `important`, and that of `all` says why. Two orders
  change. `:disabled` now wins over `:hover`, `:focus`, `:focus-visible`, `:active` and the
  states of a form, such as `:checked`, `:invalid` and `:required`: a style changes where
  one property has both states, and `disabled: { base, active }` still gives the
  combination a value. Two conditions of equal weight on one property,
  such as `prefers-contrast` and `forced-colors`, two `@container`, or
  `:hover:not(:disabled)` and `:active:not(:disabled)`, have a fixed order: a style
  changes where the declared values chose the other one. Every other style keeps its
  CSS. The generated types gain ` | null` once.
- In a relationship, an attribute of the marked element wins over its pseudo-classes, as
  [the reference](docs/reference/compiler-api.md#markers-and-relationships) said (#575). With
  `rowHover` and `rowSelected` on one property, a row that is selected and hovered took the style of
  `rowHover`. Without both on one property, the classes and the page stay the same, and a rule with
  such an attribute can have another place in `styles.css`. A project without one keeps its output.

### Animation

- Animation names (#63): `animationName` takes only a `keyframes` resource. The names
  `spin` and `pulse`, which no stylesheet defined, are refused in a style, a recipe, an
  `animation` tuple and `propertyDomains`. Declare the frames and select them, as the
  [migration guide](docs/reference/version-changes.md#what-the-compiler-now-refuses) shows.
  An `@keyframes` rule is now in the stylesheet only when a published style names it,
  and two equal animations are one rule. Its name comes from its frames, so the names
  and the classes that use them change once, and again when a frame is edited. The name
  of a private resource can no longer be confirmed from the stylesheet (#478). In the
  default style resolution a longhand in a frame wins over its shorthand, as in a
  style. A project without keyframes keeps its CSS.
- Motion and transforms (#64): a definition can approve the direction, the fill, the
  play state and the composition of an animation, `transitionBehavior`, `translate`,
  `rotate`, `scale`, `transformOrigin`, `transformStyle`, `perspective`,
  `perspectiveOrigin` and `backfaceVisibility`; lists of names for
  `transitionProperty`; literal times; `cubic-bezier()` and `steps()`. A `transform`
  resource is a list of typed functions. `'none'` is admitted on `animationName`
  beside a `keyframes` resource and on `transform` beside a `transform` resource, and
  an entry of `propertyDomains` for `animationName` no longer shuts its resources out.
  A frame refuses the `animation-*` and `transition-*` properties that CSS ignores
  there, and an easing token, which Chromium ignores there. The
  [reference](docs/reference/property-values.md#motion-and-transforms) shows the
  recommended form for reduced motion. `animationDelay` no longer gives a target
  warning for an old Firefox. A project that uses none of this keeps its CSS.

### Hosts

- Next.js with webpack (#518): the pages have the stylesheet also when no root covers
  the root layout. The adapter adds the import to each `layout.js`, `.jsx`, `.ts` or
  `.tsx` in `app` or `src/app`, and does not compile or check a layout outside the
  roots. A project whose roots cover `app` keeps its output. For the pages where the
  adapter does not find the stylesheet, a warning with the code
  `PMS_UNSUPPORTED_FEATURE` names them, in build and in development. It can also name a
  page that only imports a module with styles and does not use them, or that loads the
  stylesheet another way, and it never stops a build. Before, no message said so. The
  supported Next.js projects use the App Router; the Pages Router is not supported
  (#523).
- Vite (#506): `vite build --watch` builds again after an edit, after a refused edit
  and after its correction. It failed every build after the first one with
  `PMS_SESSION_CLOSED`. A build of several environments prints each finding once,
  also without `builder.sharedPlugins`.

## 0.1.0-alpha.2

### Tokens and themes

- Tokens (#55): the `value` of a token, in the base or in a theme, can be a condition
  map, `{ default: '#fff', dark: token('colors.ink') }`, with the conditions made of
  `@media` and `@supports`. Any other condition, a map without `default` and a cycle
  through an arm are refused with the token and the place in its map.
  `manifest.tokens` names the conditions of such a token. The output of a definition
  without a condition map does not change. `{ value: token('colors.ink') }`, which
  was dropped without a message, is now the same as `ref`. Two conditions on
  `dynamic-range`, which one display can meet together, can now be combined.

### CSS properties and resources

- Layout (#51): `propertyDomains` can approve `visibility`, `contentVisibility`,
  `contain`, `isolation`, `flexWrap`, `order`, `alignContent`, `justifyItems`,
  `justifySelf` and the `place*` shorthands, percentages and lengths on every
  width and height row, signed offsets on logical margins and insets, and
  `first baseline` and `last baseline`. No default domain changes. Two outputs
  change. In the default style resolution `marginBlockEnd`, `paddingBlockEnd`
  and `insetBlockEnd` emit the logical property instead of the bottom side: use
  `marginBottom`, `paddingBottom` or `bottom` for the physical side. A `spacing`
  token that holds a keyword, such as `auto` on `paddingTop`, is refused on a
  property that does not take it, and one that holds a colour or a list is
  refused on every spacing property. Both emitted invalid CSS before.
- Grid (#52): three kinds of resources, `tracks`, `autoTracks` and `areas`, define
  the grid templates and the automatic tracks, with fixed, flexible and intrinsic
  sizes, `minmax`, `repeat`, `fit-content`, line names and `subgrid`.
  `propertyDomains` can approve `gridAutoFlow`, the four grid lines, `gridRow`,
  `gridColumn` and `gridArea`; a name must be defined by a resource. No default
  domain changes, and the `grid` pattern keeps its output. Also, a shadow or a
  gradient written inline in a `declarations` resource now compiles where a style
  selects that resource. It was refused there, although the definition was accepted.
- Scrolling and data layout (#56): `propertyDomains` can approve overflow axes,
  clipping, overscroll, scroll snap, scrollbar gutter, scroll margins and
  paddings, scroll behavior, table and column properties, container name and
  type, and the table values of `display`. No default domain changes. A style
  that used none of them compiles as before. The diagnostic for an unknown
  property in `propertyDomains` now lists the properties admitted by default
  only, without the opt-in ones.
- Borders and focus (#59): `propertyDomains` can approve `outlineStyle`,
  `outlineOffset`, `borderCollapse`, `borderSpacing` and the `borderImage`
  longhands, and the `outline` and `borderImage` records exist where their row is
  approved. No value turns the focus ring off. No default domain changes, and
  no existing order changes. Between two border records that set the same
  longhand, such as `border` and `borderInline`, `border` still wins (#488): do
  not combine them on one element.
- Effects (#60): the resource kinds `background`, `mask` and `filter` hold layered
  backgrounds, masks and filter lists, and a page selects them by name on
  `background`, `mask`, `filter` and `backdropFilter`. A `gradient` resource can be
  radial, conic or repeating, with angles and stop positions, and a `shadow`
  resource without `spread` and `inset` is also a `textShadow`: the generated types
  and manifest of a definition with such a shadow name the new property.
  `propertyDomains` can approve `backgroundPositionX`, `backgroundPositionY`,
  `backgroundSize`, `backgroundRepeat`, `backgroundAttachment`, `backgroundOrigin`,
  `backgroundBlendMode` and `mixBlendMode`. The CSS of `backdrop-filter` also holds
  the `-webkit-` form. A project's `propertyDomains` no longer limit the colors and
  lengths inside a resource, and `text-shadow` passes the default browser targets.
- Interaction and form controls (#61): `propertyDomains` can approve `cursor`,
  `touchAction`, `resize`, `appearance`, `accentColor`, `colorScheme` and
  `fieldSizing`, and more values of `userSelect`, `pointerEvents` and
  `caretColor`. `WebkitAppRegion` can be approved when the only declared target
  profile is `pandamstyle:electron@1`. No default domain changes.
- Media and SVG (#53): `propertyDomains` can approve `objectFit`,
  `objectPosition`, `clipRule`, the SVG fill and stroke rows, `vectorEffect`,
  `paintOrder`, `shapeOutside`, `shapeMargin`, `shapeImageThreshold` and `none`
  on `fill` and `stroke`. New resource kinds `clipShape`, `floatShape` and
  `dashArray`. No default domain changes.
- Order of breakpoints (#504): two widths in `rem` or `em` that match together on one
  property, in a style, a recipe or a conditional token, now have the order of their
  widths, as those in `px` do. Before, the declared value could decide, so
  `{ medium: '24px', wide: '20px' }` gave `24px` on a wide screen. Range syntax and
  `not` have the same order, and so do queries with both ends in `rem` or `em`. A media
  condition without a width now wins over a width in `rem` or `em`. A width in `px`
  against one in `rem` or `em` is ordered with `1rem` as `16px`, and the new warning
  `PMS_MIXED_WIDTH_UNITS` reports each such pair once. **The output of a project with
  `rem` or `em` breakpoints can change.** With `px` only, it does not.
- Nested breakpoints (#508): widths that share other conditions follow width
  order in styles, recipes and conditional tokens. A `@media` nested in a container
  or in another `@media` keeps its test as written, whatever the other properties
  declare. For this, the engine option `enableMediaQueryOrder` is now `false` by
  default. Nested ranges with the same lower end compare their upper ends, and
  mixed `px` and font-relative widths can warn.

### Definition and metadata

- Compiler (AG-03.1, #12): design-system definitions can declare descriptive
  `meta` on the system, token leaves, themes, conditions (object form), recipes,
  slots, variant axes and values, compiler patterns and `propertyDomains`
  entries. It is validated against a closed schema, stored in
  `registry.semantics` outside every compiled record, and never changes the
  registry digest, CSS, enforced declarations, embedded manifest or module. Invalid metadata fails with
  the new `PMS_INVALID_METADATA` (rules `metadata.*`). Migration:
  - a `meta` key that was silently ignored at one of those positions is now
    validated, and invalid content fails the build;
  - a token group or category key named `meta` is now an error
    (`metadata.unsupported-position`) instead of a token path segment: rename
    the segment;
  - a definition that is not plain data (an accessor, a function, a class
    instance, a `Date`, `Map`, `Set` or `RegExp`, any other non-plain prototype,
    a symbol key other than a `token()` mark) is now rejected by
    `createProjectSession` and `applyChanges` with `PMS_INVALID_DEFINITION`,
    rule `definition.shape`. The compiler no longer runs author getters while
    copying a definition.
- Compiler (AG-03.2, #13) projects public metadata into the manifest file,
  the type-only `PmsSemantics` export and the revision-bound agent `describe`
  operation. Discovery has a separate content digest. CSS and embedded
  vocabulary remain independent of metadata. Metadata-only edits can reuse
  compiled rules while revalidating metadata and examples.
- Compiler (AG-01.1, #8): a definition whose `systemId` is missing, not a
  string, empty or longer than 128 UTF-8 bytes now fails with the new
  `PMS_INVALID_DEFINITION` (rule `definition.system-id`) instead of
  `PMS_SESSION_INTERNAL` or an accepted unbounded identity.
- Compiler: a definition whose `tokens`, `themes`, `conditions` or `recipes` is
  `null`, or with a token category that is `null` or `undefined`, is refused with
  `PMS_INVALID_DEFINITION`, `definition.shape`, reason `null-collection`. It was
  `PMS_SESSION_INTERNAL`. The message of a diagnostic has at most 1,024 characters
  of the text of the author, and the messages for a wrong value and an unknown
  token are in English.
- Compiler (#161) compares the effective definition across both
  `applyChanges` routes and distinguishes non-finite numeric values and
  `token()` marks from their former string encodings.
- Compiler: a failed definition or `targets` build is retried on every later
  revision. Before, the next revision with no change validated and published
  under the last good design system.
- Compiler: a diagnostics result for a revision without a design system built
  from its own definition and configuration reports `designSystem.systemId`
  and `registryDigest` as `null`, never the project id. `DiagnosticsResult`
  types them `string | null`. `candidateTokens()` then fails with
  `PMS_INVALID_REVISION`, reason `design-system-unavailable`, instead of serving
  the previous vocabulary or throwing a plain `Error`.

### Compiler and SDK

- Diagnostics (#497): a refusal of a token, a resource or a value names it, and a
  refusal in a definition gives its place, `variants.size.sm.padding` for
  example, in the message, `context.refused` and `context.path`. The codes do not
  change. What a private declaration holds is never shown, also when it is
  malformed, and a page gets the same answer for a private resource and for a
  missing one.
- Browser targets (#498): the policy for a color keyword that a token holds is
  written with the name of the token, `value:token(colors.mark)/mark`. The old
  key, `value:--<hash>/mark`, is refused, and the message gives the new one. A
  policy on a token that is not declared is refused. A system color stays a token:
  the refusal of the literal now says so.
- **Breaking**, Compiler (AG-13.2, #32): the command `pms-build` is removed, without
  an alias. `@pandamstyle/compiler` ships no executable. `pandamstyle-agent check`
  gives the diagnostics and `pandamstyle-agent publish` writes the same files. Both
  need Linux for a project without a host; on another system, call
  `createProjectSession`. `docs/reference/agent-cli.md` has the table of each case.
- Breaking, Compiler (AG-13.2, #32, #401): `compile()` throws the diagnostics that
  `agentResult()` gives: `source.file` is a path in the project, no longer an
  absolute one. An unresolved or dynamic import has its line, and its message has no
  absolute path.
- Breaking, Compiler (AG-13.2, #32): a syntax that Babel refuses is
  `PMS_COVERAGE_GAP` with the rule `coverage.source-syntax`, a file, a line and a
  column, no longer `PMS_SESSION_INTERNAL` with a code frame.
- Compiler, **breaking** (AG-13.2, #32): the raw SDK rejects a wrong argument, a
  wrong configuration and an unusable output directory with a `PmsError`. The new
  codes are `PMS_INVALID_CONFIG`, `PMS_INVALID_REQUEST` and `PMS_INVALID_OUTPUT`. The
  sites that threw a `TypeError` no longer do. A failed `initialize()` keeps its
  diagnostics on later calls, in place of `PMS_SESSION_CLOSED`. A configuration
  change that `applyChanges()` refuses no longer opens a revision. See
  [the migration notes](docs/reference/compiler-api.md#migration-from-alpha-1).
- Breaking, Compiler (AG-13.2, #32): `engineOptions` is a closed list. `debug`,
  `enableMinifiedKeys`, `enableLTRRTLComments`, `legacyDisableLayers`,
  `useLegacyClassnamesSort` and the value `'warn'` of `propertyValidationMode` are
  removed. A refused option gives `PMS_UNSUPPORTED_FEATURE` with its name, also
  through `session.open` when it is a removed one. The direct dependency on
  `@babel/helper-module-imports`, which nothing used, is gone.
- Breaking, Compiler (AG-13.2, #32): `formatDiagnostic` is no longer exported. Read
  the fields of the diagnostics.
- Compiler (#401): the refusal of a `classNamePrefix` or a `maxRelayDepth` gives the
  accepted form in `context.acceptedForm`.
- Compiler (AG-06.1, #22): every code of `Codes` has a machine contract:
  `cause`, `fixes`, `next` and `identity`. In v1 records a refused value that
  needs a token now lists the tokens in `expected.domain` and has no
  `candidates`, as an unknown token already had. `repair.kind` changes to
  `make-static` or `use-static-arguments` for `PMS_NON_STATIC_VALUE`, to
  `rename-property` or `unknown` for an unsupported property, to
  `remove-authority-key` or `remove-the-import` for `PMS_ROLE_VIOLATION`, to
  `pass-compiled-reference` and `keep-inside-helpers` for unverified provenance.
  `PMS_NON_STATIC_VALUE` gains a closed `context.problem`. No verdict changes.
- Compiler (AG-06.1, #22): diagnostics of the definition and of the target
  configuration have an identity, and `diagnostics.compare` accepts the scopes
  `definition` and `configuration` and the anchor `entity`.
- Compiler: every `PMS_INVALID_REVISION`, `PMS_STALE_REVISION` and
  `PMS_SESSION_CLOSED` raised by the Project Service carries a closed
  `context.reason`. Codes and rules are unchanged.
- Compiler (#425): browser targets are resolved with the pinned data, whatever the
  application installs. The compiler ships `browserslist` 4.28.0, `caniuse-lite`
  1.0.30001799, `electron-to-chromium` 1.5.459, `baseline-browser-mapping` 2.11.23
  and `node-releases` 2.0.27 in its own files, and the first four are no longer
  runtime dependencies. Before, another `caniuse-lite` in the application, as with
  `next@16.3.8`, changed `manifest.json`, `artifacts.json`, `build-report.json` and
  the generation state. A project that had this other data gets the digests of the
  pinned data at its next build. `node-releases` was not pinned before, so a target
  that names Node is now resolved with the release lists of 2.0.27: a newer version
  such as `node 26` is refused, and `node >= 20` gives other digests. The output of
  any other project does not change.
- Compiler (#480): a full compile needs less memory, about 6 MB at its peak on
  the `ce-corpus` workload, and the import of the compiler is about a quarter
  shorter (both to be measured on the final archives). Babel is loaded with
  `require`, and its first pass is no longer printed. The outputs do not change.
  When a dependency of the compiler is not installed, the import still fails and
  names it, with the code `MODULE_NOT_FOUND` instead of `ERR_MODULE_NOT_FOUND`.
- Compiler: a source in a folder whose name starts with `..` keeps its folder in
  the generated path.
- Compiler (AG-01.2, #9): `requestFullAudit()` after publication writes its
  standalone coverage document through directory descriptors and never follows
  a symbolic link: a temporary file, then a rename and a read-back of the
  installed bytes. A symlinked or replaced audit directory, a directory at the
  file name, a substitution during the write, or a failed write now fails with
  the new `PMS_UNSAFE_AUDIT_PATH` (closed `context.reason`) and leaves no file
  it created. Where `/proc/self/fd` anchoring is unavailable (non-Linux), the
  standalone document fails closed with reason `anchoring-unavailable`; the
  pre-publication staging branch, used by the CLI, is unchanged.

### Hosts

- Vite (#496): after a refused edit, the log of the development server and the page
  give the diagnostics of that edit, as a build does, and no longer
  `PMS_INVALID_REVISION: readArtifact() requires a valid current revision.` A page
  that loads in that state keeps the last accepted stylesheet.
- Vite and build report (#499): a build prints each warning once with its code, file
  and line, and the number of its notes. In `build-report.json`, the paths of
  `relayEdges`, `externalRequests` and `coverageConsistency.missing` start at the
  project root, whatever the directory in which Node starts.
- Breaking, Vite (AG-13.2, #32): the development client no longer renders a
  diagnostic overlay in the page, and the server no longer sends
  `pandamstyle:diagnostics`, `pandamstyle:revision`, `pandamstyle:transform` and
  `pandamstyle:performance` to it. An agent reads `session.status` and `check`
  on the attached owner, and an SDK caller that catches a `PmsError` its
  `diagnostics` field. `pandamstyle:css-update` stays, for the CSS updates of a
  revision.
- Vite (AG-13.2, #32): a watcher refresh that failed is `hostFailure` in
  `session.status`. The resync after a watcher error works again: it called a function
  that did not exist, after it had published.
- Breaking, Next (AG-13.2, #32): `withPandamStyle` refuses `onDiagnostics` with
  `PMS_UNSUPPORTED_FEATURE`. `check` on the attached owner gives the same result.
  `onEvent` stays.
- Next, **breaking** (AG-13.2, #32): a failure of `pandamstyle-next` is a JSON record,
  in the file of the new option `--record-file` or on stderr, with the statuses 40 to
  43 in place of 1. The refusals of `withPandamStyle` and the settlement failures of
  the webpack host are `PmsError`s with a rule and a context.
- Rsbuild and Next (AG-13.2, #32): `hostFailure` of `session.status` also reports
  what these development hosts did not take or serve. The new reasons are
  `host-compilation`, `mixed-host-revisions`, `superseded-host-compilation`,
  `publication` and `reload-transport`. After its watcher refused a change, a Next
  host discovers all sources again at its next refresh. See
  [host failures](docs/reference/compiler-api.md#host-failures).
- Next webpack (#414): the development host settles after a late event of its
  watcher. When the event opens a revision, or is refused, after the compilers have
  started, the host starts the ones that did not take it again, once for each
  revision. Before, `hostFailure` stayed at `mixed-host-revisions` or
  `host-compilation`, or a repaired page was not served, until another change. A
  change that the watcher refuses, such as a symbolic link, no longer fails the
  compilation that meets it first: `refresh-failed` ends when the other files are
  published, whichever of the two paths takes the change.
- Next (AG-13.3, #33): when the owner bridge of a Turbopack host does not start or
  close, stderr has the JSON record of the other hosts, with
  `pandamstyle: 'agent-bridge'`, in place of the text `PMS_AGENT_BRIDGE: <reason>`.
- Next (webpack, default PostCSS pipeline): the delivered stylesheet no longer
  depends on the application's browserslist. Next's PostCSS stage ran
  Autoprefixer on `styles.css` and removed `-webkit-user-select` when the
  application's targets did not need it (for example
  `browserslist: ['chrome 100']`). The adapter now keeps the stylesheet out of
  that stage, so the application's PostCSS plugins no longer run on it. Next
  still minifies it.
- Next (webpack): `experimental.useLightningcss` is not qualified. Next then
  runs its Lightning CSS loader on the stylesheet with the application's
  browserslist, and the adapter does not change that loader.

### Agent: access and sessions

- Agent (AG-11.2, #31): `@pandamstyle/agent` ships the PandamStyle skill, the eight
  task guides and the reference pages, at the version of the compiler that it
  pins. The README names `skills/pandamstyle/SKILL.md` as the entry point, and the
  READMEs of the other packages name that package. No packed page links to a
  branch of this repository. The guides for the extension of a design system and
  for the recovery after an interruption are new pages, `docs/agent-extend.md` and
  `docs/agent-recover.md`, and `docs/reference/agent-cli.md` states the options, the
  owner modes and the exit statuses.
- Agent (#444): `pandamstyle-agent <operation> --owner standalone` answers without a
  session module and without `--rev session`. The definition, the roots and the
  output directory come from the Vite, Rsbuild or Next configuration, which the
  adapter reads through its new export `./project`. No project, several projects and
  an unusable configuration are refused with what to pass, and a definition file
  given as the session module is refused as `config-is-definition`. The message of
  `owner-absent` says what was looked at and names the command to run. When a server
  runs for a root directory below the one of the configuration, `owner-present`
  names that directory for `--project`. `config` is optional in the input of
  `session.open`, and `@pandamstyle/compiler/agent/client` exports
  `REVISION_OPERATIONS`. A failed attachment still starts nothing.
- Agent and compiler (AG-13.2, #32): `publish` builds a project without a host. One
  call of `pandamstyle-agent`, of the SDK or of the MCP server with a standalone
  owner and the grant `publish` writes the generation that `pms-build` wrote, byte
  for byte, and returns its receipt. The caller asks for the grant with
  `--grant publish`. An invalid project, a stale revision, an output that another
  process holds and a failed write (`publication-failed`) are coded refusals and
  keep the last generation. The session of a development server or of a build
  answers `unsupported-capability: host-session`. `startOwnerBridge` no longer
  accepts `publish` in `grants`: no operation used it. The planned input
  `candidateDigest` is gone. `docs/reference/agent-cli.md` has the table that
  replaces `pms-build`.
- Agent (AG-02.6, #18): the new bin `pandamstyle-agent-mcp` serves the registry
  operations as MCP tools over stdio. Its launch options fix the project, the
  owner mode and the grants; the default is `consult` on an attached owner. The
  package bundles the MCP SDK and installs no third-party dependency.
- Agent (AG-08.1, #26): the MCP server lists an operation only when its launch
  has every grant that the operation always needs.
- The agent operation registry and machine protocol are part of the compiler.
  `@pandamstyle/compiler/agent` and `pandamstyle-agent` expose them (AG-02.5).
- The agent layer (AG-02.1, #11) implements `discover` and the standalone
  `session.open` on the workspace binding. `discover` reports labelled
  observations and executes nothing. `session.open` loads a configuration only
  under the `load-config` grant, is refused while an owner is attachable
  (`denied-access: owner-present`) and lets the unchanged output lease decide
  ownership (`output-owned`). A configuration that cannot be loaded fails with
  the new `PMS_CONFIG_LOAD` (reasons `config-threw`, `config-not-object`,
  `config-invalid`); it must be a plain object. Replacing a live standalone
  owner, by `session.open` or `session.attach`, closes it and releases its
  lease: both operations declare those effects under the `manage-session` grant
  and answer `denied-access: missing-grant` without it, and `internal-error:
  owner-close-failed` when the close fails. `protocol.operations` reports both
  `denied` in that state, with the check that refuses the request.
- Compiler (AG-10.1, #29): `session.status` also returns the owner, the validity
  of the current revision, the revision that published the last generation and the
  last checked candidate. The new `session.close` ends a standalone session that
  the same workspace opened, under `manage-session`. It refuses a session of a
  host. `audit.materialize` is declared safe to repeat.
- Compiler (AG-10.1, #29): a client can cancel one request and keep its
  connection, with a `cancel` frame of bridge version 2. Peers of version 1 are
  served as before. A `candidate.create` whose requester cancelled or left keeps
  no candidate.
- Compiler (AG-10.1, #29): validating an unchanged valid revision again keeps
  its prepared publication ticket. An invalid or failed validation still
  revokes it.
- Compiler (AG-10.1, #29): the record of a simulation or of an extension check is
  released when it expires. A workspace remembers its last 64 replaced sessions;
  a revision of an older one is `foreign-identity`.
- Agent and compiler (#419): the `errors` of each operation, in
  `protocol.operations` and in `reference/operations.json`, are the refusals that
  the operation can raise, and no other. The operations of candidates, repairs,
  extensions and migrations shared one list, and `candidate.cancel` could raise only
  one of its reasons. No answer changes. `checks.list` and `extend.result` lose the
  precondition `session-initialized`, and `migration.apply` its three: they never
  answer with them. A plan of another revision is `plan-stale`, as before.

### Agent: consultation, audit and measurement

- Compiler (AG-05.1, #20): `context` version 5 accepts `diagnostics` in a task
  and returns a `violation` section and `summary.violations`. A violation that
  does not fit a page is stated by the split outcome, never dropped.
- Compiler (AG-05.2, #21): `context` accepts `since`, the `summary.cursor` of a
  context the caller holds, and returns what changed since then. When the owner
  no longer has that context, the answer is the whole one and says so.
- The agent layer implements `audit.read`, `audit.compute` and
  `audit.materialize`.
- Agent audit consultation (AG-06.1 N4, #22) adds `audit.read.evidence`.
  A location whose freshness needs private bytes reports
  `indeterminate / private-evidence`. Legacy `audit.read` refuses the whole
  result with `unsupported-capability / private-evidence` in that case.
  Discover the new operation on the current owner and stop if it is
  unavailable. See the [migration contract](docs/architecture/ag-06.1-actionable-diagnostics.md#n4-audit-consultation-and-migration).
- Compiler (AG-11.1, #30): `audit.plan` lists the coverage audit steps with
  their grant, effects and preconditions. The smallest accepted
  `maxResponseBytes` follows the largest answer of the registry and rises with
  it; a refusal returns the current floor.
- Compiler (AG-11.1, #30): `measurement.collect` reports what the owner recorded
  about a revision, each value with its unit, source and revision or a reason why
  it is unmeasured. The verdicts of `checks.run` are in a separate field.
- Agent (AG-11.1, AG-11.2, #30, #31): the packaged operation reference,
  `reference/operations.json`, has `workflows`, which describes installation,
  audit, migration, measurement, `composition`, `repair`, `extension` and
  `recovery` as data.

### Agent: candidates and changes

- Compiler (AG-07.1, #23): the candidate operations, `repair.simulate`,
  `extend.check` and `migration.plan` run on Node 22.15 and later 22.x, 24.x and
  26.x. Before, they ran on Node 22.22.0 only. Each worker proves the behavior of
  Node's loader hooks before it loads the compiler. A version that fails the
  proof answers `loader-hooks-unavailable`.
- Compiler (AG-07.1, #318, #331): a candidate that changes a file of the
  design-system definition is refused with `definition-source`.
  `evidenceDigest` is `null` in every candidate receipt, because it could cover
  that file. The definition no longer counts towards `snapshot-limit`.
- Compiler (AG-07.2, #24, #331): `candidate.read` returns `null` for the
  `codeSha256` and `mapSha256` of every module. They could follow the value of a
  private token, and `payloadDigest` with them.
- Compiler (AG-07.2, #24): `repair.propose` offers local edits for named
  diagnostics, or a closed reason and next steps. `repair.simulate` checks one
  proposal as an isolated candidate under the `simulate` grant and keeps a
  record of it when its target is resolved.
- Compiler (AG-07.2, #24): `repair.propose` and `repair.simulate` cover variant
  values of a recipe, condition names, listed values of a property or of a
  pattern parameter, token paths and recipe slots, where the call that holds
  them is the whole value of a top-level `const` or `let`. `check` now reports a
  `valid-choice` with its `candidates` for a refused listed value, an unknown
  token, a token of another category and an undeclared slot, when the page
  writes it directly: the validators of that place accept each candidate.
  Before, these fixes were placeholders with the list in `expected.domain`. In a
  top-level call, those diagnostics and invalid pattern values have a structural
  `identity`, so `diagnostics.compare` follows them across edits.
  `repair.simulate` answers `stale-revision: base-diverged` when the target file
  changed on disk. No verdict changes.
- Compiler, Vite and Rsbuild (AG-07.3, #25, #334): `repair.apply` writes the
  checked edit of a retained simulation, once, and reports the files, the new
  revision, its verdict and the publication. Only the development servers serve
  it, and only when the project adds `simulate` and `mutate-sources` to
  `agent.grants`. The default stays `consult`. An edit made by another program
  during the write stays. A journal next to the output directory answers a
  repeated request and tells what a crash left.
- Compiler (AG-08.1, #26): `extend.request` checks a structured request for a
  missing design-system word under `consult`. `extend.propose` checks it again
  under the host-issued `extend-design-system` grant and returns a decision.
  Neither applies or publishes anything.
- Compiler, Vite and Rsbuild (AG-08.1, #26): `extend.check` checks an edit of
  the definition file as an isolated candidate, which reads the definition as
  data and never runs it. It states what the public vocabulary gains, changes
  and loses, and the verdict of the pages. `extend.apply` writes a valid check,
  once, and `extend.result` tells the requester what became of its digest, under
  `consult`. Only the development servers serve the first two, when the project
  adds `extend-design-system` to `simulate` and `mutate-sources` in
  `agent.grants`. The definition has to be one module of plain data.
- Compiler, Vite and Rsbuild (AG-11.1, #30): `migration.plan` checks a batch of
  edits and gaps that an agent wrote as an isolated candidate, under `simulate`.
  `migration.apply` writes a valid plan, once, under `mutate-sources`, with the
  journal and the answers of `repair.apply`. Only the development servers serve
  it. A batch holds up to 32 files. The one declared version pair is from `none`,
  a file without PandamStyle, to the installed version.
- Compiler (AG-11.1, #30): `install.apply` reads its staging file again before
  the final name and answers `staging-changed`. `project-unreadable`,
  `project-read-only`, `storage-full` and `hard-links-unavailable` replace
  `install-io-failed` for these causes. `discover` and `audit.plan` have
  `config-files.reason`, and list no file for a project directory that cannot be
  read.
- Compiler, Vite and Rsbuild (AG-09.2, #28, #258): `checks.run` runs one
  application check that the project declares in `agent.checks`, and
  `checks.list` gives their IDs and kinds. Only the development servers serve
  them, and only with the new grant `run-checks`. The default stays `consult`.
  An agent sends an ID and a revision, and reads closed fields: no command and no
  output of the tool. The answer is a success only for the verdict `pass`. The
  project gets the whole evidence in `agent.onCheckEvidence`.

### Documentation

- Documentation (#500): the guides say that a style belongs to its file, which of
  two matching conditions wins and how to nest them, when a property takes no
  resource, how to approve `none`, and in which stages a definition is checked.
- Documentation (CE-15.0, #459): the release notes of Alpha 2, with the known
  limits and the migration from Alpha 1, is `docs/release/alpha2.md`. It also covers
  the changes of #44 to #50, #54, #57 and #58, which have no entry here.
- Documentation (AG-13.2, AG-13.3, #32, #33): `docs/reference/compiler-api.md`
  gives the replacement of each removed surface, and its migration notes also
  cover refused syntax, the file of a refused import and the log of the Vite
  watcher. The issue forms ask for package versions, the host tuple, the
  operation, the envelope and the revision.
- Documentation (AG-11.2, #31): the installation guide pins exact versions, as
  `install.plan` requires. The repair and audit guides say that a development
  server does not start on a project with an error, and how to read its
  diagnostics then.
- Documentation (AG-13.2, #32): the root README keeps its banner and its block
  "Install with your agent", by decision of the product owner. No entry of the
  surface inventory waits for a removal.

## 0.1.0-alpha.1

First public Alpha release of PandamStyle. The release provides five packages
for the core runtime, compiler, and Vite, Next.js, and Rsbuild integrations.
See the [Alpha 1 release notes](docs/release/alpha1.md) for the supported host
versions, installation contract, and release scope.
