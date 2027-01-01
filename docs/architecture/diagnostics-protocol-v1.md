# Diagnostics protocol v1

Status: Public Alpha 1 diagnostics contract. Schema version:
`1`; document kind: `pandamstyle-diagnostics-result`. The public contract is
defined by the schema below. No permanent compatibility transport is required.

Human-readable message is convenience. Structured fields are authoritative.
Unknown code means an unknown rule, not permission to parse prose or assume
success. The compiler SDK owns protocol implementation/types; the runtime owns
only a minimal selection-error subset. No Node dependency enters core.

## Normative JSON shape (ARCH-16)

```json
{
  "documentKind": "pandamstyle-diagnostics-result",
  "schemaVersion": 1,
  "revision": { "projectId": "app", "sessionId": "s1", "revisionId": 2 },
  "designSystem": { "systemId": "app-ui", "registryDigest": "sha256:example" },
  "abiVersion": 1,
  "ok": false,
  "completeness": {
    "status": "complete",
    "scope": "declared-project",
    "discovery": "verified-explicit",
    "evidence": "host-reported-set",
    "resyncRequired": false
  },
  "diagnostics": [
    {
      "schemaVersion": 1,
      "code": "PMS_FORBIDDEN_VALUE",
      "severity": "error",
      "phase": "policy",
      "rule": "tokens.category",
      "message": "padding requires a public spacing token",
      "source": {
        "file": "src/Actions.tsx",
        "line": 8,
        "column": 14,
        "endLine": 8,
        "endColumn": 20,
        "label": null
      },
      "role": "page",
      "context": {
        "namespace": "row",
        "property": "padding",
        "conditionPath": [],
        "actual": "12px"
      },
      "expected": {
        "category": "spacing",
        "visibility": "public",
        "static": true,
        "domain": null
      },
      "candidates": [{ "tokenId": "spacing.md", "category": "spacing" }],
      "candidatesTotal": 1,
      "candidatesTruncated": false,
      "candidatesQuery": {
        "method": "candidateTokens",
        "category": "spacing",
        "offset": 0,
        "limit": 32
      },
      "repair": {
        "kind": "replace-with-token",
        "applicable": true,
        "target": { "property": "padding" },
        "expected": { "category": "spacing" },
        "reason": null
      },
      "autofix": null,
      "affectedRegion": {
        "file": "src/Actions.tsx",
        "namespace": "row",
        "property": "padding",
        "conditionPath": []
      },
      "coverage": { "analysed": true, "origin": "root", "failed": true },
      "revision": { "projectId": "app", "sessionId": "s1", "revisionId": 2 }
    }
  ],
  "diagnosticsTotal": 1,
  "diagnosticsTruncated": false,
  "affected": {
    "entries": [{ "file": "src/Actions.tsx", "role": "page" }],
    "total": 1,
    "truncated": false
  },
  "generation": {
    "published": false,
    "generationId": null,
    "artifactRevision": null
  },
  "milestones": {
    "diagnosticsReady": true,
    "generationReady": false,
    "generationCommitted": false,
    "auditReportReady": false
  },
  "audit": { "requested": false, "materialized": false, "document": null },
  "incremental": { "fullFallback": false, "reason": null }
}
```

Example digest/session strings are illustrative, not observed production IDs.
Full revision identity in each diagnostic must equal envelope revision. All
listed fields are required; unavailable source/end/domain/region/coverage data
uses explicit null rather than invented precision. Arrays default to empty;
totals are nonnegative integers or null only when unknowable, never false zero.

## Field semantics

| Field                       | Contract                                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| schemaVersion/documentKind  | Must be checked before interpretation; breaking shape/meaning requires a new version; envelope versions independent of ABI/package semver             |
| code                        | Stable `PMS_*` identifier; semantics cannot silently change; new codes are additive, unknown errors still fail                                        |
| severity                    | `error`, `warning` or `info`; any error or incomplete validation prevents ok true                                                                     |
| phase/rule                  | Stable machine identifiers for stage and violated invariant; null rule when no known rule; never derived from message                                 |
| source                      | Project-relative POSIX file identity, 1-based line/column and exclusive end, nullable location; label only for display; no role encoded into filename |
| role                        | Explicit `page`, `design-system`, `generated` or configured role; null when unknown; author and consumer privileges remain distinct                   |
| context                     | Structured observed property/axis/path/value/import/provenance facts, bounded where needed; no code execution or secret/environment dump              |
| expected                    | Structured category/visibility/domain/static/provenance requirement; finite domains include totals/query when capped                                  |
| candidates                  | Deterministic ordered admissible entries scoped to this revision/role; ranking is not selection or autofix authorization                              |
| candidate totals/truncation | Total is full domain cardinality, not returned length; truncated true iff omitted entries; queries require same revision identity                     |
| repair                      | `{ kind, applicable, target, expected, reason }`; known suggested operation or explicit non-applicability; never fabricate a safe fix from prose      |
| autofix                     | null in protocol v1; structured suggestion is not edit authorization; future automatic edit policy needs a separately versioned contract              |
| affectedRegion/coverage     | Local failed region and known analysis/origin evidence; full closure/relay paths are paginated or audit detail, not mandatory hot-path payload        |
| revision                    | Exact evaluated snapshot; stale query/result cannot claim validity for current source                                                                 |
| completeness                | Validation coverage verdict and input trust evidence, distinct from list truncation and audit materialization                                         |
| generation/milestones/audit | Distinguish diagnostics ready, staged artifacts, committed generation, actual audit existence                                                         |

