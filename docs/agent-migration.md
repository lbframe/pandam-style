# Agent contract: plan and migrate to PandamStyle

## Objective

Move a bounded part of an existing project to PandamStyle while preserving
visible behavior and product semantics. Migration follows:

```text
read-only audit
→ migration plan
→ baseline verification
→ incremental batch
→ compile
→ repair
→ regression verification
→ benchmark comparison (when requested and ready)
```

Use [agent-audit](agent-audit.md), [agent-use](agent-use.md), and
[agent-repair](agent-repair.md). Installation is a separate workflow;
follow [agent-install](agent-install.md) only if required or requested.

## Prerequisites

The agent MUST have a read-only audit, an exact supported host/backend, access
to the existing design system and a reproducible baseline check. If any are
missing, complete the audit or report the missing input before source edits.

## Plan before edits

Before broad source changes, write a bounded plan naming:

- Qualified host/backend and the migration roots.
- Styling sources and representative constructs included in each batch.
- Exact token, theme, recipe and pattern mappings grounded in project evidence.
- Files excluded or requiring manual review.
- Baseline commands/results and regression checks.
- Rollback point and batch size.

Do not treat the audit's candidate list as approved mappings. If the user
requested a migration, proceed through a documented, bounded plan without
silently redesigning the interface. If scope or a mapping is ambiguous, ask
about that decision before making the affected change; continue independent,
well-defined batches.

## Allowed automatic transformations

Only make a mechanical transformation when both semantics are known and
verifiable, for example:

- Replace a literal with an existing semantic token whose resolved value and
  condition behavior match the old value.
- Convert a repeated, statically defined component variant to an existing
  recipe with the same finite selection domain.
- Replace repeated layout declarations with an existing supported pattern
  whose emitted behavior matches.
- Move a known semantic token mapping into a theme only when selector scope,
  cascade and default behavior are preserved.

Keep each batch small enough to compile and review independently. Preserve
classes, component props, stylesheet order, responsive behavior, interaction
states and markup semantics unless the user explicitly authorizes a change.

## Machine workflow

On a Vite or Rsbuild development server, one batch goes through the operations
of the agent protocol, with the SDK, the CLI or the MCP server. You write the
edits and the gaps. The compiler checks them, and never proposes an edit, a
mapping, a token or a command. The project names the grants in its host
configuration:

```js fragment:host
pandamstyle({
  agent: { grants: ['consult', 'simulate', 'mutate-sources'] },
});
```

1. Run `check` for the revision and its diagnostics, and `measurement.collect`
   for the values before the batch.
2. Send `migration.plan` with `--input -`. It writes nothing:

   ```json input:migration.plan
   {
     "rev": {
       "projectId": "<from check>",
       "sessionId": "<from check>",
       "revisionId": 1
     },
     "fromVersion": "none",
     "toVersion": "0.1.0-alpha.2",
     "scope": ["src/filter.js", "src/legacy.css"],
     "changes": [
       {
         "path": "src/filter.js",
         "expectedSha256": "<sha256 of the text that you read>",
         "edits": [{ "start": 0, "end": 40, "text": "<new text>" }]
       }
     ],
     "gaps": [
       {
         "path": "src/legacy.css",
         "declaration": "border-style: dashed",
         "reason": "The vocabulary has no dashed border"
       }
     ]
   }
   ```

   `start` and `end` are positions in the text of the file, in UTF-16 units, as
   in JavaScript strings. One string of a request holds at most 4,096 bytes and
   the whole request 65,536: use several edits for a longer text.
3. Read the `state`. `checked` has a `planId` and a `planDigest`. `refused` has the
   diagnostics of the batch: correct the edits and plan again. `no-edits` is a
   batch of gaps alone.
4. Send `migration.apply` with the `planId`, the `planDigest` and a `scope` that
   holds every file that the plan edits. The server writes the files once, then
   validates and publishes the new revision.
5. Run the checks that the project declares, with `checks.run`, and
   `measurement.collect` again.

```sh
node_modules/.bin/pandamstyle-agent migration.plan --input -
node_modules/.bin/pandamstyle-agent migration.apply --input '{"planId":"<from migration.plan>","planDigest":"<from migration.plan>","scope":["src/filter.js"]}'
node_modules/.bin/pandamstyle-agent checks.run --rev session \
  --input '{"checkId":"<from checks.list>"}'
```

