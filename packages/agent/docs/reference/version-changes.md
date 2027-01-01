# Changes between versions

For an agent that moves a project from an earlier version of PandamStyle to the installed
one. Adopting PandamStyle is another task: [agent-migration](../agent-migration.md).

1. Install the six packages, or those that the project uses, in one exact version. Follow
   [agent-install](../agent-install.md).
2. Run `check` with the new version. Correct each refusal with the tables below. The rule
   and the reason of the diagnostic are the ones in the table.
3. Read [what changes on the screen](#what-changes-on-the-screen). No diagnostic names it.
4. Let the host write its files again: the module, the types, the manifest and the
   stylesheet are one set. Never edit them, and commit no old one beside a new one.

A project from `0.1.0-alpha.1` needs the two parts of this page: first
[its own table](#what-is-more-from-010-alpha1), then the others.

## From 0.1.0-alpha.2

### What the compiler now refuses

| Who | What is seen | Before | After |
| --- | --- | --- | --- |
| A style that writes an animation name | `PMS_UNSUPPORTED_PROPERTY`, `supported-properties.not-admitted`. In a recipe, `definition.recipes.css.supported-properties.not-admitted` | `animationName: 'spin'` or `'pulse'` | A `keyframes` resource, then `animationName: ['$resource', 'spin']`. No stylesheet ever defined these names, so nothing moved |
| A definition that approves such a name | `PMS_INVALID_PROPERTY_DOMAIN`, `property-domains.grammar-unsupported` | `propertyDomains: { animationName: { values: ['spin'] } }` | Remove the entry |
| A frame with a duration, a delay, a count or a transition | `PMS_INVALID_RESOURCE`, `definition.resources`, reason `keyframe-motion` | `to: { opacity: 0, animationDuration: token('durations.fast') }` | Move it to the style. CSS ignored it in the frame |
| A frame with an easing token | The same, reason `keyframe-easing-token` | `animationTimingFunction: token('easings.out')` | The easing itself, `'cubic-bezier(0, 0, 0.2, 1)'`, approved in `propertyDomains.animationTimingFunction` |
| A definition with a field of its own that this version reads | See [the names](#names-that-the-definition-now-reads) | `packages: ['base']` | Another place for it, outside the definition |
| A recipe called with a computed key | `PMS_INVALID_VARIANT_KEY`, or `PMS_NON_STATIC_VALUE` when no constant gives the key | `const k = 'size'`, then `{ [k]: 'sm' }`, for an axis named `k` | `{ k: 'sm' }`. The key is now the value of the constant, here the axis `size` |
| A token where a block of declarations belongs. It wrote nothing | `PMS_UNKNOWN_CONDITION`, `conditions.intersection` | `_hover: token('colors.ink')` | `_hover: { color: token('colors.ink') }` |
| A token, a number or `false` where a style belongs. It wrote nothing | `PMS_NON_STATIC_VALUE`, `static-resolution` | `box: token('colors.ink')` | `box: { color: token('colors.ink') }` |
| `textShadow` with a `shadows` token that has `inset` or a spread, in one of its values. The browser dropped the declaration | `PMS_FORBIDDEN_VALUE`, `category-strict`, reason `token-value-out-of-domain` | `ink: { value: '0 1px 2px 1px #000' }`, then `textShadow: token('shadows.ink')` | A token of its own without them, `'0 1px 2px #000'` |
| An import of `create` or another helper, also as `ds.create`, through more modules than `engineOptions.maxRelayDepth`, 16 by default. A lower number had no effect before. Above 16 the page threw an error at run time | `PMS_COVERAGE_GAP`, `coverage.relay-depth`. The message names the chain | `engineOptions: { maxRelayDepth: 2 }`, and five modules that export the design module again | Remove the option, raise it, or import from a nearer module |
| Rsbuild with a build cache on the disk | `PMS_UNSUPPORTED_FEATURE`, `rsbuild.host-contract`, option `performance.buildCache` | `performance: { buildCache: true }`, or a `cache` in `tools.rspack` of the type `persistent` or `filesystem`. The second build failed, and a development server could serve old pages | Remove the option |
| Rsbuild with a directory in `designSystemFile` | The bundler does not find the module | `designSystemFile: 'sub/design.js'`, imported as `.pandamstyle/design.js`: the directory was dropped without a word | Import `.pandamstyle/sub/design.js`, or write `designSystemFile: 'design.js'` |
| A `designSystemFile` that leaves `outDir` | `PMS_INVALID_CONFIG`, reason `path-out-of-bounds` | `designSystemFile: '../design.js'`, an absolute path, or a link to another directory | A path in `outDir`, relative to it |
| Next with Turbopack that asks for the rewrite of `:dir()` or `light-dark()` | `PMS_UNSUPPORTED_FEATURE`, `next.host-contract`, option `experimental.lightningCssFeatures.include` | `include: ['selectors']` | Remove `selectors`, `dir-selector`, `colors` and `light-dark` from the list |
| A stylesheet in `export … from`, or a stylesheet of a package or an alias with a query or a fragment. [Search 5](#searches) | `PMS_FORBIDDEN_STYLE_CHANNEL`, `profile.closed.style-channel`. A relative import with a query had `PMS_COVERAGE_GAP` | `export * from './theme.css'`, or `import css from '@acme/ui/theme.css?inline'` | Import it in a file outside `roots` that no covered file imports, or write the styles with `create` |
| A style library in `export … from`. [Search 5](#searches) | `PMS_FORBIDDEN_IMPORT`, `profile.closed.imports`, as in an `import` | `export * from '@stylexjs/stylex'` | Remove it. Write the styles with `create` |
| A stylesheet of a package or an alias that ends in `.pcss`, `.postcss`, `.sss` or `.stylus`, or in capitals, and `import.meta.glob` of stylesheets. [Search 5](#searches) | `PMS_FORBIDDEN_STYLE_CHANNEL`, `profile.closed.style-channel`. A relative import of such a file had `PMS_COVERAGE_GAP` | `import '@acme/ui/theme.pcss'`, or `import.meta.glob('./*.css')` | As in the row of `export * from './theme.css'` |

The animation, in a definition:

```js
import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'motion@1',
  tokens: { transforms: { turn: { value: 'rotate(360deg)' } } },
  resources: {
    spin: {
      kind: 'keyframes',
      visibility: 'public',
      value: { to: { transform: token('transforms.turn') } },
    },
  },
};
```

#### Names that the definition now reads

An earlier version ignored these fields without a message. A field with another name is still
ignored.

| Field | Refusal of a value that is not the documented form | Its form |
| --- | --- | --- |
| `patterns` | `PMS_INVALID_DEFINITION`, `definition.shape`, reason `pattern-list` or `pattern-name` | [Layout patterns](layout-patterns.md) |
| `reset` | The same, reason `reset-name` | [Global rules](property-values.md#global-rules-reset-fonts-and-counters) |
| `resourceOrigins` | The same, reason `resource-origins` | [Files and addresses](property-values.md#files-addresses-and-host-variables) |
| `approvedStylesheets` | The same, reason `stylesheet-list`, `stylesheet-name` or `stylesheet-duplicate` | [Packages](packages.md#the-stylesheet-of-a-package) |
| `packages` | `PMS_INVALID_DEFINITION`, `definition.packages`, reason `package-list` or `package-form` | [Packages](packages.md) |
| `overrides`, `approvedResources` | The same, reason `package-missing` | [Packages](packages.md) |
| `responsive` in a recipe | `PMS_INVALID_RECIPE`, `definition.recipes.responsive` | [Responsive recipes](responsive-recipes.md) |

### What changes on the screen

These compile before and after, with another result.

| Who | What is seen | To keep the old result |
| --- | --- | --- |
| One property has `:disabled` and a state such as `:hover`, `:focus`, `:active`, `:checked`, `:invalid` or `:required` | `:disabled` wins. It lost to each of them | `disabled: { base: 0.4, hover: 0.8 }` |
| One property has two conditions of one weight, such as `prefers-reduced-motion` and `prefers-color-scheme`, two `@container`, two attributes, `:has([aria-invalid="true"])` and `:has(:focus-visible)`, or a parent, `[data-theme] &`, and a condition that says only what does not hold, `:not([data-z])` | [One order](property-values.md#order-of-conditions). Here the first one of the last two pairs wins. The declared values decided before, so another token value could turn it | Write the value for both: `motion: { base: 0.4, dark: 0.8 }` |
| One property has two states of one marked element: an attribute, such as `[aria-selected="true"]`, and a pseudo-class, such as `:hover` | The attribute wins, as [the order](compiler-api.md#markers-and-relationships) says. It lost, so a selected row lost its color under the pointer | `selected: { base: a, rowHover: b }`. A `:not([aria-selected="true"])` that you wrote in the condition for `:hover` can stay |
| An attribute after a pseudo-class, such as `:hover[aria-selected="true"]`, inside `:is()` or `:where()`, or before two states. [Search 1](#searches) | It weighs as [an attribute](property-values.md#order-of-conditions), as `[aria-selected="true"]:hover` did. It lost to a plain `[aria-selected="true"]`, to `@media` and to `@container` | Write the value for both conditions inside one of them |
| An attribute with two colons in its value, each before a letter, such as `[data-key="a:b:c"]`. [Search 2](#searches) | It weighs as [an attribute](property-values.md#order-of-conditions). It lost to `:hover`, to the other states, to `@media` and to `@container` | Write the value for both: `keyed: { base: 0.4, hover: 0.8 }` |
| A pseudo-element after a function or an attribute, such as `:hover:not(:disabled)::before` or `[data-open]::before` | It wins over a plain `::before`. It lost | Remove the condition, or give both one value |
| A style with a computed name, such as `const n = 'a'` and `create({ [n]: { opacity: 0.5 } })` | The style is `a`, the value of the constant. It was `n`, so `props(styles.n)` now gives nothing, and `check` says nothing. A name known at run time only is refused, `PMS_NON_STATIC_VALUE` | `create({ n: { opacity: 0.5 } })`, or read `styles.a` |
| A stylesheet of your own names a hashed variable, such as `var(--x1abc)` | The variable is gone when no rule and no `token()` in a page reads its token. An override in a theme alone does not keep it | `token()`, in a file that is compiled |
| Two sessions, with separate `roots` and outputs, compile the server and the client code | Server code that keeps `token()` in a constant can name a variable that the other stylesheet does not declare | One project whose roots cover both |
| A stylesheet or a script of your own names a generated animation, or the class that uses it | Other names. They come from the frames, and change when a frame does | Select the resource. Never name a generated one |
| One element has a border record of an axis or of a side, such as `borderInline` or `borderTop`, and `border`, `borderColor`, `borderStyle`, `borderWidth`, their inline forms, or another such record. [Search 3](#searches) | [The more specific one](property-values.md#which-declaration-wins) wins, in either order. The names decided before: `border` won over `borderInline`, and `borderWidth` over `borderTop` | Write the value in the stronger one: `borderTop: [{ borderWidth: w, borderStyle: 'solid', borderColor: c }]`, or `borderTopColor` |
| `application-order`, and a logical longhand before its shorthand, such as `paddingInlineStart` before `padding` | The shorthand wins, as the later one. The longhand stayed before | Write the longhand after the shorthand |
| A frame writes a longhand before its shorthand, in the default style resolution | The longhand wins, as in a style | Remove the longhand |
| `application-order` or `legacy-expand-shorthands`, and a frame with two properties of one side, such as `paddingLeft` and `paddingInlineEnd` | [The order of a style](property-values.md#which-declaration-wins). The later one won | Write one kind of side in a frame |
| `application-order` or `legacy-expand-shorthands`, and a style with `$use` that writes a property of the set too. [Search 4](#searches) | Each declaration is where it is written, so a shorthand of the set no longer removes the longhand of the same set, nor yours after it | Move the property before `$use`, or remove it |
| A `classNamePrefix` with `-` or `_`, such as `acme-`, and a theme | The class of the theme weighs more than the base, as with each other prefix. Only the place of its rule decided, so a stylesheet of your own with `:root` and a variable of the system could win over the theme | Nothing. Remove such a rule |
| Next with Turbopack, and a `:dir()` condition or a `light-dark()` value | It works. Turbopack made a list of languages of `:dir(rtl)`, so `dir="rtl"` alone had no effect, and a `light-dark()` color was lost | Nothing. Look at a right-to-left page |
| Next with Turbopack, and a stylesheet of your own with `light-dark()` or `:dir()` | Turbopack no longer rewrites them for older browsers, in any stylesheet of the application. A browser without them ignores the declaration or the rule | Write the fallback: `@media (prefers-color-scheme: dark)`, or `[dir='rtl']` |
| A library that Vite builds, with `build.lib` | Its class names and its hashed variables start with `k` and six characters, made from `systemId`. They started with `x`, as those of each project, and two stylesheets on one page broke each other. [Component packages](component-packages.md) has the rules | `engineOptions: { classNamePrefix: 'x' }`. Nothing else names a generated class |

#### Searches

Each one can also find a line that does not change. Write your roots in the place of `src`.

```text
# 1. An attribute after a pseudo-class, in a list, or before two states
grep -rnE ':[a-z-]+(\(.*\))?\[|:(is|where)\(.*\[|\]:[a-z-]+(\(.*\))?:[a-z]' src
# 2. An attribute with two colons in its value
grep -rnE '\[[^]]*:[A-Za-z-][^]]*:[A-Za-z-][^]]*\]' src
# 3. A border record
grep -rnE "border(Block|Inline)?(Start|End|Top|Right|Bottom|Left)?['\"]?: *(\[|\{)" src
# 4. A style with a set of declarations
grep -rn '\$use' src
# 5. A stylesheet or a style library in an import, an export, a require or a glob
grep -rniE "import\.meta.*glob|['\"\`][^'\"\`]*(\.|\?[^'\"\`]*\b)(css|s[ac]ss|less|styl|stylus|pcss|postcss|sss)\b|['\"]@(stylexjs|pandacss)/" src
```

### Types

The compiler accepted the first two and wrote nothing, or not what was meant.

| Before | Now | Write |
| --- | --- | --- |
| `opacity: {}` | An error of the types | Remove it |
| `opacity: { base: 1, default: 0.5 }` | An error of the types | One of the two |
| A record with a field that it does not have | The same error, at that field | Remove the field |
| A property accepts its values | It also accepts `null`, which removes an earlier value | Nothing. Code that reads the type of a value can meet `null` |

### Nothing to do

- The default domains admit the same literals and tokens, with the same CSS, except the
  two animation names.
- A theme or a token that nothing reads leaves the stylesheet. `@keyframes` are written
  only when a style uses them, and two equal ones are one rule.
- Unknown fields of the definition are still ignored, except those above.
- `!important`, `all`, unitless times and a wrong `$use` have another reason or a better place
  in their refusal. They were refused before.
- An attribute value with `::` in a condition no longer breaks its rule without
  `useCSSLayers`.
- `animationDelay` no longer gives a target warning. The default targets and the engine
  options are the same.
- Next.js with webpack adds the stylesheet to each layout of `app`, also outside the
  roots. Vite writes the link of the stylesheet once with a `base`, and
  `vite build --watch` builds again after an edit.
- `build-report.json` has `loads`, and `coverage.json` names the import that brings a file.
- The manifest keeps its version, 3. Its catalog of properties is version 10, and was 6. The
  ABI of the generated module and the protocol of the agent are still version 1, with the
  same operations.

## What is more from 0.1.0-alpha.1

The sections of [agent-migration](../agent-migration.md) have the details of
[numbers and selectors](../agent-migration.md#finite-numeric-domains-ce-022-behavior-change),
[records and logical sides](../agent-migration.md#composite-declarations-and-logical-sides-ce-023),
[relationships](../agent-migration.md#selectors-and-relationships-ce-072) and
[targets](../agent-migration.md#browser-targets-ce-011-behavior-change).

| Subject | What is seen | Before | After |
| --- | --- | --- | --- |
| Conditions in a page | `PMS_UNKNOWN_CONDITION`, `conditions.raw-key` | `':hover': { opacity: 1 }` | `hover: ':hover'` in `conditions`, then `_hover: { opacity: 1 }` |
| Conditions in the definition | `PMS_UNKNOWN_CONDITION`, `definition.conditions.shape` | `[data-open] [data-part]`, `[data-step=2]`, a condition named `base` | `[data-open] &` on the part itself, `[data-step="2"]`, another name |
| Relationships | `PMS_UNKNOWN_CONDITION`. The fields were ignored | `marker` and `relation` without `markers` | `markers: ['card']`, and `props(markers.card)` on the other element |
| Numeric literals | `PMS_FORBIDDEN_VALUE`, `structural-domain` | `opacity: 0.33`, `flexGrow: 1.5` | A step of 0.05, an integer from 0 to 12, or an entry in `propertyDomains` |
| Token units | `PMS_FORBIDDEN_VALUE`, `category-strict` | A `spacing` token `'8'`, a duration `'120'` | `'8px'`, `'120ms'` |
| Token signs and decimals | The same | A negative length on a padding or a gap, `0.00938em` | Zero or more, and at most four decimals |
| Token text | `PMS_FORBIDDEN_VALUE`, a rule such as `value-safety.important` | `var()`, `env()`, `url()`, a gradient or `!important` in a value | The plain value, `ref` for an alias, a resource for a gradient or a file |
| Private tokens | `PMS_UNKNOWN_TOKEN`. The code `PMS_TOKEN_NOT_PUBLIC` is gone | A test of the old code | A test of the new one |
| Logical sides | Another output: the logical property, not the top or bottom side | `marginBlockStart`, `paddingBlockEnd`, `insetBlockStart` | `marginTop`, `paddingBottom`, `top` for the physical side |
| Order of breakpoints | Another output, for `rem` and `em`: the larger `min-width` wins | `{ medium: '24px', wide: '20px' }` gave `24px` on a wide screen | Nothing. Look at a wide and at a narrow screen |
| Focus | Another output: `:focus-visible` and `:focus-within` win over `:hover` | | Nothing |
| Generated imports | The same module and the same names. Its types list the admitted numbers, not `number` | | Let the host write the set again |
| Targets | Warnings without `targets`, errors with it | | Nothing without `targets` |
| Engine options | `PMS_UNSUPPORTED_FEATURE`, `project.engine-options` | `debug`, `enableMinifiedKeys`, `legacyDisableLayers` | [The closed list](compiler-api.md#migrating-from-removed-surfaces) |
| Definition | `PMS_INVALID_DEFINITION`, `definition.shape` or `definition.system-id` | A function, a `Date`, an empty `systemId` | Plain data, 1 to 128 bytes |
| Metadata | `PMS_INVALID_METADATA` | A token group named `meta` | Another name |
| Manifest | Version 3, and it was 1 | `supportedProperties` | `properties.byProperty` |
| Build without a host | The command that `@pandamstyle/compiler` had is gone | That command | [`check` and `publish`](agent-cli.md#build-without-a-host) |
| SDK | A `PmsError`, not a `TypeError`. Some exports are [gone](compiler-api.md#migrating-from-removed-surfaces) | A test of `TypeError` | [Its code](compiler-api.md#expected-errors-of-the-sdk) |

A small component of `0.1.0-alpha.1`, with tokens, two themes, a recipe with variants and a
page, compiles without a change and without a diagnostic. Its rules are the same.