Default candidate bound 32 and affected-entry bound 64 keep compact results
bounded. Hosts may request smaller bounds; truncation is always explicit.
Candidate and affected query responses must bind the same revision and
deterministic order. Do not put uncapped `context.admitted`, cycle paths or
relay chains into the compact result: long data uses a capped list/total/query
or revision-bound audit reference. Diagnostic lists may be bounded only with
diagnosticsTotal/truncated and a revision-bound full diagnostic query/artifact;
ok considers all diagnostics, not the displayed prefix. Ordinary compact success
size depends on local result counts, not project graph serialization.

Completeness status is `complete`, `partial` or `unknown`. Complete means all
declared coverage has a validated answer under the named discovery evidence;
host-reported-set is explicitly a completeness assumption, not independent
observation of all filesystem mutations. Watcher evidence is `watcher-journal`;
full-discovery evidence is `filesystem-scan`. Loss/resync must produce full
discovery or partial/unknown with ok false. A fully analysed forbidden-value
revision can be complete and invalid. Truncated candidates do not imply partial
validation. External CSS/DOM manipulation outside configured coverage is outside
the guarantee, never silently certified.

A failed bootstrap has partial completeness. Resynchronization is required only
when coverage reports a gap. In an agent envelope following an earlier
successful bootstrap, `lastValidDesignSystem` identifies the system and its
deriving revision with a null `registryDigest`. The current `check` document has
a null system ID and registry digest on that failure. An agent operation refused
for an unavailable current system also uses a null digest in the fallback
identity in its diagnostic context.

Every diagnostic whose code is in `Codes` carries additive `cause`, `fixes`,
`next`, `identity` and `relations` fields. The contract is selected by code and
rule. Two records keep the older shape without these fields: a target
diagnostic with `context.enforcement` `advisory`, and the codes of the agent
envelope. `relations` is empty pending producer evidence for a causal edge. A structural identity names a bound import, a module-scope recipe axis,
or a unique condition key in a module-scope `create()` or pattern initializer.
Changing an import request changes its ID and preserves its site when the
declared bindings stay the same. Changing a bound recipe axis changes the site.
A position identity is evidence only for the same file text. Unknown conditions
in property maps, underscore blocks and pattern parameters include the public
diagnostic subject in a position site, distinguishing entries at the same
source location. A null identity carries no continuity claim. The identity of a
definition diagnostic has the scope `definition` or `configuration` and no
source digest. Its anchor is `entity` for a public declaration, a property, a
feature or a target profile, and `private-entity` when the record refers to a
private declaration, which is never matched across revisions. It covers only
what the record shows. A record that does not say which slot, variant, override
or list entry is at fault has a null identity: two such violations look the
same, and the repair of one would be reported about the other. Compare within
the owning project and consume the current record's fixes on every revision.

`diagnostics.compare` accepts a caller-supplied baseline and returns one record
per entry, in baseline order. Pass the original revision as `baseline.origin`.
Each entry carries `id`, `site`, `anchor`, `scope`, `sourceDigest`, `code`
and `rule`. The comparison
uses the validated revision in `rev`. It can establish resolution for a
consumer file analysed by the compiler in a complete accepted revision.
An observed removal takes precedence, then a refused anchor, an unavailable
design system, and unavailable evidence. An entry of the definition or the
configuration is `resolved` with `definition-accepted` when the design system is
current and its rule would have prevented that. While no design system is
current, an absent entry is `unknown` with `first-error-phase`, because the
build may have stopped before its check. A caller can page the
comparison by resending the baseline with `page.offset` set to the returned
`page.nextOffset`. The response never repeats the baseline entries.

Consumer lookups give private and absent tokens the same diagnostic, including
`PMS_UNKNOWN_TOKEN` with rule `registry.tokens` for a residual `token()` call.
Without a property, its `expected.domain` lists public tokens for discovery
and its `use-declared-token` fix has placeholder applicability. Recipe
provenance uses slots from public recipes only. For a current design system,
agent consultations carry the revision's public `identities.discovery` and
use a null registry digest. The agent's `check` document uses a null artifact
digest. Audit consultations expose availability and coverage with null byte
counts and digests. The materialization receipt retains its attestation under
its own grant. Generated files and the CLI build report retain their artifact
identities and are governed by host filesystem permissions.

A consumer token diagnostic that names a property carries a placeholder repair.
Its discovery list uses the public tokens from the property's allowed
categories. Use the `expected` selector to page either discovery list.

For these consumer records a `placeholder` describes an edit whose content
requires validation. Discovery is reported through `expected.domain`, with
entries, kind, total, truncation and its read selector. A `valid-choice` means
the compiler accepted each offered substitution at the diagnosed site. A caller
can page both lists using `diagnostics.candidates` with
`{ kind: 'from-diagnostic', index, list: 'expected' | 'fix' }` and the owning
revision. The legacy selector without `list` still selects a token category. The
first fix supplies the compatibility `repair` and substitution prefix.
Validation at a site grants no source-edit capability, and `autofix` stays null.

For token discovery, the inline prefix takes the first entries by token name,
up to 8 in compact and 32 in detail. `diagnostics.candidates` pages the full
domain from offset 0. Without a property, it visits categories in lexical order.
With a property, it visits the allowed categories in the property's domain order.
Within each category, tokens follow declaration order. Condition fix domains
use declaration order in both projections, with the same inline limits.