`toVersion` is the version of the installed compiler, and `none` means that the
files do not use PandamStyle yet. This is the only pair that the package
declares. Any other one is refused with `version-pair`: no migration between two
versions of PandamStyle exists.

A batch holds at most 32 files. Every file that it edits is a module inside the
source roots. A file with a gap keeps its old styling: its edit in the same batch is
refused with `unresolved-source`. `extend.request` can ask for the missing word.

| Reason of `migration.apply`               | What to do                                                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `plan-stale`, `base-diverged`, `conflict` | A file or the revision changed. That edit stayed. Read the files and plan again                  |
| `unknown-plan`                            | The plan expired after ten minutes, or another server made it. Plan again |
| `out-of-scope`                            | The plan edits a file outside the scope. Review it before you widen the scope                    |
| `interrupted`, `recovery-required`        | Read `files` or `previous`. Nothing is completed or undone for you. Plan a batch for the rest     |
| `source-apply-unavailable`                | This host cannot write. Edit the files yourself and follow the batch procedure below              |

A repeated request returns the same receipt and writes nothing.
[Applying a repair](reference/compiler-api.md#applying-a-repair) has the other
reasons and the write, and [agent-recover](agent-recover.md) the recovery after a
crash. On Next, in a build, or without the grants,
use the batch procedure below.

## Review-required changes

Stop for review before transforming when behavior depends on:

- Dynamic style construction, runtime values, computed classes or source
  generation.
- Cascade/specificity, global selectors, CSS Modules scoping, media/container
  query interactions, animation or pseudo-element details.
- A property/value outside the compiler's qualified finite policy.
- A visual value without an evidenced semantic token mapping.
- A recipe candidate with different defaults, overlapping variants or slot
  boundaries.
- A theme conversion that changes inheritance, DOM scope or fallback values.
- Third-party or generated component code.

Keep these constructs in their existing styling system until the user chooses a
supported mapping. Do not guess at a replacement or weaken compiler checks.

## Forbidden behavior

- A blind whole-repository rewrite or unbounded codemod.
- Arbitrary visual redesign, token invention, renamed public component API, or
  changed interaction/markup behavior as incidental migration work.
- Deleting the old styling dependency or source until migrated ownership and
  parity are verified.
- Ignoring uncovered or dynamic files, pretending they compiled, or using
  `passthroughUncovered` to claim complete migration.
- Editing generated CSS, declarations, manifest or design-system module.
- Claiming successful migration from lint/typecheck alone.

## Batch procedure

1. Save or record the baseline using existing project checks and, if available,
   browser snapshots for the selected routes. Do not add a new test harness
   unless requested.
2. Migrate one component/file family using the plan's evidenced vocabulary.
3. Run the supported host compilation. Read diagnostics and make only the
   minimal repairs described in [agent-repair](agent-repair.md).
4. Run relevant existing type, lint, unit and route/build checks. Compare the
   same visual states where the project has a repeatable baseline.
5. Review the diff for changed selectors, deleted CSS, markup/API changes, and
   generated or unrelated file edits. Keep unresolved files in the existing
   styling system.
6. Record the batch outcome and rollback point before the next batch.

## Browser targets (CE-01.1 behavior change)

Since CE-01.1 the compiler checks every emitted CSS feature against browser
target profiles; the behavior is specified in
[compiler API diagnostics](reference/compiler-api.md#diagnostics). Without a
`targets` configuration, target findings are warnings
(`context.enforcement: "advisory"`), the revision stays `ok` and
`build-report.json` records the default profile as `failing`: a build that was
valid before stays valid, with new warnings. With explicit `targets`, the same
findings are errors and nothing is published.

Explicit `targets` must stay at or above PandamStyle's minimum floor
(orchestrator decision O13: Chrome, Edge and Firefox 100, Safari and iOS
Safari 15.4, Android WebView 100, Electron and Chromium-based browsers at
Chromium 100). A query reaching older engines is refused with
`PMS_INVALID_TARGET_CONFIG` (`targets.below-minimum`); raise its floor, never
work around it.

During migration, record target warnings in the batch outcome as baseline
facts. Do not add, remove or weaken `targets`, and do not declare
`enhancements`, to change a migration result: target profiles are an
application decision and enhancements a design-system decision. When the user
asks to adopt targets, configure them explicitly and treat each new error as a
design question.

## CSS transformation stage (CE-01.2 behavior change)

Since CE-01.2 the compiler applies one proven rewrite to every emitted rule
before `styles.css`, its source map and the artifact digests are produced: a
`user-select` declaration is emitted as
`-webkit-user-select:<value>;user-select:<value>`. The rewrite takes no target
input, so the CSS bytes do not depend on `targets`. A design system that uses
`userSelect` gets one more declaration per such rule; nothing else in the CSS,
the design module or its declarations changes.

- The target facts read the pair as `property:user-select/prefix-alias`. On
  Safari and iOS Safari it is `transformed-with-proof` (reason
  `transformation-proven`), so `userSelect: 'none'` no longer fails an
  enforced profile there. An enhancement policy on `property:user-select`
  still covers the pair.
- Every target resolution record gains `data.transformsDigest`, so resolution,
  facts and manifest `targets` digests change once, with no schema change.
- `pandamstyle:default@1` (`profiles/default.v1.json`) is regenerated by
  `tools/targets/measure-floor.mjs`. The floors, binding features and feature
  count are unchanged. The `property:user-select` exception is removed from
  Safari, iOS Safari and `nonBinding`, and the method sentence names
  `transformed-with-proof` as acceptable.
- `alternative-value` enhancement fallbacks are still refused. The ordered
  [value of a token](reference/property-values.md#fallback-values) takes their place
  (CE-07.3, #62).
- A host's delivered CSS must be declaration-equivalent to `styles.css`: the
  same rules, conditions, selector sets and declarations in the same order.
  Minification is allowed; dropping or rewriting declarations is not. The
  Rsbuild adapter therefore keeps the stylesheet out of Lightning CSS and
  PostCSS target transforms and out of the CSS minifier. Other CSS bundled in
  the same asset is no longer minified.
  The Next adapter (webpack) keeps the stylesheet out of Next's PostCSS
  stage, so an application's PostCSS plugins and browserslist do not apply to
  it; Next still minifies it.

During migration, record the new declaration as an expected CSS byte change.
Do not add or remove `userSelect` to change a migration result.

## Finite numeric domains (CE-02.2 behavior change)

Since CE-02.2 every property domain is finite and numeric literals are checked
against the property's grammar. See the [definition reference](reference/definition-format.md).
Byte-identical CSS is
expected only where the migration preserves behavior; the expected output of
each case is stated below. Each case is an executable fixture
(`packages/compiler/__tests__/pandamstyle/fixtures/ce022-migrations/examples.json`,
run by `tools/policy/migration-examples.mjs`); byte equality compares
`styles.css` without its identity header, which names the manifest version.

| Case | Before | After CE-02.2 | Repair (role) | Expected CSS after repair |
| --- | --- | --- | --- | --- |
| M1 | Alpha 1 accepts `opacity: 0.33` | `PMS_FORBIDDEN_VALUE` / `structural-domain`, `reason: not-in-domain`; the 0.05 grid is admitted | `propertyDomains: { opacity: { values: [0, 0.33, 1] } }` (design system), or an admitted grid value (page) | Byte-equal to Alpha 1 for the approved value |
| M2 | Alpha 1 accepts `flexGrow: 1.5` | Same rule and reason; integers 0 to 12 are admitted | `propertyDomains: { flexGrow: { values: [0, 1, 1.5] } }` (design system) | Byte-equal to Alpha 1 |
| M3 | Alpha 1 accepts `flex: 1e308` and emits `flex:Infinity` | Same rule and reason | Page: an admitted integer, such as `flex: 1` | `flex:1`; no byte equality (the Alpha 1 output was invalid CSS) |
| M4 | CE-02.1 accepts `propertyDomains: { opacity: { range: { min: 0, max: 1 } } }` | `PMS_INVALID_PROPERTY_DOMAIN` / `property-domains.range-removed` | List the values used: `values: [0, 0.5, 1]` | Byte-equal to CE-02.1 for those values |
| M5 | Alpha 1 accepts a `-4px` spacing token on `paddingTop` (invalid at computed-value time) and on `marginTop` | Padding: `PMS_FORBIDDEN_VALUE` / `category-strict`, `reason: token-value-out-of-domain`. Margin: unchanged | Page: a non-negative spacing token on the padding | Margin: byte-equal. Padding: the replacement token's variable; an intended behavior change |
| M6 | Alpha 1 accepts the token value `'red !important'` and emits `--x…:red !important;` | `PMS_FORBIDDEN_VALUE` / `value-safety.important` (phase `registry`) | `value: 'red'` (design system) | `--x…:red;`: the declaration intentionally loses `!important`; no byte equality |
| M7 | CE-02.1 refuses `propertyDomains: { width: { values: ['18px'] } }` (`outside-standard`) | `'18px'` is admitted; `'18.0px'` is refused with `property-domains.non-canonical`, `canonical: '18px'` | `values: ['18px']`, then page `width: '18px'` | `width:18px`; no earlier output exists |

- Author text must be safe CSS (S1): a token value, theme value or condition
  with a raw `;`, `{`, `}` or `\`, a comment, `!important`, `url()`, `var()`,
  `env()` or another unapproved function is refused at registry build.
- Move selector and query text to `conditions`. For example, replace the page
  key `':hover': { opacity: 1 }` with `_hover: { opacity: 1 }` after the author
  declares `hover: ':hover'`. Move `'@media (min-width: 40rem)'` to
  `wide: '@media (min-width: 40rem)'` in the definition and use `_wide` in
  the page. Put an overlapping hover rule under `_wide` and then `_hover`.
- Attach the generated class to the element being styled. Replace a descendant
  rule such as `[data-open] [data-part]` with the condition `[data-open] &`
  on the part itself. Keep other combinators in the existing stylesheet.
  Quote numeric attribute values, for example `[data-step="2"]`.
- Declare `:popover-open`, `::-webkit-scrollbar` and
  `@container card not (width < 40rem)` as named conditions. Check the
  browser targets for these features. Put each pseudo-element last in its
  selector and use separate declarations for incompatible pseudo-elements.
- A `--*` key in a style object is `supported-properties.custom-property`,
  and an unrecognized vendor-prefixed key `supported-properties.vendor-extension`.
- Numeric properties refuse token components with more than 4 fraction
  digits. With design-system approval, use a token with an accepted value
  such as `0.0094em` for `0.00938em` or `1.3333` for `1.33333`.
- Keep `@supports (color: oklch(...))` in the existing stylesheet when its
  feature test is required. An owned color token can use `oklch()`.
- Media conditions refuse `calc()`. Use an equivalent threshold when it
  can be evaluated ahead of time, such as `42rem` for `calc(40rem + 2rem)`.
- Keep `::part()` rules in the existing stylesheet, or apply a class
  inside the shadow component when you control its markup.
- A number is never given a unit: `width: 16` is refused
  (`reason: number-not-length`); write the approved `'16px'`.
- Generated declarations lose their `number` branch: the four rows are typed
  as unions of their finite numbers.
- The manifest is version 3 (`manifestSchemaVersion: 3`): its four former
  range rows carry `values` where a version 2 manifest carried `range`. A
  reader built against CE-02.1 output refuses version 3 explicitly; regenerate
  the design module and declarations rather than editing them.
- The CE-00.3 workloads compile unchanged: their opacity (0.4, 0.6, 0.8, 1) and
  flex factors (0, 1, 2) are inside the finite defaults, and none of their
  tokens is refused at use.

During migration, do not widen `propertyDomains` to make page code compile:
report the refused value and its reason, and change a domain only under
design-system authorization.

## Composite declarations and logical sides (CE-02.3)

Tuples, records and the `none` presets for flex, animation and transition
require `engineOptions.styleResolution: 'property-specificity'` (the default).
In `application-order` and `legacy-expand-shorthands` use the existing native
value or write the admitted longhands. For example, replace `flex: 'none'`
with `flexGrow: 0, flexShrink: 0, flexBasis: 'auto'` where the domain permits.
The compiler checks this even when the generated types accept the form.

- Keep `flex: 1` for the existing native declaration. Use `flex: 'none'` for
  grow and shrink of zero with an automatic basis, or `flex: [1, 1, '0%']`
  for three explicit components.
- Replace a refused border string with a finite record, for example
  `border: [{ borderWidth: '1px', borderStyle: 'solid' }]`. The whole border
  resets any border image. Use explicit side properties if the image should
  stay in effect.
- `marginBlockStart`, `paddingBlockStart` and `insetBlockStart` now emit
  native logical properties in all three modes.
  For a physical top edge in every writing mode, use `marginTop`,
  `paddingTop` or `top`, respectively.
- Replace `gridGap`, `marginStart` and `paddingHorizontal` with `gap`,
  `marginInlineStart` and `paddingInline`. The old spellings remain refused.

Regenerate the design artifacts as a set. Use the existing longhand domain
when a diagnostic points at a component.

## Selectors and relationships (CE-07.2)

- `:focus-visible` and `:focus-within` rules now sort at their listed priority,
  160 and 140, where they took the default 40. Classes and CSS are unchanged.
  For one property, a focus ring now wins over `_hover`.
- A selector list whose arms need different recent selectors, such as
  `::before, ::selection`, is emitted as one rule for each need. Classes,
  priorities and declarations are unchanged.
- The registry refuses selectors a browser drops or never matches:
  `:has(:has(a))`, `:not(> a)`, `:has([data-a]div)`, `[data-a="x" s]` and a
  list in `@supports selector()`. Remove the arm; it styled nothing in Chromium.
- A condition with `marker` or `relation` is a relationship. Earlier releases
  ignored both fields and applied its `selector` to the styled element.
  Declare the name in `markers` and apply `markers.<name>` to the other element.
- Replace a group or peer rule of a stylesheet, such as `.card:hover .title`,
  with `{ marker: 'card', relation: 'ancestor', selector: ':hover' }`.

## Cascade order and fallback values (CE-07.3)

- `:disabled` now wins over `:hover`, `:focus-within`, `:focus`, `:focus-visible`
  and `:active`. A style changes where one property has `disabled` and such a state.
  If the old result was wanted, write `disabled: { base, active }`.
- Two conditions of equal weight on one property now have
  [one order](reference/property-values.md#order-of-conditions). Before, the
  declared value chose the winner, so another token value could turn it.
- Other styles keep their CSS. Classes do not change.
- Replace two declarations of one property, `height: 100vh; height: 100dvh`, with a
  token whose value is a [list](reference/property-values.md#fallback-values).
- Remove `!important`. The order above and `null` give the same results, except
  against a stylesheet that is not generated. Report such a use.

## Animation names (CE-08.1)

- `animationName` refuses every written name, `'spin'` and `'pulse'` included. No
  stylesheet of PandamStyle ever defined them. A `propertyDomains` entry that
  approves such a name is refused too: remove it.
- Declare the frames as a `keyframes` resource, and select it with
  `animationName: ['$resource', 'spin']`. An `@keyframes` rule of another stylesheet
  has to move to the definition in the same way:

```js
import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'motion@1',
  tokens: { transforms: { turn: { value: 'rotate(360deg)' } } },
  resources: {
    spin: {
      kind: 'keyframes',
      value: { to: { transform: token('transforms.turn') } },
    },
  },
};
```

- A project that already has `keyframes` resources gets other animation names, and
  other classes where they are used. Do not refer to a generated name.
- In the default style resolution, a longhand in a frame now wins over its
  shorthand, also when it is written first.

## Motion and transforms (CE-08.2)

- Move a written `transform` to a `transform` resource, and `translate`, `rotate`,
  `scale`, `animation-direction`, `animation-fill-mode` and the others to approved
  values: [the table](reference/property-values.md#motion-and-transforms).
- `transform: none` in a rule for `:disabled` or for reduced motion stays
  `transform: { disabled: 'none' }`. It does not undo `translate`, `rotate` or `scale`.
- A frame that declares `animation-*` or `transition-*` is refused, except for the
  easing and the composition. CSS ignored it: move it to the style, or delete it.
- An easing token in a frame is refused. Approve the easing itself, such as
  `'cubic-bezier(0, 0, 0.2, 1)'`, for `animationTimingFunction`.
- List the properties of a transition by their authoring names,
  `'opacity, backgroundColor'`. A custom property is refused.

## Rollback expectations

Before each batch, preserve the user's existing changes. Use the repository's
existing version-control state as the rollback boundary; do not reset or revert
unrelated work. On a failed batch, revert only that batch's edits, regenerate
outputs through the host, and confirm the prior build state. If source and
generated output disagree, preserve the source and use the host's compiler to
reconcile it. Never delete the only recoverable baseline.

## Completion conditions and report

Migration is complete only when all planned batches are accounted for, every
changed PandamStyle root compiles, required project regression checks pass,
unmigrated/unsupported files are listed, no generated output was hand-edited,
and visible behavior is preserved or user-authorized differences are named.

Report batches/files migrated, vocabulary mappings, exact checks/results,
unmigrated code and risks, remaining styling dependencies, rollback state, and
whether any benchmark was measured. A migration plan alone is not a completed
migration.
