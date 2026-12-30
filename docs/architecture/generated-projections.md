# Generated projections

The compiler shows one definition in many forms: the module, the types, the manifest, the
SDK declarations, the context, the diagnostics and the repairs. Each form comes from the
canonical snapshot, or a test compares it with the registrations. This page says what a
new fact must give. The
[design note](../research/ce-12.1-design-note.md) has the table of facts and forms.

## The conformance check

`projection-conformance-test.js` makes cases for every row, every kind of resource, every
composite and each shape of a condition. It compares three verdicts on each case:

1. the compiler;
2. the generated types, in one TypeScript program;
3. a reader that sees the manifest alone.

A second test writes each accepted style through the exported types: an annotated rule or
sheet, a spread, a state, a typed value or map, a function, a conditional expression
(`STYLE_FORMS` in `projection-forms.js`). The types then see a union with optional
members and not a literal. Another test writes every other exported type of a system, and
fails on a new one without a line in `exportedPage`. The definitions of the SDK have the
same forms.

A type never refuses what the compiler accepts. It accepts more only for a reason in
`DIFFERENCES` (`projection-contract.js`). A line that no case needs fails the test too, so
the table cannot grow old. The test names no property and no kind: what is registered is
tested.

The run in the CI takes one value of each row. For more values, name the systems:

```sh
PMS_PROJECTION_WIDE=resources,approved node_modules/.bin/jest \
  --config jest.config.js -t agree \
  packages/compiler/__tests__/pandamstyle/projection-conformance-test.js
```

With `-t 'exported types take'` the wide run writes every form of each style.
`PMS_PROJECTION_TYPESCRIPT=<path of the package>` reads them with another TypeScript.

## A new row

| Give | Where | What fails without it |
| --- | --- | --- |
| The row, with its default and standard domain | A `policy/*-domains.js` file, through `descriptors.js` | `unrecognized` everywhere |
| A value of a new token category | `CATEGORY_SAMPLES` | "no registration forgets a projection" |
| A literal of a new grammar that is no keyword | `LITERALS` in `projection-cases.js` | "each grammar has a literal in the cases" |

Nothing else. The types, the manifest, the candidates, the refusals and the repairs read the
effective property table. The bytes of the module and of the types grow only with a row
that is not opt-in.

## A new kind of resource

| Give | Where | What fails without it |
| --- | --- | --- |
| The registration | `resourceKinds`, or the file of its family | `RESOURCE_KIND` |
| One value | `KIND_EXAMPLES` | "no registration forgets a projection" |
| A value for each other form of a member | `OTHER_EXAMPLES` | No test: the check does not see that form |
| Its type in a definition | `ResourceDefinition` in `types/index.d.ts` | The same test: the SDK refuses the example |
| `layers.type`, and `layers.types` with every name of `layers.fields` | The registration, for a kind whose structure a page can write | The same test |
| `properties: []` for a kind that no style selects | The registration | "no private name, and no resource of the system" |
| `external: true` for a kind that a host supplies | The registration | "the SDK names no kind that a definition cannot write" |

`resourceProperties` says which properties a resource supplies, and `selectableProperties`
which of them the types and the manifest show. A kind that shares a row with an entry of `propertyDomains` lists
the row in `approved`. On any other row an entry is the whole domain and shuts the kind out.

The types of the SDK have a check of their own. It changes one thing at a time in every
example. What the compiler takes, `ResourceDefinition` takes, and what the compiler refuses
has a diagnostic. The type is wider on purpose for what no type can say: a range, a name, a
text, an address, a duplicate and a missing resource. The files of an example are read by
their name alone, so the check needs no disk.

## A new composite

| Give | Where | What fails without it |
| --- | --- | --- |
| `kind`, and its `slots` or `fields`, `required`, `resets` | The row | The build |
| Its cases and its reader, for a new `kind` of composite | `composites()` and `manifestReader()` in `projection-cases.js` | The generator stops with the name of the kind |

A field that the row does not have is `never` in the types, at any depth. `Fields` in the
generated declarations does it for every record and every layer, so a composite adds
nothing for that.

## A new pattern

| Give | Where | What fails without it |
| --- | --- | --- |
| The entry: parameters, defaults, what it declares and needs | `patterns/optional.js` | `unrecognized` everywhere |
| The approvals of what it writes | `APPROVALS` in `pattern-fixture.cjs` | The build of the system `patterns` |
| The type of its parameters | `OptionalPatternParameters` in `types/config.d.ts` | "the parameters of the patterns are those of the SDK" |

The system `patterns` has every pattern and recipes with `responsive`. "patterns and
selections of recipes have one verdict too" writes each call: every parameter and axis, alone
and in the maps of conditions, and values that none takes. It compares the same three
verdicts. `CALL_DIFFERENCES` has the reasons, and a line that no call needs fails the test.
A recipe of a new shape needs an example in `withPatterns`.

What a pattern draws has its own test, `pattern-geometry-test.js`: give the CSS written by
hand, and the rule that must hold.

## A field of a design-system package

A package is input of the definition, so the projections of a system with packages are those
of the flat definition that has the same names. The system `packages` checks it: its pages
write the full names, also in the calls of the recipes. A field that a package can have goes
in `FIELDS` or `PROJECT_FIELDS` of `registry/packages.js`, in `DesignSystemPackage` of
`types/index.d.ts`, and in the comparison of a flat and a composed system in
`design-packages-test.js`. `manifest.packages` has the identities, only with packages.

## What a refusal must do

- It is a diagnostic with a location, whatever the value: a page can write `as never`. A
  message must not read a value with `JSON.stringify` before the shape is known.
- Each value in `admitted` and each path in `candidates` is one that the compiler accepts.
- A private name, or the name of a system rule, is in no consumer output.

## Versions

A new row, kind or composite of a known shape changes no schema. A reader finds more
entries. Change `manifestSchemaVersion` when a member is added, removed or read in another
way, and the ABI version when the module and the runtime stop to agree. The rules are in
the [ABI](generated-design-system-abi-v1.md).
