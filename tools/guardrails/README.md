# Guardrails and the ledger of past breakages

[`ledger.jsonl`](ledger.jsonl) has one line for each breakage of this repository
until 2026-12-26: a fault that reached `main`, one that a review found before
the merge, or a red or flaky CI. The issues, the pull requests and the design
notes are its source, exported when `main` was at
`471f87baf403b9d62666083c69064f35aa959bb2`. What was corrected after that commit
is not in it, #423, #424, #429 and #435 included. A fault that came back counts
once, with each piece of evidence. A missing test, a wish and planned work are
not breakages.

An entry has either a `guard`, which catches its class today, or a `why`, the
reason why nothing does.

- `guard` is `lint: <rule>`, `types: <code>`, `repository: <rule>` or
  `test: <file> | <title>`. A test counts only when its cases cover the class,
  not the one fault.
- `proof` says how the guard was shown to catch the fault: on the commit before
  the correction (`at`), or with the fault put back into the files of today
  (`put`, `mutate`). A guard without a proof is reasoned.
- `tested` says that the commit of the correction changed a test that is still
  in the tree.

<!-- counts: node tools/guardrails/ledger.mjs --write -->

- Caught, **shown** by a proof: **41 of 928 (4.4 %)**
- Caught, shown or reasoned: **114 of 928 (12.3 %)**
- Not caught by a guardrail: 814 of 928 (87.7 %). For 436 of them, the commit of the correction changed a test that is still in the tree. That test sees the same fault again, but not its class, so it is not in a rate.

| Found | Breakages | Caught |
| --- | --- | --- |
| review | 595 | 50 |
| main | 248 | 48 |
| ci | 85 | 16 |

| Guardrail | Entries | Shown |
| --- | --- | --- |
| `test: packages/compiler/__tests__/pandamstyle/metadata-classes-test.js` | 9 | 1 |
| `lint: no-restricted-syntax` | 8 | 6 |
| `test: packages/compiler/__tests__/pandamstyle/agent-reachability-test.js` | 5 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/hostile-pages-test.js` | 5 | 2 |
| `test: packages/compiler/__tests__/pandamstyle/skipped-revision-test.js` | 5 | 0 |
| `test: tools/pms/__tests__/browser-test.js` | 5 | 2 |
| `test: packages/compiler/__tests__/pandamstyle/agent-protocol-test.js` | 4 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/property-descriptors-test.js` | 4 | 0 |
| `test: tools/pms/__tests__/removal-gate.test.mjs` | 4 | 0 |
| `lint: pms-no-elapsed-assertion` | 3 | 3 |
| `test: .github/workflows/agentdoc.yml` | 3 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/agent-freshness-test.js` | 3 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/definition-fingerprints-test.js` | 3 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/diagnostic-contracts-test.js` | 3 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/diagnostic-privacy-test.js` | 3 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/hostile-definitions-test.js` | 3 | 2 |
| `test: tools/pms/__tests__/next-qualification-join-test.js` | 3 | 0 |
| `repository: a job that a pull request needs runs on a runner of GitHub` | 2 | 1 |
| `repository: each public code is raised by the sources` | 2 | 1 |
| `repository: each test suite runs in CI` | 2 | 2 |
| `test: packages/compiler/__tests__/pandamstyle/metadata-authority-test.js` | 2 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/metadata-privacy-test.js` | 2 | 0 |
| `test: tools/pms/__tests__/css-equivalence-test.js` | 2 | 0 |
| `lint: no-irregular-whitespace` | 1 | 0 |
| `lint: no-undef` | 1 | 1 |
| `lint: pms-main-guard` | 1 | 1 |
| `lint: pms-no-async-write` | 1 | 1 |
| `lint: pms-no-parent-prefix` | 1 | 1 |
| `lint: pms-open-then-try` | 1 | 1 |
| `lint: pms-ready-last` | 1 | 1 |
| `lint: pms-rejection-matcher` | 1 | 1 |
| `repository: a cache is saved also when a later step fails` | 1 | 1 |
| `repository: a job that reads old commits has the whole history` | 1 | 1 |
| `repository: a packed document links to files of its package` | 1 | 1 |
| `repository: an action of another owner is pinned to a commit` | 1 | 1 |
| `repository: an exact version is the only one in the lockfile` | 1 | 1 |
| `repository: each path that a document names exists` | 1 | 1 |
| `repository: the last tool of the commit hook is the formatter` | 1 | 1 |
| `repository: the number of packages in a text is the number of packages` | 1 | 1 |
| `repository: the run of a draft cannot cancel the run of the ready pull request` | 1 | 1 |
| `repository: the types of a package import nothing outside its types` | 1 | 1 |
| `repository: the verifier runs on the Node that it asserts` | 1 | 1 |
| `test: packages/compiler/__tests__/pandamstyle/agent-bridge-bounds-test.js` | 1 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/agent-package-test.js` | 1 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/agent-registry-test.js` | 1 | 0 |
| `test: packages/compiler/__tests__/pandamstyle/removed-surfaces-test.js` | 1 | 0 |
| `test: tools/pms/__tests__/jest-config-test.js` | 1 | 0 |
| `test: tools/pms/__tests__/repository-rules-test.js` | 1 | 0 |
| `test: tools/pms/__tests__/run-compiler-tests-test.js` | 1 | 1 |
| `types: floating-promise` | 1 | 0 |
| `types: TS2304` | 1 | 1 |
| `types: TS2345` | 1 | 1 |

| Nothing catches it | Entries | Reason |
| --- | --- | --- |
| behaviour | 227 | The code did what its author meant, and that was wrong. Only a test of this one behaviour sees it. |
| open | 155 | The fault is still on main and needs a decision or a change of the product. A check would be red until then. |
| checker | 129 | A check or a test gave a false verdict. Only a counter-example written for that check shows it. |
| frozen | 113 | The code is in benchmarks/agentic, whose evaluation rules are frozen. |
| timing | 56 | A test or a host that depends on when things happen. A rule against each fixed delay would need about 50 exceptions today. |
| prose | 45 | A sentence says something false, and no program can judge it. |
| resource | 42 | Memory or time. tools/baselines measures them on request: one run takes longer than all of the CI. |
| environment | 40 | The cause is a machine, a registry, a platform or a version of a runtime. |
| design | 7 | Found in a design note, before there was any code. |

<!-- end of counts -->

## Where a new guardrail goes

Prefer the first that can see the class:

1. A type. State it in JSDoc on the function; `yarn types` then checks each
   call.
2. A lint rule: a selector in `.eslintrc.js`, or a file in `tools/eslint/rules`
   with its fault and its correction in
   `tools/pms/__tests__/lint-rules-test.js`.
3. A rule on the files of the repository, in
   [`repository-rules.js`](repository-rules.js). It reads the expected set from
   the tree and returns its findings.
4. A test that generates its cases, such as
   `packages/compiler/__tests__/pandamstyle/hostile-definitions-test.js`.

Each message says what to do instead. A rule that needs many exceptions is not
worth it: write the reason in the ledger.

After a new breakage, add its line, then run:

```sh
node tools/guardrails/ledger.mjs --prove          # also a step of the static job
node tools/guardrails/ledger.mjs --prove-builds   # builds the compiler, on request
node tools/guardrails/ledger.mjs --write          # the counts above
```
