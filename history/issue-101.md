# Issue #101: [CE follow-up] Correct the fuzzer's no-op mutation description in gate-regression

State: CLOSED. Labels: core-evolution. Opened 2026-10-19T01:28:10Z, closed 2026-10-22T00:02:03Z.

Follow-up from the CE-00.3 bounded verification (PR #99).

`tools/baselines/gate-regression.mjs` and the CE-00.3 report describe the 26 mutations that leave the passing base at `pass` as touching fields the gate "never reads". That overstates it:
- the gate reads `label`, for duplicate-run detection;
- it copies `load.before` into its report.

Those mutations preserved the verdict and every budget result, so there is no regression. But the claimed property should be "verdict- and budget-invariant", and the fuzzer should assert exactly that: identical verdict and budget results, compared field by field.

Parent epic: #39.
