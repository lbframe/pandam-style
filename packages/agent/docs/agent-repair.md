# Agent contract: repair PandamStyle diagnostics

## Objective

Use compiler diagnostics as structured feedback and make the smallest repair
that restores the violated constraint:

```text
generate/change
→ compile
→ read diagnostic
→ identify violated constraint
→ minimal repair
→ compile again
```

Use the [narrow reference index](reference/README.md) for API questions, and
[agent-extend](agent-extend.md) for a missing word of the design system. Do not
rewrite a component or design system when a local token, property, condition,
variant or import correction is enough.

## Read the diagnostic

A running development server takes a saved file as a new revision:

```sh
node_modules/.bin/pandamstyle-agent check --rev session
```

A server that was started on a project with an error stops, and its log has the
diagnostics. Read them with a
[standalone owner](reference/agent-cli.md#owner-modes), correct the source, then
start the server.

Prefer the structured diagnostic over parsing its message alone. Inspect
`code`, `phase`, `rule`, `source` location, `context`, `expected`,
`candidates`, `candidatesTotal`, `candidatesTruncated`, `repair`, `coverage`,
`affectedRegion` and `revision`. Then use the contract fields:

- `cause` says what must change. Act on `established`. With `ambiguous`, check
  each of the `alternatives` in the source. With `unknown`, the compiler states
  no cause: do not assume one.
- `fixes[].applicability` says what was checked. Each candidate of a
  `valid-choice` was accepted by the compiler. A `placeholder` gives the shape
  of the edit only, and `expected.domain` lists what exists. A
  `not-applicable` fix gives its reason in `unavailable`.
- `prerequisites` with `role:design-system` means that a page edit cannot
  repair the diagnostic. Report it or request an extension.
- `next` is the step to take, and `identity` is what `diagnostics.compare`
  takes to follow a diagnostic across revisions.

The compiler checks a definition in stages: token values, themes, conditions with
property domains, values of resources, recipes, then the pages. Errors in one stage
hide those of the later stages. Repair every error that you see, check again, and expect
new ones until the pages are checked.

A candidate list can be truncated: `candidatesQuery` is the input of
`diagnostics.candidates`, which gives the rest. `autofix` is always `null`.

This page gives `PMS_FORBIDDEN_VALUE`, because `color` takes a token:

```js error:PMS_FORBIDDEN_VALUE
import { create } from '../.pandamstyle/design.pandamstyle.js';

export const styles = create({ note: { color: '#172033' } });
```

The minimal repair is the public token with that meaning:

```js
import { create, token } from '../.pandamstyle/design.pandamstyle.js';

export const styles = create({
  note: { color: token('colors.text.primary') },
});
```

### Compiler repair proposals

With an attached owner, `repair.propose` offers local edits for diagnostics of
the validated revision, and says why when it has none. With the `simulate`
grant, `repair.simulate` checks one of them without touching the sources. Its
verdict says what the compiler accepts. It does not say that the page looks as
intended. Then make the edit yourself and check the new revision. A Vite or
Rsbuild development server that grants `mutate-sources` also serves
`repair.apply`, which writes the checked edit, validates it and publishes it.
Read `state`, `verdict` and `publication` in its answer, and follow `next`. See
[repair proposals](reference/compiler-api.md#repair-proposals).

```sh
node_modules/.bin/pandamstyle-agent repair.propose --rev session \
  --input '{"diagnostics":[0]}'
node_modules/.bin/pandamstyle-agent repair.simulate --rev session \
  --input '{"selection":{"diagnostic":0,"alternativeId":"<from repair.propose>"},"changeHash":"<from repair.propose>"}'
node_modules/.bin/pandamstyle-agent repair.apply --rev session \
  --input '{"proposalId":"<from repair.simulate>"}'
```

`diagnostics` holds indexes of the last `check`, and `selection` one alternative
that you chose from `alternatives.entries`.

## Common categories and local repair

`repair.propose` covers condition names, listed values, token paths, recipe
variant values and slots that are written directly in a top-level call. An
import, a literal that needs a token and a value behind a constant or a spread
stay yours to edit.

| Category / examples | Constraint | Minimal repair |
| --- | --- | --- |
| Token: `PMS_UNKNOWN_TOKEN`, `PMS_INVALID_TOKEN_CATEGORY`, `PMS_FORBIDDEN_VALUE` | Token path, category, visibility, or value policy is invalid. A consumer gets `PMS_UNKNOWN_TOKEN` for both private and undeclared names. | Read the public token discovery list for the property and validate the chosen edit. Request a design-system change if the vocabulary is missing. |
| Property: `PMS_UNSUPPORTED_PROPERTY`, `PMS_UNSUPPORTED_PROPERTY_FORM` | Property or shorthand is outside the finite compiler policy. | Use individually supported longhands or an existing recipe/pattern. Do not split a shorthand unless equivalent semantics are clear. |
| Property domains: `PMS_INVALID_PROPERTY_DOMAIN` | A design-system `propertyDomains` entry is outside the compiler's standard domain, malformed plain data (rules `malformed`, `malformed-entry`, `unknown-member`, `empty`, `malformed-member`, `malformed-value`, `duplicate`), or removes a value a pattern emits. Through the public API, a value that is not plain data (function, `Map`, prototyped object, accessor, symbol key) is reported earlier as `PMS_INVALID_DEFINITION`, rule `definition.shape`. | Author decision: correct the definition entry named by `context.property` and `rule`. Never edit `propertyDomains` to make page code compile. |
| Definition: rules `definition.*` | `context.refused` holds the token, resource or short value that was refused, and `context.path` its place in the declaration, with the variant and the property. The message repeats both. In a private declaration, a position `{ index }` replaces each name and `refused` is absent. | Author decision: correct the named place. |
| Condition: `PMS_UNKNOWN_CONDITION` | Responsive/state name is not declared. | Correct to an existing declared condition; only add a condition through an authorized design-system change. |
| Recipe: `PMS_INVALID_VARIANT_KEY`, `PMS_INVALID_VARIANT_VALUE`, `PMS_INVALID_RECIPE_SLOT`, `PMS_AMBIGUOUS_RECIPE_COMPOUND` | Unknown axis/value/slot or duplicate compound predicate. | Select an admitted value/slot or repair the recipe definition with the exact finite domain and predicate intended. Preserve declaration order where it affects precedence. |
| Pattern: `PMS_UNKNOWN_PATTERN`, `PMS_INVALID_PATTERN_PARAMETER` | `context.problem` identifies the rejected name, call shape, parameter, value or responsive map. | Apply a `valid-choice` at the diagnosed source value. For a placeholder, use `next` and any public `expected.domain`, then validate the completed edit. |
| Static/provenance: `PMS_NON_STATIC_VALUE`, `PMS_UNVERIFIED_PROPS_SOURCE`, `PMS_UNVERIFIED_PROVENANCE`, `PMS_FORBIDDEN_IMPORT` | Compiler cannot prove a finite source value or trusted generated reference. | Replace only the dynamic expression with a static local constant or generated module import when semantics match. Do not cast, alias around, or conceal uncertainty. A style of another file has no provenance: `props()` refuses a `create()` that another module exports. Put the `create()` in the file that uses it, or share a recipe or a component. |
| Coverage/role: `PMS_COVERAGE_GAP`, `PMS_ROLE_VIOLATION`, `PMS_FORBIDDEN_STYLE_CHANNEL`, `PMS_UNVERIFIED_JSX_SPREAD` | Source is outside declared roots or uses an unverified style channel/spread. | Correct the bounded root/import/known `props()` spread if evidence supports it. Otherwise leave it out of PandamStyle and report it. |
| Runtime selection: `PMS_INVALID_VARIANT_KEY`, `PMS_INVALID_VARIANT_VALUE`, `PMS_ABI_MISMATCH` | A finite selector received an invalid selection or generated/runtime ABI mismatch. | Correct the selected axis/value or rebuild through the qualified host so source and generated artifacts agree. Do not patch generated runtime data. |
| Browser target: `PMS_TARGET_CAPABILITY_INCOMPATIBLE`, `PMS_TARGET_CAPABILITY_UNKNOWN` | An emitted feature (`context.feature`) is not native, or only unknown, on an engine of an announced target profile (`context.engines`). | Page role: apply a `replace-with-value` or `replace-condition` candidate when one is offered. Otherwise report it: declaring an enhancement, raising a floor or changing `targets` is a design-system or application decision. Without `targets` these are warnings; do not add `targets` to silence or to trigger them. |
| Target configuration: `PMS_INVALID_TARGET_CONFIG`, `PMS_INCOMPATIBLE_TARGET_ENGINE`, `PMS_INVALID_ENHANCEMENT_POLICY` | `targets` uses a clock-dependent or ambient query term, an unknown profile or an invalid definition, or reaches an engine below the minimum floor (`targets.below-minimum`); an engine is not announced; or an `enhancements` entry is invalid. | Replace the named term or profile with a candidate; raise a query below the floor to the floor. Do not weaken a profile to make a build pass; report the decision instead. |

The code list is representative, not exhaustive. The compiler's diagnostic
`code` and source are authoritative for each failure.

## Forbidden repair behavior

- Do not delete or suppress a diagnostic without fixing its cause.
- Do not replace a missing semantic token with a guessed literal.
- Do not widen domains, add arbitrary conditions, change design, or rewrite
  unrelated files merely to make the build pass.
- Do not hand-edit `.pandamstyle` outputs, manifests, CSS, maps or declarations.
- Do not use non-qualified build flags or another host as a substitute for the
  failing supported host.

## Fallback and stop condition

If the diagnostic has no precise candidate or the repair changes design-system
semantics, inspect the exact source and definition. If intent remains ambiguous,
stop that change, report the constraint and
[ask for the missing design-system decision](agent-extend.md). Preserve the last valid generated state and continue only independent
repairs.

## Completion report

Report original diagnostic codes/locations, minimal source/config files changed,
the resulting compile command and result, remaining diagnostics, and any
design-system decision that could not be inferred.
