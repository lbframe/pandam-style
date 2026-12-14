# AG-06.1 AC3 diagnostic pagination evidence

This test covers deliverable 5 and AC3 at compiler base
`8e3f9ff5aa20dcecdbcdb07254d83ec3ef1a5be1`.
[Issue #22](https://github.com/lbframe/pandam-style/issues/22) ·
[AG-06.1 §6.6](../../../../docs/architecture/ag-06.1-actionable-diagnostics.md#66-view-parity)
· [Parent #292](https://github.com/lbframe/pandam-style/pull/292)

## Fixture and checks

The base paging suite passed 25 tests on Linux with Node 22.22.0. Its `check`
fixture paged 27 diagnostics. Its 300-file fixture paged 310 entries through
`audit.compute`. [Paging suite](agent-paging-test.js)

The new fixture writes 300 source files in reverse filename order, with one
`PMS_UNKNOWN_TOKEN` and 299 `PMS_FORBIDDEN_STYLE_CHANNEL` errors. A table built
from the source inputs specifies the ordered files, codes, rules, lines and
source digests independently of either agent view. The Project Service validates
one revision. Its unpaged SDK results must match the table and contain 300
distinct identities consistent across candidate limits. Each complete agent
traversal must match the corresponding SDK records in order, including their
identities.

Each view requests 1, 7 and 256 records and follows the returned references
until the response declares the end. Compact applies its existing 20-record cap
to the 256 request. The first compact page has zero inline diagnostics because
the unknown-token error is withheld. Its `records.read` reference recovers the
whole first record. The detail page shows that record inline. Every page retains
the same revision, total and `validation-errors` outcome. Both first-page
documents report `ok: false`, complete declared coverage and 300 available
diagnostics despite truncation. Detail also repeats the 256 request at the
existing response-byte floor, where the first page fits fewer than 256 records
and continuations still recover all 300.

## Negative replay

The new case was run once per mutation using Jest `--runInBand` and
`--testNamePattern "300 real diagnostics"`. A temporary test adapter changed one
SDK result or one type of response per run. It recomputed the reported response
byte count after each envelope change. All eight replays failed at their
intended assertions.

| Mutation                                                                 | Assertion that failed                                                    |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Drop the last record from the unpaged SDK result and decrement its total | The fixture requires 300 unique identities before any agent page is read |
| Report `incomplete-validation` on the empty first compact page           | The outcome must carry the full revision's `validation-errors` reason    |
| Remove the first compact page's `records.read` reference                 | The withheld diagnostic must have a read reference at index 0            |
| Report partial completeness on the first detail page                     | The document must carry the fixture's complete declared coverage         |
| End detail traversal early at offset 7 with limit 7                      | The page must provide the next offset for the unvisited records          |
| Replace the first record on that same page with its neighbor             | The reassembled records must match the SDK list                          |
| Swap the first two records on that same page                             | The reconstructed order must match the SDK list                          |
| Replace the first record's identity ID on that same page                 | The reconstructed record must retain its SDK identity                    |

The adapter was removed before the final replay.

## R1 replay on the cumulative tree

The local merge of #298 and #300 reproduced tree
`263b135e718dcb7f1ff06d2c3315dcf7f1eb0cbd`. Rollup and the `pattern-diagnostics`
and `agent-paging` suites passed on Linux with Node 22.22.0 (51 tests).

For each withheld record, the traversal checks each `records.read` response's
schema, revision, view, limits and serialized byte size. The fragment must match
the reported record size and digest, start at the requested offset and account
for the bytes it returns before continuing. The traversal compares the
reassembled byte count and recomputed SHA-256 with the withheld record metadata
before parsing the record and checking it against the SDK list.

At detail size 256, the witnesses returned 256 records at 2,097,152 bytes and 13
at the 216,655-byte floor. The test checks the advertised ceiling and actual
response size separately from the first-page count. The floor page must contain
a nonempty prefix shorter than 256. Both traversals reach 300.

The same targeted Jest command as above was used for the R1 mutations. The first
four changes passed on the cumulative tree and failed after the correction. The
remaining probes exercise the assertions directly.

| Mutation                                                      | Assertion that failed                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------- |
| Serialize a read response to 307,785 bytes with a 262,144 cap | The actual response size must fit its ceiling                 |
| Change the read response's revision number from 1 to 2        | Each fragment must carry the originating revision             |
| Report the same false SHA-256 in the withheld entry and read  | The SHA-256 recomputed from the whole text must match         |
| Use the floor projection at the ordinary ceiling of 2,097,152 | The ordinary first page must return all 256 requested records |
| Add a property to the read result outside its schema          | The operation's output schema must accept the read result     |
| Report one more response byte than the serialization contains | The reported size must equal the serialized byte size         |
| Change the record size only on the fragment at offset 4,096   | Each fragment must agree with the withheld record size        |
| Change the digest only on the fragment at offset 4,096        | Each fragment must agree with the withheld digest             |
| Advertise the ordinary ceiling on the actual floor request    | The response must advertise the requested floor               |

The digest change confined to the continuation also passed before the
correction. The valid replay passed with the original references and with the
adapter reducing the read reference limit to 4,096 bytes. The latter replay read
11 fragments for the withheld diagnostic per compact traversal.

## Verification commands

```sh
(cd packages/compiler && ../../node_modules/.bin/rollup --config rollup.config.mjs)
node node_modules/jest/bin/jest.js --runInBand --roots packages/compiler \
  --cacheDirectory "$TMPDIR/jest" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/{agent-paging,agent-protocol,agent-result,definition-diagnostics,diagnostic-privacy,style-channel-diagnostics,agent-audit,pattern-diagnostics}-test.js
node_modules/.bin/eslint packages/compiler/__tests__/pandamstyle/agent-paging-test.js
node_modules/.bin/prettier --check packages/compiler/__tests__/pandamstyle/agent-paging-{test.js,evidence.md}
git diff --check
```

Rollup passed in the initial replay. Jest passed 244 tests across seven suites,
including 26 tests in the paging suite and the oversized and bootstrap cases in
that suite. ESLint, Prettier and the diff check passed. The first Jest run had
one audit socket fixture fail with the longer private temporary path. That
fixture and the full selection passed with a shorter private `TMPDIR`.

The corrected Linux replay passed Rollup and all 269 tests across the eight
listed suites with the adapter removed. ESLint, Prettier and the diff check
passed.

The AgentDoc gate uses the CI pin `9f9847848a5177e6a68b1f4d224eef2dcd41d32a`,
with `pin-evidence`, `validate` and two cycles of `compile` then
`check --strict --require-clean`, followed by `cmp` on the generated graphs.
[AgentDoc workflow](../../../../.github/workflows/agentdoc.yml)

This evidence covers AC3 for the diagnostic list and the existing oversized and
bootstrap regressions in the selected suites. It leaves the acceptance evidence
for the other AG-06.1 deliverables to their respective changes.

## AC3 domain parity on #300

The base for this replay is `93aea87d36b2dbddeb92dd908c14806126aad835`. The
two-file fixture calls `create()` with an unknown condition and
`token('spacing.absent')` at module scope. Both views use the real
revision-bound `check` and `diagnostics.candidates` operations with requested
page sizes 1, 7 and 256. The checks read the candidate selector on each
diagnostic, verify the envelope references, and follow returned continuations.

Each of the six runs checks the verdict, completeness, diagnostic count, codes,
rules, source identities, causes, next operations, relations and fix metadata
against the fixture and the identity contract. The expected entries are derived
from its condition and token declarations. Each domain's full enumeration must
match its declaration order. Each inline prefix must match its own declared
order and limit.

| Domain     | Compact inline                | Detail inline                  | Paged order                      |
| ---------- | ----------------------------- | ------------------------------ | -------------------------------- |
| `fix`      | `c17` through `c10` (8 of 18) | `c17` through `c00` (18 of 18) | `c17` through `c00`              |
| `expected` | `n00` through `n07` (8 of 40) | `n00` through `n31` (32 of 40) | `n39` through `n00` in `spacing` |

On the base, all six runs failed at the token inline assertion. Compact returned
`spacing.n39` through `spacing.n32`. Detail returned `spacing.n39` through
`spacing.n08`. The condition lists and token paging assertions had passed before
each failure. The correction sorts a copy of the token entries by name before
taking the inline prefix. The original entries supply the paged domain.

The following replays changed one production source at a time and rebuilt the
compiler inspection bundle. Each rejection came from the same unmodified Jest
cases and real agent operations. The source mutations were removed after their
runs.

| Mutation                                               | Rejected cases | Assertion                            |
| ------------------------------------------------------ | -------------- | ------------------------------------ |
| Drop a diagnostic before both check views project it   | 6              | Diagnostic page total                |
| Drop a condition from both inline and paged lists      | 6              | Fix candidate total                  |
| Drop a token from both inline and paged lists          | 6              | Domain page total                    |
| Shift the token prefix one entry, keeping its length   | 6              | Exact token inline prefix            |
| Sort the token prefix after slicing                    | 6              | Exact token inline prefix            |
| Page tokens in name order                              | 6              | Complete token declaration order     |
| Name-order the condition prefix                        | 6              | Exact condition inline prefix        |
| Reverse the paged condition order                      | 6              | Complete condition declaration order |
| Report an untruncated token prefix                     | 6              | Compatibility domain truncation      |
| Remove the initial candidate reference from `check`    | 6              | Exact envelope reference             |
| Drop the candidate continuation at offset 7 and size 7 | 2              | Required continuation                |

```sh
node node_modules/jest/bin/jest.js --runInBand --roots packages/compiler \
  --cacheDirectory "$TMPDIR/jest" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/agent-paging-test.js \
  --testNamePattern 'diagnostic domain parity'
```

### Cumulative compiler replay

```sh
(cd packages/compiler && node ../../node_modules/rollup/dist/bin/rollup --config rollup.config.mjs)
node node_modules/jest/bin/jest.js --runInBand --roots packages/compiler \
  --cacheDirectory "$TMPDIR/jest" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/{agent-paging,agent-protocol,agent-result,definition-diagnostics,diagnostic-privacy}-test.js
node node_modules/jest/bin/jest.js --runInBand --roots packages/compiler \
  --cacheDirectory "$TMPDIR/jest" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/{style-channel-diagnostics,agent-audit,agent-audit-io,pattern-diagnostics,actionable-diagnostics,metadata-diagnostics}-test.js
node node_modules/jest/bin/jest.js --runInBand --roots packages/compiler \
  --cacheDirectory "$TMPDIR/jest" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/{phase-15b-patterns,phase-15b-patterns-host,property-domains,targets-policy,negative-builds,coverage-graph,provenance-props}-test.js
```

## AC3 failed-bootstrap parity on #303

Base `3b1652df9f16eae3b4000396b9273bffe5d86d54`, tree
`8236cf00defc0703c288d4ea433d86f9fa4c27e3`.
[Parent #303](https://github.com/lbframe/pandam-style/pull/303) ·
[Issue #22](https://github.com/lbframe/pandam-style/issues/22) ·
[AG-06.1 §3.11](../../../../docs/architecture/ag-06.1-actionable-diagnostics.md#311-pagination-verdict-and-completeness)
·
[§6.6](../../../../docs/architecture/ag-06.1-actionable-diagnostics.md#66-view-parity)

The fixture starts with a successful `check`, then removes the token
declarations while keeping the dark theme's overrides. One Project Service
session supplies the resulting revision to all six requests. Each view at
requested sizes 1, 7 and 256 independently requires a v1 document with
`ok: false`, `constraint-violation` at `bootstrap`, partial declared-project
coverage and `resyncRequired: false`. The envelope names the current revision
and carries the fixture's system ID as `lastValidDesignSystem`, with a null
digest and the earlier valid revision. The current system identity is absent in
the envelope and has null fields in the document. A request using the earlier
revision returns `stale-revision` with `result: null`.

The independently specified diagnostic is `PMS_UNKNOWN_TOKEN` at
`definition.themes.unknown-override` for `dark`. It fits inline in all six
cases. Compact applies its 20-record cap to the request for 256. An indexed
`records.read` on the same revision and in the same view reconstructs the record
in chunks of at most 256 bytes using the returned continuations. The paging
suite also exercises withheld records whose initial read reference comes from
the failed response. [Failed-bootstrap fixture](actionable-diagnostics-test.js)

Each counterexample changed one production source at a time, rebuilt the
inspection bundle using the existing Rollup configuration and reran the Jest
cases with `--testNamePattern 'public check after failed bootstrap'`.

| Mutation                                           | Rejected cases | Assertion                    |
| -------------------------------------------------- | -------------- | ---------------------------- |
| Classify only compact as successful                | 3 compact      | Envelope outcome             |
| Return only the failure envelope in detail         | 3 detail       | `check` output schema        |
| Report complete coverage in both views             | 6              | Completeness status          |
| Require resync in both views                       | 6              | `resyncRequired`             |
| Omit the fallback identity in both views           | 6              | `lastValidDesignSystem`      |
| Drop the diagnostic before either view projects it | 6              | Diagnostic page total        |
| Omit the indexed read's continuation in detail     | 3 detail       | Required `records.read` link |

```sh
(cd packages/compiler && ../../node_modules/.bin/rollup --config rollup.config.mjs)
node node_modules/jest/bin/jest.js --runInBand --roots packages/compiler \
  --cacheDirectory "$TMPDIR/jest" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/{actionable-diagnostics,agent-paging,agent-protocol,agent-result,definition-diagnostics,diagnostic-privacy,pattern-diagnostics,style-channel-diagnostics}-test.js
node_modules/.bin/eslint packages/compiler/__tests__/pandamstyle/actionable-diagnostics-test.js
node_modules/.bin/prettier --check packages/compiler/__tests__/pandamstyle/{actionable-diagnostics-test.js,agent-paging-evidence.md}
git diff --check
node benchmarks/agentic/bin/pms-agentic.mjs heldout guard
```

On KH with Node 22.22.0, the restored build passed all 239 tests in the eight
listed suites. The initial-bootstrap, oversized-record and 300-diagnostic
regressions are included. AgentDoc at CI pin
`9f9847848a5177e6a68b1f4d224eef2dcd41d32a` validated the updated evidence and
the two clean `compile` and `check --strict --require-clean` cycles produced
byte-identical graphs. This replay covers the compiler's agent binding and the
failed-bootstrap slice of AC3.

### R1 fragment checks

On macOS with Node 22.22.0, returning the entire record from the first
`records.read` call passed all six cases on `920d7a9a`. The revised fixture
checks each chunk's UTF-8 byte count, offset and limit, requires progress and
follows the continuation until the declared size is reached. Each response must
identify the same revision, view, record size and digest. The test recomputes
the digest from the assembled text before comparing the diagnostic.

Using the same Jest filter as above, we tested five changes separately in the
private inspection bundle. Ignoring the limit, shifting the offset by one,
undercounting the chunk by one byte, ending the read early and returning an
incorrect digest each caused all six cases to fail. Capping chunks at 128 bytes
passed all six cases. The original bundle was restored and compared byte for
byte before running the unmodified suites.

## AC3 nine-entry variant and opacity domains

The Project Service replay on
[#307](https://github.com/lbframe/pandam-style/pull/307) at
`77b65533f60a4e708a4a8cab48bfd928b2291a13`, tree
`8fc0ae2102d06d6ca87f250fc40ff7dd4940105d`, used two real projects with one
diagnostic each. The permanent cases exercise
[§3.11](../../../../docs/architecture/ag-06.1-actionable-diagnostics.md#311-pagination-verdict-and-completeness)
and
[§6.6](../../../../docs/architecture/ag-06.1-actionable-diagnostics.md#66-view-parity)
in the [paging suite](agent-paging-test.js).

| Source declaration     | Diagnostic and selector                               | Order in the inline prefix and full pages                                        |
| ---------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| `badge.tone` variants  | `PMS_INVALID_VARIANT_VALUE` · `variant-value` / `fix` | `zulu`, `alpha`, `tango`, `bravo`, `sierra`, `charlie`, `romeo`, `delta`, `echo` |
| `opacity` value domain | `PMS_FORBIDDEN_VALUE` · `value` / `expected`          | `0.75`, `0`, `1`, `0.125`, `0.625`, `0.25`, `0.875`, `0.375`, `0.5`              |

Each order comes from the fixture's declaration. The compact prefix has eight
entries and is truncated. The detail prefix has nine entries and is complete.
Each view reports nine domain entries. Each starts reading at offset 0 and
returns all nine entries through the revision-bound selector. At requested sizes
1, 7 and 256, the candidate pages contain nine single entries, seven plus two
entries, and all nine in one page, respectively. Compact applies its page limit
of 20 to the request for 256. The `check` verdict remains `constraint-violation`
with `ok: false`, complete declared coverage, and one diagnostic. The fixtures
specify the diagnostic identity, cause, fix, next steps and relations
independently of both responses.

Each counterexample changed one production source in the private export, rebuilt
the Rollup inspection bundle and ran the two cases with their six view/size
combinations. The source was restored after each run.

| Mutation                                                       | Rejected cases | Assertion                                      |
| -------------------------------------------------------------- | -------------- | ---------------------------------------------- |
| Drop the diagnostic before either view projects it             | 12             | Check verdict reason and page total            |
| Drop the ninth domain value before either view projects it     | 12             | Fix total for variants, page total for opacity |
| Replace the first inline entry with the second                 | 12             | Exact inline entries                           |
| Replace the first paged entry with the second                  | 12             | Exact paged entries                            |
| Omit the candidate reference when the inline list is truncated | 6 compact      | Check reference with the exact selector        |

```sh
(cd packages/compiler && ../../node_modules/.bin/rollup --config rollup.config.mjs)
node node_modules/jest/bin/jest.js --runInBand --roots packages/compiler \
  --cacheDirectory "$TMPDIR/jest" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/agent-paging-test.js \
  --testNamePattern 'diagnostic domain parity for nine (variant|opacity) values'
```

The full compiler selection is the eight-suite command under
[failed-bootstrap parity](#ac3-failed-bootstrap-parity-on-303). The projection
onto #298 at `b80908207c25ebd77ac21cd34abb2d8ff48aa738` includes the Jest
inventory correction on that branch. The dedicated inventory check is
`node node_modules/jest/bin/jest.js --runInBand --runTestsByPath tools/pms/__tests__/jest-config-test.js`.

### R1 page slices and emitted candidate references on #309

The R1 replay started from `1484e5811bf4924d08af62da30cf34b0d7e40547`, tree
`b2bc7862f7dc7587c9b45fbb1e28aaafb7c0217e`. For each response, the test derives
the offset, number of entries, exact ordered slice and end from the fixture and
the request's effective page size. A continuation must preserve the operation,
view, revision, selector and effective page size. The final page must end the
traversal. The existing verdict, identity, cause, fix and inline-prefix
assertions still apply in all 18 combinations, including the six shared
condition/token combinations.

The requested sizes 1, 7 and 256 still read each domain independently. The test
also follows each `diagnostics.candidates` reference emitted by these `check`
pages as returned, starting with its revision, view, selector, offset 0 and own
integer limit between 1 and the view cap. It follows that response's own links
to the end. A truncated inline list in the nine-entry fixtures requires a
reference even when the independent size traversal succeeds.

The probes changed only the private Rollup inspection bundle. Each row used the
same fixture on the original and corrected tests where both results are listed.
The move probes changed the entries while keeping the envelope counters,
continuations and concatenation correct. The refusal probe rejected offset 0
only for the compact link's advertised size 20. The independent compact requests
at 1, 7 and 256 still completed.

| Probe                                                                             | Original                               | Corrected                                          |
| --------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------- |
| Move the next entry to the first size-1 page, which delivers 2 with `returned: 1` | 4 passed                               | 4 rejected at the first page's slice               |
| Move the next entry to the first size-7 page, which delivers 8 with `returned: 7` | 4 passed                               | 4 rejected at the first page's slice               |
| Refuse the emitted compact link at size 20                                        | 6 passed                               | 6 rejected at the linked request's outcome         |
| Emit a valid compact link at size 7                                               | 6 rejected by the fixed size assertion | 6 passed with 7 entries then 2, at offsets 0 and 7 |
| Emit a compact link with size 0 or 21                                             | —                                      | 6 rejected for each size                           |
| Change the size-7 compact link's continuation to size 6                           | —                                      | 4 rejected at the continuation                     |
| Add a continuation to that link's last page                                       | —                                      | 4 rejected at the last page                        |
| Reverse the last two entries at size 7                                            | —                                      | 4 rejected at the last page's slice                |

The move and final-order probes cover both nine-entry domains in both views. The
compact continuation probes used independent requested sizes 1 and 256, so the
altered size-7 path was reached through the emitted link. The restored bundle
matched the original byte for byte before the full suite replay.

On KH with Node 22.22.0, Rollup and the eight-suite command under
[failed-bootstrap parity](#ac3-failed-bootstrap-parity-on-303) passed with 251
tests. The projection uses #298 at `f5683706e9b5bfbbd91e589434eba962bbfb74ac`.
Its tree with the original proof was `7d37c0955cf0194fb5d7375f9ef5bf3202a6cada`.
The projection runs Rollup and both the pagination and inventory suites with
root-level Jest discovery.

```sh
node node_modules/jest/bin/jest.js --runInBand \
  --cacheDirectory "$TMPDIR/jest-projection" --runTestsByPath \
  packages/compiler/__tests__/pandamstyle/agent-paging-test.js \
  tools/pms/__tests__/jest-config-test.js
```
