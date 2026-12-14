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