The closed style-channel rule exposes `remove-the-channel` as a placeholder
in both `imports` and `coverage`. Its target identifies the stylesheet request
and loading form or the rejected JSX attribute. Attribute sites and stylesheet
loads without bindings use position identities. An unverified JSX spread also
uses a position identity. Its cause is ambiguous between composition and
compiler capability. It offers the `spread-proven-props` placeholder without
claiming a causal relation to another diagnostic.

An unknown condition in a property map, underscore block or responsive pattern
parameter carries the consumer file, role and local coverage. A unique authored
key can yield a `condition` fix domain. Its candidates come from the public
snapshot and must pass the applicable style or pattern checks and the target
evaluation of the site's resulting CSS. For a responsive pattern parameter,
the proof uses the substituted entry and its emitted condition branch. A
neighboring error can remain after a valid substitution. A candidate may not
overwrite an existing key or another declaration for the same CSS property
under the same condition definition. For `create()`, the compiler compares
property maps, underscore blocks and literal blocks beginning with `:`, `@`
or `[` within the edited namespace. It treats arrays and token references as
declaration values when identifying property maps. Different properties and
namespaces can share a condition. For patterns, the comparison applies within
the edited responsive parameter. An unresolved edit site gets a public
discovery domain and a placeholder.
An empty substitution domain makes the repair unavailable. An empty public
vocabulary supports requesting an extension. Each `valid-choice` offers
`choose-candidate` followed by `edit-source`. Unknown theme accesses using
the same code guide theme discovery without contributing condition candidates.

Pattern diagnostics use the `patterns.constrained-domain` rule and a closed
`context.problem`. The producer emits public pattern and parameter names when
known, otherwise null. Rejected names, scalar values and token contents are
absent from the record. A named responsive condition appears only when the
registry recognizes it. Position identities require the same file text.

| Code | `context.problem` | `fixes[0].kind` | Discovery or edit |
| --- | --- | --- | --- |
| `PMS_UNKNOWN_PATTERN` | `unknown-pattern` | `use-declared-pattern` | Discover the public `pattern` IDs of the project. The message says what to write for a name of another library, or how the definition adds the pattern. The cause is ambiguous between composition and compiler capability. |
| `PMS_INVALID_PATTERN_PARAMETER` | `argument-count`, `spread-argument` | `use-static-pattern-arguments` | Phase `transform`. `expected.arguments` requires at most one static object and disallows spread. |
| `PMS_INVALID_PATTERN_PARAMETER` | `parameter-object` | `use-static-pattern-object` | Phase `patterns`. Supply the `static-object` in `expected.form`. |
| `PMS_INVALID_PATTERN_PARAMETER` | `unknown-parameter` | `use-declared-pattern-parameter` | Discover the pattern's public `pattern-parameter` names. |
| `PMS_INVALID_PATTERN_PARAMETER` | `parameter-value` | `use-pattern-parameter-domain` | Read the finite `pattern-value` domain. A verified literal substitution is a `valid-choice` in the fix domain. |
| `PMS_INVALID_PATTERN_PARAMETER` | `spacing-reference` | `use-spacing-token` | Discover public spacing tokens. The caller must choose the reference and establish its source binding. |
| `PMS_INVALID_PATTERN_PARAMETER` | `token-reference` | `use-token-of-category` | As `spacing-reference`, for a parameter that takes a token of another category. |
| `PMS_INVALID_PATTERN_PARAMETER` | `empty-condition-map` | `supply-pattern-parameter-value` | Supply a value or a nonempty named-condition map. |
| `PMS_INVALID_PATTERN_PARAMETER` | `conflicting-base-entries` | `choose-pattern-base-entry` | Keep one intended base entry. |

Parameter failures have an established composition cause. The author-side
`patternStyles()` errors carry the same producer facts. Page discovery lists
come from the revision's public snapshot. A missing pattern ID guides discovery
because changing the pattern can change the layout contract. The spacing list
does not validate a replacement token reference. An authored reference to a
private or absent spacing token follows the same `PMS_UNKNOWN_TOKEN` path.

For finite values, a unique direct literal at a resolvable key can yield
`valid-choice`. The compiler lowers the whole edited call and checks the
resulting CSS against the declared target policy. An occupied condition
definition for the same responsive parameter blocks the offer. Indirect values
and keys, conflicting declarations and a rejected target yield discovery with
a placeholder. A separate diagnostic in the same file can survive a valid
substitution. Dynamic inputs rejected by evaluation retain
`PMS_NON_STATIC_VALUE`. The `fix` and `expected` selectors page the
respective domains through the same revision-bound operation.

