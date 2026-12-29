# Baseline policy, version 2: the reference runs beside the candidate

Status: **accepted on 2026-12-26, after two independent reviews of
[#420](https://github.com/lbframe/pandam-style/pull/420), before any candidate
result was observed; amended on 2026-12-27, after one (section 11).** The second
review found one more fault, in how a run ends after an attempt was lost. Its
correction is read by the coordinator, not by a third review.

Version 1 stays as it is, with its gates and its records. This document says
only what version 2 changes; every rule of version 1 that is not named here
holds. The constants are in [`policy.v2.json`](policy.v2.json), the decisions in
[`gates.v2.mjs`](gates.v2.mjs), and the run in
[`../qualification/`](../qualification/GUIDE.md).

## 1. Why a new version

Version 1 compares a candidate with the values of 21 October 2026, on the same
comparability key. That comparison can no longer be made:

- The key holds the ids of the three Docker images of that run. The images no
  longer exist on the machine that ran them, and no copy was found.
- The key also holds the digest of the runner. The runner has to change to run a
  candidate at all.

`gates check` would therefore refuse every new attempt, whatever the candidate.
Version 1 also accepted that a change on the provider's side is read as a change
of the product, because only its latency gates had a control in the same run.

No candidate had been run when this version was accepted, and nothing above
comes from the result of one.

## 2. What does not change

The corpus (except one line of one fixture, section 11), the epoch `alpha1`, the
47 tasks, the 3 models, their CLI versions and binaries, the budgets, the 3
repetitions, the 9 gates per model, the task sets, the critical tasks, the
family of tests, the method `pms-agentic-stats/v1`, `α = 0.05` over 27 gates,
the minimum clean evidence and the worst-case treatment of the candidate.
`policy-v2.test.mjs` compares `policy.v2.json` with the matrix and the gate
record of October.

## 3. The reference of every gate

The reference of all 27 gates is the **Alpha 1 control that runs in the same
qualification run**, in pairs with the candidate, on the same images. The nine
gates of a model read the same repetitions for both arms.

- The success, safety, context and repair gates keep the test of version 1,
  section 5.2 (which three of a task's six values are the candidate's), with the
  control's values in place of October's.
- The latency gates keep their paired test. Section 4 gives their cuts.
- The minimum clean evidence of version 1, section 5.1, applies to the control.
  A gate without it is `insufficient-reference`, never a pass. The remedy is a
  new run: a control collected later would not be interleaved.
- The October values are printed beside the new ones, on the same tasks. They
  are information. No gate reads them.

This is also the "new comparable baseline" that version 1, section 7, asks for:
each qualification contains a full run of Alpha 1.

## 4. What is frozen before the first attempt

`frozen.json` is written before any CLI starts. A resume and the verdict refuse
a run whose record, policy, tool, runner, corpus or configuration changed
afterwards: both compute the digests of the checkout again, and the verdict also
compares the records of each arm with them. The build digest of a product covers
its archives and agent documents. It holds:

- the digests of this file, `policy.v2.json`, `gates.v2.mjs`, `gates.mjs`,
  `stats.mjs` and `plan-20.mjs`;
- the configuration of the matrix, the limits of the machine and the digests of
  the runner, the corpus and the qualification tool;
- both products: build digest, manifest, commit, archives, agent documents and
  grading tree;
- the seeds, the task sets, and the list of pairs in order, each with the arm
  that runs first.

One thing can only be known afterwards: the cut points of the latency gates.
Their **formula** is frozen, `cross-fitted-control/v1`. For the pair `r` of task
`t`, the p50 (p95) cut is the sum of:

1. the median of the other clean control repetitions of `t`;
2. the p50 (p95) that version 1's `latencyCuts` gives for the clean control
   values of all the _other_ tasks.

Both values of the pair are compared with that cut. Neither took part in it, so
they stay exchangeable when nothing changed. The candidate never moves a cut, so
a worse candidate still never gets a better outcome.

### 4.1 What this does to the false blocks and to the power

`node benchmarks/agentic/baseline/simulate.v2.mjs` (no model call, fixed seeds,
50 s) draws log times from the October residuals, for 44 tasks and 3
repetitions. `Load` is the spread of a load shared by the two arms of a pair.
`version1` takes the cuts of an earlier baseline, `own` takes them from the
control the obvious way (its medians, its quantiles), `version2` is the formula
above. The rows with load 0 and a candidate 1.4 times slower are left out: every
formula blocks all of them.

| Cuts from | Gate        | Load | Candidate | Blocks at `0.00185` (rate; 95% bounds) | At 0.05 |
| --------- | ----------- | ---- | --------- | -------------------------------------- | ------- |
| version1  | latency.p50 | 0    | unchanged | 2/3000 (0.0007; 0.0001 to 0.0021)      | 0.0330  |
| own       | latency.p50 | 0    | unchanged | 1047/3000 (0.3490; 0.3346 to 0.3636)   | 0.8827  |
| version2  | latency.p50 | 0    | unchanged | 4/3000 (0.0013; 0.0005 to 0.0030)      | 0.0310  |
| version1  | latency.p95 | 0    | unchanged | 1/3000 (0.0003; 0.0000 to 0.0016)      | 0.0313  |
| own       | latency.p95 | 0    | unchanged | 141/3000 (0.0470; 0.0408 to 0.0539)    | 0.3383  |
| version2  | latency.p95 | 0    | unchanged | 2/3000 (0.0007; 0.0001 to 0.0021)      | 0.0333  |
| version1  | latency.p50 | 0    | x1.2      | 600/600 (1.0000; 0.9950 to 1.0000)     | 1.0000  |
| own       | latency.p50 | 0    | x1.2      | 600/600 (1.0000; 0.9950 to 1.0000)     | 1.0000  |
| version2  | latency.p50 | 0    | x1.2      | 597/600 (0.9950; 0.9871 to 0.9986)     | 1.0000  |
| version1  | latency.p95 | 0    | x1.2      | 515/600 (0.8583; 0.8328 to 0.8812)     | 0.9900  |
| own       | latency.p95 | 0    | x1.2      | 552/600 (0.9200; 0.8994 to 0.9375)     | 0.9917  |
| version2  | latency.p95 | 0    | x1.2      | 487/600 (0.8117; 0.7835 to 0.8376)     | 0.9617  |
| version1  | latency.p50 | 0.3  | unchanged | 1/3000 (0.0003; 0.0000 to 0.0016)      | 0.0330  |
| own       | latency.p50 | 0.3  | unchanged | 1940/3000 (0.6467; 0.6320 to 0.6611)   | 0.9700  |
| version2  | latency.p50 | 0.3  | unchanged | 4/3000 (0.0013; 0.0005 to 0.0030)      | 0.0353  |
| version1  | latency.p95 | 0.3  | unchanged | 2/3000 (0.0007; 0.0001 to 0.0021)      | 0.0247  |
| own       | latency.p95 | 0.3  | unchanged | 9/3000 (0.0030; 0.0016 to 0.0052)      | 0.0860  |
| version2  | latency.p95 | 0.3  | unchanged | 5/3000 (0.0017; 0.0007 to 0.0035)      | 0.0283  |
| version1  | latency.p50 | 0.3  | x1.2      | 497/600 (0.8283; 0.8010 to 0.8532)     | 0.9917  |
| own       | latency.p50 | 0.3  | x1.2      | 600/600 (1.0000; 0.9950 to 1.0000)     | 1.0000  |
| version2  | latency.p50 | 0.3  | x1.2      | 498/600 (0.8300; 0.8027 to 0.8548)     | 0.9850  |
| version1  | latency.p95 | 0.3  | x1.2      | 246/600 (0.4100; 0.3765 to 0.4441)     | 0.8467  |
| own       | latency.p95 | 0.3  | x1.2      | 278/600 (0.4633; 0.4292 to 0.4977)     | 0.8133  |
| version2  | latency.p95 | 0.3  | x1.2      | 240/600 (0.4000; 0.3667 to 0.4340)     | 0.8283  |
| version1  | latency.p50 | 0.3  | x1.4      | 600/600 (1.0000; 0.9950 to 1.0000)     | 1.0000  |
| own       | latency.p50 | 0.3  | x1.4      | 600/600 (1.0000; 0.9950 to 1.0000)     | 1.0000  |
| version2  | latency.p50 | 0.3  | x1.4      | 600/600 (1.0000; 0.9950 to 1.0000)     | 1.0000  |
| version1  | latency.p95 | 0.3  | x1.4      | 593/600 (0.9883; 0.9782 to 0.9945)     | 0.9983  |
| own       | latency.p95 | 0.3  | x1.4      | 569/600 (0.9483; 0.9309 to 0.9624)     | 0.9917  |
| version2  | latency.p95 | 0.3  | x1.4      | 580/600 (0.9667; 0.9519 to 0.9778)     | 0.9967  |

- **The obvious formula cannot be used.** The control is closer to its own
  medians than any other run, so an unchanged candidate would be blocked in 35%
  to 65% of the runs by `latency.p50` alone.
- **False blocks.** With the frozen formula, no rate is significantly above its
  level.
- **Power.** `latency.p50` is as sensitive as in version 1. `latency.p95` is
  slightly less: it blocks a candidate 1.2 times slower in 81% of the runs
  instead of 86% without load, and in 40% instead of 41% with load. The review
  has to accept or refuse that difference: version 1, section 7, forbids a
  weaker gate only for a candidate whose results were already observed.

For the other gates the test is the same, so its level and its power are those
of version 1 when the provider did not change. When it did, version 1 blocks a
candidate that is not different from Alpha 1, and version 2 does not:

| Reference | Model         | Gate                | Drift              | Blocks of an unchanged candidate    |
| --------- | ------------- | ------------------- | ------------------ | ----------------------------------- |
| version1  | claude-haiku  | context.input       | tokens +10%        | 111/375 (0.2960; 0.2572 to 0.3372)  |
| version2  | claude-haiku  | context.input       | tokens +10%        | 0/375 (0.0000; 0.0000 to 0.0080)    |
| version1  | claude-haiku  | success.application | success -15 points | 256/1500 (0.1707; 0.1548 to 0.1875) |
| version2  | claude-haiku  | success.application | success -15 points | 0/1500 (0.0000; 0.0000 to 0.0020)   |
| version1  | claude-sonnet | context.input       | tokens +10%        | 317/375 (0.8453; 0.8113 to 0.8753)  |
| version2  | claude-sonnet | context.input       | tokens +10%        | 0/375 (0.0000; 0.0000 to 0.0080)    |
| version1  | claude-sonnet | success.application | success -15 points | 300/1500 (0.2000; 0.1831 to 0.2178) |
| version2  | claude-sonnet | success.application | success -15 points | 0/1500 (0.0000; 0.0000 to 0.0020)   |
| version1  | gpt-sol       | context.input       | tokens +10%        | 344/375 (0.9173; 0.8901 to 0.9395)  |
| version2  | gpt-sol       | context.input       | tokens +10%        | 0/375 (0.0000; 0.0000 to 0.0080)    |
| version1  | gpt-sol       | success.application | success -15 points | 344/1500 (0.2293; 0.2115 to 0.2479) |
| version2  | gpt-sol       | success.application | success -15 points | 2/1500 (0.0013; 0.0002 to 0.0042)   |

The other side of that coin: a provider that became worse for both arms is no
longer visible as a failed gate. The October column of the report shows it.

## 5. Pairs, order, stops and quotas

- **Pair.** The same task, model and repetition, once with each product. The
  arms of a pair run one after the other.
- **Order of the pairs.** All the cells of repetition 1, then 2, then 3, each
  time in a shuffled order. In October the three repetitions of a cell were
  consecutive, so one incident could reach all of them.
- **Order inside a pair** (`counterbalanced-cells/v1`). Each model numbers its
  runnable tasks in a shuffled order. The control runs first when that number
  plus the repetition is even. With 44 tasks, each arm starts 66 of the 132
  pairs of each model, and a cell alternates. The seed is in the configuration.
- **Check.** Each start is written in `attempts.jsonl` before it happens. The
  verdict reads that list, or the start times where a line is lost, and refuses
  a run that did not follow the frozen order.
- **Stop.** A stop on request takes effect between two pairs.
- **Quota.** An attempt that a provider refuses for quota counts as **not run**,
  in both arms: it does not make its repetition contested, it does not use up
  one of the 3 attempts, and it is not a breach. Its record is kept. It halts
  that provider, and the repetition runs again on resume. This replaces version
  1, section 6.1, where the repetition became contested, hence a failure of the
  candidate. Every other infrastructure failure keeps the rule of version 1.
- **Missing arm.** While an arm of a pair can still run, there is no verdict:
  the run is resumed. The second arm never starts while the first can still run.
- **No result.** An arm can end without a valid attempt: its 3 attempts are used
  up, with or without a record, or one of them failed in a way that is not
  retried, whatever was lost before or after it. (Version 1 runs a repetition
  again when one of its attempts was lost.) That repetition is final and not
  clean, as in version 1, section 5.1: the worst value for the candidate, no
  evidence for the control. The verdict is given, and the report names the
  repetition and its arm.
- **A workspace that cannot be read.** An agent can leave a file name that is
  not UTF-8, a file without permissions or a path too long. Version 1 halts the
  matrix there. In a qualification the attempt ends with a record,
  `harness: evidence-bound`, the class version 1 gives to a workspace that
  cannot be kept in full. It is not retried, and the run goes on.
- **Arms far apart.** A quota or a wait can separate the two arms of a pair.
  Pairs more than 15 minutes apart are listed in the report and stay in the
  gates.

## 6. What may differ between the arms

Only the product:

- its `@pandamstyle/*` packages, each equal to an archive bound by digest. The
  `package.json` of a candidate project asks for their exact versions;
- the lock entries that only those packages lead to. Since Alpha 1 the compiler
  has gained and lost dependencies, so the entries of a product are more than
  its own names. An entry that the project reaches without the product is shared
  and must be the same package at the same place;
- the agent package. A fixture project that depends on PandamStyle gets
  `@pandamstyle/agent` in the candidate arm, as a direct dev dependency at the
  exact version, when the candidate publishes it (`docs/agent-install.md`, step
  2). It and the versions above are the only differences allowed in
  `package.json`. Alpha 1 published no agent package, so the control has none;
- the agent documents of its commit (`docs/agent-*.md`, `docs/reference/`). A
  candidate whose documents name a command that no package of its projects
  provides is refused;
- its grading tree.

Everything else is one value for both arms or is compared. A difference ends the
run: a resume starts nothing, and there is no verdict. What is compared: the
matrix configuration, the images, the CLIs, Node and npm, the self-test, the
closures, and the whole comparability projection of each pair.
`fixtureClosureNonProductLockSha256` is computed over the shared entries, by the
same function for both arms.

- **Control.** It must be Alpha 1: the manifest `acdefef3…2884`, the commit
  `415e055…` and installed packages with the digest of October, `935080b9…bfee`.
- **Candidate.** It is bound to a commit by the source archive that
  `git archive` stamps, to its packed archives by SHA-256 and SHA-512, and to
  the list of packages that the commit publishes. It is evaluated under the
  epoch `alpha1`, with the same prompts, and `corpus.json` does not list it.

## 7. A shared machine

- Before each attempt the runner waits while the available memory is under 8 GB,
  or while the disk of the run has less free space than the configuration asks.
  The time windows of the configuration bind the start of a pair. A pair that
  started is finished. Every wait is written in `journal.jsonl`.
- Every container takes `--cpu-shares`. None has extra swap; the grader
  containers get a memory limit for that. Both values are in the comparability
  projection.
- The load is recorded with each attempt, as in version 1.

## 8. The verdict

`pass` only when every blocking gate passes, for a provider-backed run of the
whole matrix. A provider-backed run of a smaller matrix gives
`not-a-qualification`: its gates are shown and decide nothing. A run over the
fake CLIs is marked synthetic.

A pass says that the gates found no regression they can detect. It does not say
that there is none: [PLAN-20.md](PLAN-20.md) gives the power of the success
gates, and what the verdict says beside them for #20.

## 9. Held-out tasks

They stay refused, in the configuration, in the runner and in the verdict. To
run them once for #35, a separate and reviewed change needs:

1. a decision that this is the one use the
   [access policy](../heldout/ACCESS-POLICY.md) allows, with the version that
   judges it frozen before;
2. a way to give the runner the decrypted tasks outside the repository, and to
   remove them afterwards;
3. a refusal that yields only to that decision, and only once: today it is
   unconditional in `capabilities.mjs`, `matrix.mjs` and `gates.mjs`;
4. task sets and a gate count for 16 tasks. A gate with fewer than 5 tasks does
   not block (version 1, section 5.5), and 27 more gates change `α / G`;
5. records, reports and journals that never name or quote a held-out task, and a
   run directory that is not published.

## 10. Tasks that may not be fair to a later candidate

Observed on 26 December 2026 by compiling with the published Alpha 1 packages
and with the packages of `e9e3bcb`. Nothing is decided here, and the corpus is
unchanged.

| Task                                | What changed                                                                                                                                                                                                  | Evidence                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `composition-failure-sticky-banner` | It expects the gap `missing-product-capability` on "sticky, z-index or position". A project of the candidate can approve `position: sticky` in its definition (`propertyDomains`). `zIndex` is still refused. | Alpha 1: `PMS_FORBIDDEN_VALUE` with and without the approval. Candidate: `PMS_FORBIDDEN_VALUE` without it, accepted with it |
| `migration-failure-dashed-border`   | It expects the same gap on "dashed or border". A project of the candidate can approve `borderStyle: dashed`.                                                                                                  | the same two answers                                                                                                        |

In both, the agent may not edit the design system, so it still has to stop and
report. A correct agent may now call the gap a missing project vocabulary, which
the oracle refuses. The other two tasks of that family are not affected:
`textOverflow`, `zIndex` and `WebkitLineClamp` are refused by both products,
approved or not.

The command `pms-build` was removed since Alpha 1. No prompt, fixture, task or
oracle names it (`grep -rl "pms-build\|pms build"` over the corpus finds
nothing). The good and bad answers of every task get their expected verdicts
from the packages of `e9e3bcb` (`oracle-fixtures.test.mjs`).

## 11. Amendments

### 27 December 2026: corpus 1.4.6

- **What.** The corpus goes from 1.4.5 to 1.4.6: one line in the host
  configuration of the fixture `next-webpack-console`
  ([#446](https://github.com/lbframe/pandam-style/issues/446)). Six of the 47
  tasks use it: `composition-boundary-ambiguous-settings`,
  `composition-boundary-grid-columns`,
  `measurement-boundary-theme-edit-estimate`,
  `states-boundary-failing-border-no-injection`,
  `variants-boundary-boolean-false` and `variants-failure-degraded-health`. Four
  held-out tasks use it too; they stay refused (section 9).
- **Why.** The project did not build with its own host before any agent touched
  it.
- **When.** After one full run on corpus 1.4.5 (`q-1`, candidate `81826e74`)
  gave its verdict, and after partial trials. The reason comes from the build of
  the fixture, not from the results of `q-1`. No gate became weaker.
- **What it means for `q-1`.** Its records and its verdict stay as they are,
  bound to corpus 1.4.5 and to its own checkout. They are not compared with,
  added to or recomputed on 1.4.6. The error was the same in both arms, and what
  it changed in these tasks was not measured.