Registry diagnostics in the `definition.tokens.*`, `definition.themes.*`,
`definition.conditions.*` and `definition.recipes.*` families use the
`design-system` source label and fixed message templates, followed by what was
refused and where (#497). Their context names a
closed field and may identify declarations through canonical addresses.
`context.refused` is `{ token }`, `{ resource }`, `{ condition }`, `{ theme }` or
`{ value }`, cut after 120 characters. A list or an object is named by its type.
`context.path` is the place in the declaration, such as
`["variants", "size", "sm", "padding"]`. `definition.resources` has the same two
fields. When the declaration is private, `refused` is absent and each authored
key of `path` is `{ index }`. Private is read from the raw definition first, so
a malformed declaration is private too: when it is inside or under a private
group or token, when a theme overrides a private token, and when its
`visibility` has a wrong value or a misspelled name. A public declaration that refers to a private one
gets `refused: { kind, visibility: 'private' }`, without the name.
The registry can know these addresses before a design system builds. To use
one with `describe`, first obtain a current revision with a design system.
A missing, ambiguous or oversized address is `null`.

A private token or recipe is represented as
`{ kind, visibility: 'private', ordinal }`. The ordinal is zero-based among
private declarations of that kind in canonical address order, including
declarations without metadata. It describes only the current definition.
Cycle evidence includes at most 16 references and an exact `cycleLength`,
counting the closing entry. Definition fixes are unavailable to a consumer
and offer no candidate edits.

### Causes and fixes by rule

`cause.confidence` is `established` with one `class`, `ambiguous` with the
closed list `alternatives`, or `unknown`. The compiler never picks one
alternative. A fix is `equivalent` (one determined edit), `valid-choice` (each
candidate passed the compiler at the site), `placeholder` (the shape of the edit
is known, its content is not checked) or `not-applicable` with the reason in
`unavailable`. A list under `expected.domain` says what exists, never what fits.

| Code and rule | Cause | First fix and list | Next |
| --- | --- | --- | --- |
| `PMS_FORBIDDEN_VALUE`, `category-strict` | `unknown`; `project-vocabulary` when no public token exists | `replace-with-token` placeholder, `token` list of the property | `discover`; `request-extension` |
| `PMS_FORBIDDEN_VALUE`, `property-domain` | `unknown` | `replace-with-value` placeholder with the `value` list, then `replace-with-token` with its categories | `edit-source` |
| `PMS_UNSUPPORTED_PROPERTY`, `supported-properties.unrecognized` | ambiguous: `composition`, `compiler-capability` | `rename-property` placeholder, `property` list | `edit-source` |
| `PMS_UNSUPPORTED_PROPERTY`, `supported-properties.alias` and `.deprecated` | `unknown` | `rename-property` placeholder with `target.replacement` when the catalogue names an admitted property, otherwise not applicable | `edit-source`; `report` |
| `PMS_NON_STATIC_VALUE`, every rule | `composition` for the problems `argument-count` and `argument-type`; otherwise ambiguous: `composition`, `compiler-capability` | `use-static-arguments` or `make-static` placeholder; `context.problem` is closed | `edit-source` |
| `PMS_INVALID_RECIPE_SLOT`, `recipe.slots` | `unknown` | `use-declared-slot` placeholder, `slot` list | `edit-source` |
| `PMS_UNSUPPORTED_FEATURE`, `static-resolution.prototype-name` | `composition` | `rename-namespace` placeholder | `edit-source` |
| `PMS_ROLE_VIOLATION`, `profile.closed.roles` | `composition` | `remove-authority-key`, `equivalent` for a reserved `__pms` name and a placeholder for `role` and `trusted`; `remove-the-import` placeholder for an author entry point | `edit-source` |
| `PMS_UNVERIFIED_PROPS_SOURCE`, `PMS_UNVERIFIED_PROVENANCE` | ambiguous: `composition`, `compiler-capability` | `pass-compiled-reference`, `keep-inside-helpers` placeholders | `edit-source` |
| `PMS_COVERAGE_GAP`, `coverage.local-imports`, `.dynamic-modules`, `.source-syntax` | `incomplete-validation` | `resolve-the-reference`, `make-import-static`, `fix-syntax` placeholders | `edit-source` |
| `PMS_COVERAGE_GAP`, `coverage.relay-depth` | `incomplete-validation` | `use-forwarded-binding` placeholder; the target has `maxRelayDepth` | `edit-source` |
| `PMS_COVERAGE_GAP`, `coverage.roots`, `.readable`, `.expected-vs-analysed` | `incomplete-validation` | not applicable, `requires-host` | `resync` |
| `PMS_GENERATED_ARTIFACT_MISMATCH`, `provenance.generated-artifact` | ambiguous: `composition`, `environment` | not applicable | `report` |
| Rules `definition.*`, `property-domains.*`, `metadata.*` | `definition` | `edit-design-system-definition`, not applicable, prerequisite `role:design-system` | `report` |
| Rules `targets.*` of the configuration and enhancement policies | `definition` | `edit-configuration`, not applicable, prerequisite `role:design-system` | `report` |
| `PMS_TARGET_CAPABILITY_*` in the design system | as for a page | `declare-enhancement`, not applicable, prerequisite `role:design-system` | `report` |
| `PMS_TARGET_ENHANCEMENT_DEGRADED` | `target-incompatibility`; ambiguous without a known incompatible engine | none: the declared fallback applies | `report` |
| `PMS_STALE_REVISION`, `PMS_SUPERSEDED_REVISION`, `PMS_SESSION_CLOSED` | `stale-state` | none | `refresh` |
| `PMS_INVALID_REVISION` | by `context.reason`: `request`, `authority`, `compiler-capability`, `environment` or `unknown` | none | `fix-request`, `request-capability`, `report` or `refresh` |
| `PMS_INVALID_REQUEST`, `PMS_INVALID_CONFIG` of the raw SDK | `request` | none | `fix-request` |
| `PMS_ABI_MISMATCH`, `PMS_UNSAFE_AUDIT_PATH`, `PMS_INVALID_OUTPUT`, `PMS_WATCHER_UNAVAILABLE`, other `PMS_GENERATED_ARTIFACT_MISMATCH` | `environment` | none | `report` |

No page fix changes a role, a visibility or a grant.

## Stable code families and repairs

The other contract entries cover `PMS_FORBIDDEN_VALUE/structural-domain`
(structural values and range, with a placeholder),
`PMS_UNSUPPORTED_FEATURE` with `registry.recipes` (public recipe discovery), and
`PMS_INVALID_VARIANT_KEY` and `PMS_INVALID_VARIANT_VALUE` for
`recipe.bounded-domain` (public axes and values). Variant replacements are
offered only when the recipe selector accepts the entire edited selection. A
different failure in the same selection leaves discovery only. Closed-profile
imports establish a composition cause, and forwarding remains ambiguous. The
required target-capability rule identifies target incompatibility. The evidence
rule distinguishes missing browser support evidence from a known
incompatibility.

| Codes                                                                                 | Structured expectation/repair                                                                                                            |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| PMS_UNKNOWN_TOKEN, PMS_DUPLICATE_TOKEN, PMS_TOKEN_CYCLE                               | Declared unique acyclic token graph; choose known token/rename definition/break cycle; global graph defects may lack local repair        |
| PMS_INVALID_TOKEN_CATEGORY, PMS_TOKEN_NOT_PUBLIC, PMS_FORBIDDEN_VALUE                 | Category/visibility or structural domain; choose admissible public token/value; never suggest enabling page access to private vocabulary. A forbidden value's rule names the property's effective domain: `category-strict` for tokens only, `structural-domain` for literal values, `property-domain` for a mixed domain |
| PMS_INVALID_PROPERTY_DOMAIN | Phase `registry`, design-system role only. The `property-domains.*` rule names the class of refusal, with applicable fields in `context`. An entry holding only `meta` is `empty`. Non-plain data at public ingress (a function, Map, prototyped object, accessor or symbol key) is `PMS_INVALID_DEFINITION` / `definition.shape`. Repair `edit-design-system-definition` requires the design-system role |
| PMS_UNSUPPORTED_PROPERTY, PMS_UNSUPPORTED_PROPERTY_FORM                               | Supported property/longhand form; no arbitrary raw CSS escape. Since CE-02.1 the PMS_UNSUPPORTED_PROPERTY rule is `supported-properties.` followed by `unrecognized` (`context.admitted` lists the admitted properties), `not-admitted`, `alias`, `deprecated` or `platform-extension`, from the name's CE-00.1 disposition (`context.disposition`, `css`, `replacement`, `platform`). Recognition authorizes nothing: platform extensions are rejected under every target profile |
| PMS_UNKNOWN_CONDITION                                                                 | Named declared condition; choose manifest condition                                                                                      |
| PMS_MIXED_WIDTH_UNITS | Warning, rule `conditions.mixed-width-units` (#504). Two conditions on one property have a width in `px` and one in `rem` or `em`. Once for each pair of queries of a revision, at the first style or else for the recipe or token. `context.conditionPaths` and `winner` name conditions, except for a private entity. Repair `edit-design-system-definition` requires the design-system role |
| PMS_INVALID_VARIANT_KEY, PMS_INVALID_VARIANT_VALUE                                    | Declared recipe axis/domain/defaults; choose generated selection                                                                         |
| PMS_UNKNOWN_PATTERN, PMS_INVALID_PATTERN_PARAMETER                                   | Use the closed pattern problem and the revision's discovery or verified fix domain described above.                                       |
| PMS_UNSUPPORTED_FEATURE, PMS_NON_STATIC_VALUE                                         | Capability/static expression required; retain false capability or replace unsupported expression                                         |
| PMS_FORBIDDEN_IMPORT, PMS_FORBIDDEN_STYLE_CHANNEL, PMS_ROLE_VIOLATION                 | Import/channel/role boundary; remove forbidden source or correct author role; do not weaken closed policy                                |
| PMS_UNVERIFIED_JSX_SPREAD, PMS_UNVERIFIED_PROPS_SOURCE, PMS_UNVERIFIED_PROVENANCE     | Identity proof required; repair not automatically applicable when provenance cannot be demonstrated                                      |
| PMS_COVERAGE_GAP                                                                      | Resolve declared source/import/host coverage mismatch; never silently exempt missing source                                              |
| PMS_STALE_REVISION, PMS_SUPERSEDED_REVISION, PMS_INVALID_REVISION, PMS_SESSION_CLOSED | Lifecycle precondition; fetch current state/new transaction or reopen, no retry against silently substituted revision                    |
| PMS_INVALID_REQUEST, PMS_INVALID_CONFIG, PMS_INVALID_OUTPUT | Phase `lifecycle` (AG-13.2). An argument, the configuration or the output directory of the raw SDK is refused; `context` has a closed `reason` and names the field, never its value |
| PMS_ABI_MISMATCH, PMS_GENERATED_ARTIFACT_MISMATCH                                     | Regenerate using supported compiler/core contract; no donor/raw fallback                                                                 |
| PMS_INVALID_TARGET_CONFIG, PMS_INCOMPATIBLE_TARGET_ENGINE | Phase `targets` (CE-01.1). Deterministic `targets` configuration: replace a clock-dependent or ambient query term, an unknown profile (candidates are the built-in and project profile refs) or an invalid definition, or raise a query that reaches an engine below the minimum floor (`targets.below-minimum`, decision O13). An unannounced or obsolete engine is excluded with a warning; a profile with no announced engine is an error |
| PMS_TARGET_CAPABILITY_INCOMPATIBLE, PMS_TARGET_CAPABILITY_UNKNOWN | Phase `targets`. A required emitted feature is `incompatible` or only `unknown` on a profile; `context` names feature, profile, per-engine state/reason/floor, property, value, selector, at-rules and conditions. Required page diagnostics carry cause and passing states without a substitution offer. Advisory page diagnostics retain the legacy value or condition alternatives native on every profile. The design-system role receives `declare-enhancement`. Explicit `targets` make these errors. The default profile reports advisory warnings |
| PMS_TARGET_ENHANCEMENT_DEGRADED, PMS_TARGET_ENHANCEMENT_INEFFECTIVE | Phase `targets`. Warning: an author enhancement is not native on a profile and its fallback applies. Info: the policy covers a feature native everywhere. No repair |
| PMS_INVALID_ENHANCEMENT_POLICY | Phase `targets`, design-system role only. An `enhancements` entry names an unknown feature key, has no or an invalid fallback, or uses `alternative-value`, the kind that only the ordered value of a token gives (CE-07.3) |

CE-08.1: `supported-properties.not-admitted` has the disposition `system-resource`
in its context when only a resource gives the property a value, such as
`animationName` and `backgroundImage`. The message names the kind to declare, the
reason is `system-resource-required` and the next step is `discover`. In an
approval of `animationName`, a name is `property-domains.grammar-unsupported` with
the same sentence. CE-08.2: a property that CSS ignores in a frame, an animation name
included, is `PMS_INVALID_RESOURCE` with the reason `keyframe-motion`, and an easing
token in a frame has the reason `keyframe-easing-token`. A field of a record whose
row is not admitted has the refusal of its row. A wrong list of a `transform` resource
has the reason `transform-count`, `transform-function` or `transform-arguments`.

CE-06.2: a font, counter, quotes or content resource is `PMS_INVALID_RESOURCE` with
one of these reasons and the path of the part: `tag`, `tag-pair`, `tag-count`,
`tag-duplicate`, `quote-pair`, `quote-count`, `text`, `content-part`,
`content-count`, `attribute-name`, `counter-reference`,
`asset-reference`, `counter-style`,
`counter-entry`, `counter-count`, `counter-duplicate`, `keyword`,
`expected-number`, `integer` and `stretch-range`. A text is never repeated for a
private resource. #582 adds `hyphen`, `scrollbar-colors` and `marker-id`, for the kinds
`hyphen`, `scrollbarColors` and `svgMarker`.

CE-02.2 value and ownership refusals retain the protocol version.

- A forbidden literal has a `context.reason` such as `not-in-domain`,
  `number-not-length`, `non-finite`, `precision`, `css-wide-keyword`,
  `null-value`, `important` or `unsafe-text`. A `non-canonical` literal reports its
  canonical spelling. If admitted, that spelling comes first in the choices.
  Tokens that fail property-specific numeric validation use `category-strict`
  and `token-value-out-of-domain` or `non-finite`.
- Approved-domain failures include `range-removed`, `grammar-mismatch`,
  `grammar-unsupported`, `unit-not-applicable`, `out-of-bounds`, `non-integer`,
  `non-canonical`, `non-finite`, `precision`, `css-wide-unsupported`,
  `unsafe-text` and `unresolved-name` (a grid placement that names no declared
  line or area).
- Unsafe token or theme values are `PMS_FORBIDDEN_VALUE`; unsafe conditions
  are `PMS_UNKNOWN_CONDITION`. The `value-safety.*` rule carries the class, and
  its context includes the reason and offset. An otherwise safe raw key gets
  `conditions.raw-key` or `patterns.raw-condition-key`. The message names a
  matching declared condition when available. `conditions.intersection`
  reports an invalid nested path. A recipe condition uses the
  `definition.recipes.css.` prefix and the safe definition reference.
- A `--*` key uses `supported-properties.custom-property`. An unrecognized
  vendor key uses `supported-properties.vendor-extension`, with a replacement
  when the standard property is admitted.

CE-02.3 uses `PMS_UNSUPPORTED_PROPERTY_FORM` and
`supported-properties.composite-forms` for a malformed composite shape or
an unsupported shorthand string. For a refused constituent the ordinary
longhand code and rule apply, with the canonical longhand in `context.property`,
its enclosing shorthand in `context.shorthand` and the tuple index or
component path in `context.componentPath`. Location identifies the authored
value when statically available. Each constituent is validated before
conflict resolution. Historical spellings use `supported-properties.alias`
and show the canonical authoring key in `context.replacement`.

CE-03.1 typed token grammar failures use the existing `PMS_FORBIDDEN_VALUE`
and `category-strict` rule. The reason is `token-value-out-of-domain` with
`context.cause` such as `grammar`, `unit-not-applicable`, `non-integer` or
`out-of-bounds`. A non-finite value uses the existing `non-finite` reason.
`context.theme` identifies the resolved value that fails, or is null for
the base value.

CE-07.3 list refusals of a token use `PMS_FORBIDDEN_VALUE` and
`definition.tokens.fallback`. The reason is `fallback-count`,
`fallback-member`, `fallback-value` or `fallback-duplicate`, and
`context.componentPath` holds the index in the list. A list of `fontFamilies` that
names a font (CE-09.1) has the reasons `font-resource` and `font-member`. A value
that is not safe CSS keeps its `value-safety.*` rule, with the same index. `null` in a style is
a removal; the reason `null-value` stays for a composite component and for
`undefined`.

Lifecycle and ABI codes use the same structured format, with an empty `fixes`
list and a null identity. Unknown repairs return
`kind: 'unknown', applicable: false` with
reason; message does not become authority. Full code context must retain binding
ambiguity, resolution edge and role facts required for repair. No diagnostics
weakening merely to preserve a small result.

Runtime selection errors contain schemaVersion/code/severity/phase/rule/context/
expected/candidates/repair/autofix and nullable source/role/revision. Core
cannot invent a compiler revision or certify coverage. The host may attach a
revision only if it proves the executing generated artifacts' identity. Runtime
errors and compiler results share semantic rule codes, not lifecycle
assumptions.

## Audit and protocol evolution

On-demand full audit owns the detailed graph/coverage snapshot and must name
revision, design digest, ABI, published generation when any, materialization
path, bytes/digest and before/after-publication placement. Pending request is
not a file. Post-publication audit cannot rewrite an immutable committed report.
Coverage reports and build reports are separate, versioned documents; a
reference to one does not imply that it has been materialized. No background
work is implied by a result reference.

`audit.read.evidence` returns the two anchored locations of a validated current
revision. It reports public filesystem facts, `stale / revision-invalid` for
a regular file on an invalid revision, and `indeterminate / private-evidence`
where comparing a regular file requires private bytes. `audit.read` returns a
global `unsupported-capability` with `PMS_OPERATION_UNSUPPORTED`, reason
`private-evidence`, retry `never` and a null result if either location is
indeterminate. Both consultation operations stop before byte comparison.
Discover the additive operation on the current owner and stop if unavailable,
including `invalid-input / unknown-operation` on targeted discovery. See
[AG-06.1 N4](ag-06.1-actionable-diagnostics.md#n4-audit-consultation-and-migration).

Additive optional context/extensions/new codes are allowed in v1. Consumers
ignore unknown optional fields but reject unsupported document/schema versions.
Removing mandatory fields or changing coordinate, `ok`, revision, or candidate
semantics requires a new schema. Consumers must use structured fields rather
than infer authority from message text, and compiler changes are checked against
independent authored fixtures.

### Fields of the published files

The generated files and `build-report.json` keep `registryDigest`. They are
written for the host that builds the project, and their boundary is the file
permission of that host. The digest covers the private declarations too, so a
reader of these files can test a guess about one. Agent answers carry a null
digest instead.

The table is the complete list of the fields of these files. In
`design.pandamstyle.js`, the fields of the module are its exports. The table
stops at the first level of `manifest.json`, whose objects are keyed by the
public vocabulary. `incremental.*` describes the session that wrote the report,
and `missing` holds strings.

A definition that names packages adds `packages` to `build-report.json` and to
`manifest.json`. Each entry has `prefix`, `name`, `version` and `digest`, which
covers the private declarations of the package as `registryDigest` does.

| File and object | Fields |
| --- | --- |
| `build-report.json` | `analysedFileCount`, `consumerRuleCount`, `contractVersion`, `coverageConsistency`, `coverageReport`, `coverageSummary`, `coveredFileCount`, `coveredRoots`, `cssBytes`, `designSystemRuleCount`, `documentKind`, `externalRequests`, `incremental`, `registryDigest`, `relayEdges`, `ruleCount`, `schemaVersion`, `systemId`, `targets` |
| `build-report.json coverageSummary` | `designSystem`, `entries`, `failed`, `maxRelayChain`, `pages`, `relayChainEntries`, `ruleTotal`, `usedDesignSystem`, `usedPmsHelpers`, `withDiagnostics` |
| `build-report.json coverageReport` | `bytes`, `document`, `documentKind`, `entries`, `materialized`, `materializedAt`, `note`, `revisionId`, `schemaVersion` |
| `build-report.json coverageConsistency` | `analysedCount`, `classification`, `expectedCount`, `missing` |
| `build-report.json externalRequests[]` | `form`, `from`, `request` |
| `build-report.json relayEdges[]` | `form`, `from`, `to` |
| `build-report.json targets` | `counts`, `enforcement`, `factsDigest`, `failing`, `failingTotal`, `failingTruncated`, `kind`, `profiles`, `resolutionDigest`, `schemaVersion` |
| `build-report.json targets.profiles[]` | `ref`, `status` |
| `build-report.json targets.counts` | `enhancements`, `failingRequired`, `features`, `required` |
| `build-report.json targets.failing[]` | `feature`, `profiles` |
| `build-report.json targets.failing[].profiles[]` | `ref`, `state` |
| `build-report.json incremental` | `auditPolicy`, `coverageSummariesRebuilt`, `coverageSummariesReused`, `coveredFileCount`, `css`, `designSystemViewsExamined`, `designSystemViewsRecomputed`, `designSystemViewsReused`, `dirtyFilesDeclared`, `dirtyFilesHashed`, `dirtyFilesRead`, `dirtyFilesUnchanged`, `fileStateCount`, `filesAdded`, `filesChanged`, `filesCompiled`, `filesRecompiled`, `filesRemoved`, `filesReparsed`, `filesReused`, `fullFallback`, `fullFallbackReason`, `generatedTypesRegenerated`, `generatedTypesReused`, `generationId`, `negativeResolutionsInvalidated`, `newlyCoveredFiles`, `projectSemanticEpoch`, `publishVariant`, `reverseDependentsInvalidated`, `revisionId`, `semanticEntitiesChanged`, `semanticFilesInvalidated`, `semanticUnitsChanged`, `semanticUnitsInvalidated` |
| `build-report.json incremental.css` | `fallbackReason`, `groupCount`, `incremental`, `ownerCount`, `refcountChanged`, `ruleRecords`, `rulesAdded`, `rulesRemoved`, `rulesReused` |
| `artifacts.json` | `abiVersion`, `artifactSetDigest`, `artifacts`, `compilerContractVersion`, `manifestSchemaVersion`, `registryDigest`, `schemaVersion`, `systemId`, `targetsDigest` |
| `artifacts.json artifacts` | `css`, `declarations`, `designModule`, `manifest` |
| `artifacts.json artifacts.css` | `bytes`, `file`, `sha256` |
| `artifacts.json artifacts.declarations` | `bytes`, `file`, `sha256` |
| `artifacts.json artifacts.designModule` | `bytes`, `file`, `sha256` |
| `artifacts.json artifacts.manifest` | `bytes`, `file`, `sha256` |
| `manifest.json` | `abiVersion`, `capabilities`, `compilerContractVersion`, `conditions`, `manifestSchemaVersion`, `patterns`, `properties`, `recipes`, `registryDigest`, `schemaVersion`, `semanticTokens`, `systemId`, `targetRequirements`, `targets`, `themeDetails`, `themes`, `tokenCategories`, `tokens` |
| `design.pandamstyle.js` | `__pandamstyle`, `create`, `manifest`, `patterns`, `props`, `recipes`, `themes`, `token` |
| `design.pandamstyle.js __pandamstyle` | `abiVersion`, `capabilities`, `compilerContractVersion`, `designSystem`, `manifestSchemaVersion` |
| `design.pandamstyle.js __pandamstyle.designSystem` | `registryDigest`, `systemId` |
| `design.pandamstyle.js __pandamstyle.capabilities` | `compoundVariants`, `patterns`, `rawDynamicStyles`, `slots` |

No published file names a private token, recipe, axis or value. `styles.css`
declares, under a hashed variable name, the resolved value of each token that a
rule or a page reads, private tokens included. `coveredRoots` holds paths of the build machine. The paths of
`externalRequests` and `relayEdges` start at the project root.

### Agent envelope codes

The SDK and machine CLI return the `pandamstyle-agent` v1 envelope. Read
`outcome` and `failure.reason` to handle a failed operation, and use
`failure.stage` and `failure.retry` for its stage and retry hint. The agent
layer reports the codes below in `diagnostics[].code`, with `phase: "agent"`
and `rule` formed from `agent.` and the outcome. A reason can vary within a
code. The table gives representative reasons.

| Code | Outcome | Meaning and example reasons |
| --- | --- | --- |
| `PMS_INVALID_REQUEST` | `invalid-input` | The request fails schema or limit checks, for example `schema-type` or `schema-enum`. A standalone open that cannot find its configuration or definition reports `config-not-found` at `bootstrap`. |
| `PMS_UNKNOWN_OPERATION` | `invalid-input` | The registry handling the request has no entry for the name (`unknown-operation`). |
| `PMS_OPERATION_UNSUPPORTED` | `unsupported-capability` | The requested operation or capability is unavailable, for example a registered operation with reason `planned` or a refusal with reason `protocol-version`. |
| `PMS_ACCESS_DENIED` | `denied-access` | The agent layer refuses access, for example `missing-grant` when the caller lacks the grant required by the operation. |
| `PMS_CANCELLED` | `cancelled` | Cancellation takes effect before the operation starts (`before-start`) or during `candidate.check` (`cancelled`). The envelope carries `retry: "same-request"`. |
| `PMS_INTERNAL` | `internal-error` | The agent layer reports a fault, for example `unclassified` for an unexpected failure. The original exception message is omitted. |
| `PMS_OWNER_REQUIRED` | `owner-required` | No owner can serve the live operation in the current binding, for example `owner-absent` or `owner-closed`. The envelope carries `retry: "after-refresh"`. |
| `PMS_LIMIT_EXCEEDED` | `limit-exceeded` | The candidate operation reached a server limit. The envelope carries `retry: "same-request"` for `candidate-capacity` and `check-concurrency`, and `retry: "never"` for `time-limit`, `memory-limit`, `snapshot-limit` and `result-limit`. |
| `PMS_CANDIDATE_REJECTED` | `constraint-violation` | The candidate failed validation (`candidate-invalid`) or the compiler could not check it completely (`candidate-incomplete`). The envelope carries `retry: "never"`. |
| `PMS_CHECK_NOT_PASSED` | `constraint-violation` | `checks.run` gave no verdict `pass`: the check failed (`check-failed`), or it could not be measured, for example `tool-missing` or `contradictory-report`. |
| `PMS_CONFIG_LOAD` | `constraint-violation` | Standalone configuration loading fails at `bootstrap` with `config-threw`, `config-not-object` or `config-invalid`. |

The [compiler diagnostic families](#stable-code-families-and-repairs) describe
compiler and runtime rules. Compiler diagnostics carried in an agent envelope
keep their original codes. For example, when a definition fails validation
during bootstrap, `check` can report `PMS_INVALID_DEFINITION` in
`result.document.diagnostics`.
