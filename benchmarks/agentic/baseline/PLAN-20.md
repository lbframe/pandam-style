# How many pairs #20 needs

The last criterion of #20 (AG-05.1) is: "context cost falls under the AG-00
comparison without a task-success regression". This is the plan to settle it,
with the candidate and the interleaved Alpha 1 control of
[POLICY.v2.md](POLICY.v2.md).

`node benchmarks/agentic/baseline/plan-20.mjs` prints every table below (about
20 s, no model call, fixed seeds). It reads the published record of October 2026
([`gates.v1.json`](gates.v1.json)). `policy-v2.test.mjs` compares its output
with this file.

## Plan

**Only the full matrix settles it: 396 pairs (44 runnable tasks, 3 models, 3
repetitions), 792 attempts, about 9.6 hours at the October rate.** It is the run
that #35 needs, so #20 needs no run of its own.

Two reasons:

- The accepted rule of #20
  ([ag-05.1-task-context.md, section 5.4](../../../docs/architecture/ag-05.1-task-context.md))
  asks for the frozen gates, unchanged, on the same repetitions. They are
  defined for 3 repetitions of every task.
- A smaller run would often end without an answer on the context. With 2
  repetitions, a reduction of 15% is shown for `claude-haiku` in 63% of the
  runs; with 3, in 88%.

What the full matrix can and cannot say:

| Question                                       | Answer it can give                                                                                                                                                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Did the input tokens fall, for each model?     | A fall of 20% is shown in 99% of the runs or more, one of 15% in 88% or more. One of 10% is shown for haiku in only 32%                                                                                          |
| Did success fall?                              | A loss of 10 points or more, over the three models together, is excluded in 98% of the runs when nothing changed. A loss of 5 points is excluded in only 59%, and it takes about 677 pairs to do better than 80% |
| Did success fall for one model, or one family? | Not answered. A loss under 10 points for one model is excluded in 66% to 77% of the runs                                                                                                                         |

If the cost matters more than the accepted rule, the smallest run that still
says something is 2 repetitions: 264 pairs, 528 attempts, 6.4 hours. It excludes
a loss of 10 points in 93% of the runs, but it is `not-a-qualification`, and #20
would need a decision to accept it.

## The rule

`verdict.json` holds points 1 and 3 as `issue20`, beside the gates. No gate
reads them. #20 is met when all three hold.

1. **Reduction**, as section 5.4 fixed it before any candidate run: the test of
   the gate `context.input` read on the opposite tail, per model, on the strata
   and at the level of the gate (`0.05 / 27`). An unclean candidate repetition
   keeps the worst value, so missing data never shows a reduction.
2. **No regression found**: every blocking gate passes.
3. **A loss is excluded.** Added here, because point 2 alone would claim too
   much (below). The loss of a pair is 1 when the control succeeds and the
   candidate fails, -1 for the reverse, 0 otherwise. The one-sided 95% upper
   bound of its mean over the three models has to be under 0.10, over 170 pairs
   or more. With fewer pairs it claims nothing. An unclean candidate repetition
   is a failure; a pair without a clean control is left out.

The margin of 10 points was accepted before any candidate run
([#420](https://github.com/lbframe/pandam-style/pull/420)).

## Spread observed in October

| Model         | Tasks | October success | Spread of log tokens in a task |
| ------------- | ----- | --------------- | ------------------------------ |
| claude-haiku  | 44    | 70.5%           | 0.315                          |
| claude-sonnet | 44    | 77.3%           | 0.193                          |
| gpt-sol       | 44    | 86.4%           | 0.168                          |

## Context: how often a reduction is shown

For a true fall of the stated size in every repetition.

| Model         | Repetitions | Pairs | Tokens -5% | Tokens -10% | Tokens -15% | Tokens -20% |
| ------------- | ----------- | ----- | ---------- | ----------- | ----------- | ----------- |
| claude-haiku  | 1           | 44    | 0.5%       | 5.5%        | 26.5%       | 60.5%       |
| claude-haiku  | 2           | 88    | 2.5%       | 19.0%       | 63.0%       | 92.5%       |
| claude-haiku  | 3           | 132   | 5.0%       | 32.0%       | 88.0%       | 99.0%       |
| claude-haiku  | 4           | 176   | 6.0%       | 58.5%       | 96.0%       | 100.0%      |
| claude-sonnet | 1           | 44    | 4.0%       | 26.5%       | 79.0%       | 97.5%       |
| claude-sonnet | 2           | 88    | 7.5%       | 68.5%       | 98.0%       | 100.0%      |
| claude-sonnet | 3           | 132   | 15.5%      | 88.0%       | 100.0%      | 100.0%      |
| claude-sonnet | 4           | 176   | 28.0%      | 97.0%       | 100.0%      | 100.0%      |
| gpt-sol       | 1           | 44    | 3.5%       | 39.5%       | 91.5%       | 99.5%       |
| gpt-sol       | 2           | 88    | 16.5%      | 84.0%       | 100.0%      | 100.0%      |
| gpt-sol       | 3           | 132   | 29.0%      | 98.5%       | 100.0%      | 100.0%      |
| gpt-sol       | 4           | 176   | 44.0%      | 99.5%       | 100.0%      | 100.0%      |

## Success: how often a loss is excluded

The column "shows" is for a candidate that did not change. "False claim" is for
one that lost exactly the margin; it should stay near 5%. The success of a task
is taken as `(k + 1/2) / 4`, because three repetitions never prove that a task
always succeeds.

| Success over     | Repetitions | Pairs | Shows a loss under 5 points | (false claim) | Under 10 points | (false claim) |
| ---------------- | ----------- | ----- | --------------------------- | ------------- | --------------- | ------------- |
| claude-haiku     | 1           | 44    | 15.8%                       | 5.7%          | 32.2%           | 5.3%          |
| claude-haiku     | 2           | 88    | 20.9%                       | 5.3%          | 51.1%           | 5.1%          |
| claude-haiku     | 3           | 132   | 25.7%                       | 4.5%          | 65.6%           | 4.9%          |
| claude-haiku     | 4           | 176   | 32.3%                       | 4.6%          | 77.2%           | 4.5%          |
| claude-sonnet    | 1           | 44    | 16.2%                       | 5.8%          | 35.5%           | 5.1%          |
| claude-sonnet    | 2           | 88    | 23.2%                       | 5.9%          | 55.6%           | 6.3%          |
| claude-sonnet    | 3           | 132   | 29.9%                       | 5.5%          | 72.6%           | 5.0%          |
| claude-sonnet    | 4           | 176   | 35.0%                       | 5.1%          | 82.3%           | 5.3%          |
| gpt-sol          | 1           | 44    | 18.9%                       | 5.9%          | 40.7%           | 5.3%          |
| gpt-sol          | 2           | 88    | 25.5%                       | 5.0%          | 61.9%           | 5.1%          |
| gpt-sol          | 3           | 132   | 32.3%                       | 5.7%          | 76.8%           | 5.4%          |
| gpt-sol          | 4           | 176   | 41.6%                       | 5.1%          | 87.6%           | 5.4%          |
| all three models | 1           | 132   | 29.8%                       | 4.8%          | 70.0%           | 4.9%          |
| all three models | 2           | 264   | 46.4%                       | 5.7%          | 92.8%           | 5.6%          |
| all three models | 3           | 396   | 59.3%                       | 5.3%          | 98.3%           | 4.9%          |
| all three models | 4           | 528   | 70.8%                       | 4.8%          | 99.8%           | 4.7%          |

Pairs for an answer in 80% of the runs. In brackets, with the variance that
October observed, which takes a task with 3 or 0 successes as certain:

| Success over     | Pairs for 5 points | Pairs for 10 points |
| ---------------- | ------------------ | ------------------- |
| claude-haiku     | 794 (675)          | 199 (169)           |
| claude-sonnet    | 668 (338)          | 167 (85)            |
| gpt-sol          | 570 (75)           | 143 (19)            |
| all three models | 677 (363)          | 170 (91)            |

## Why a pass of the success gates does not answer

The gates block a regression that is proven at `0.05 / 27`. For smaller ones
they stay silent. This is how often they block a true loss:

| Gate                | Model         | Repetitions | Pairs | Blocks at -10 points | Blocks at -20 points | Blocks at -30 points |
| ------------------- | ------------- | ----------- | ----- | -------------------- | -------------------- | -------------------- |
| success.application | claude-haiku  | 2           | 50    | 2.8%                 | 20.0%                | 54.8%                |
| success.application | claude-haiku  | 3           | 75    | 3.6%                 | 33.6%                | 85.6%                |
| success.application | claude-haiku  | 4           | 100   | 5.6%                 | 57.2%                | 95.2%                |
| success.diagnosis   | claude-haiku  | 2           | 24    | 0.4%                 | 3.2%                 | 12.8%                |
| success.diagnosis   | claude-haiku  | 3           | 36    | 2.0%                 | 9.6%                 | 39.6%                |
| success.diagnosis   | claude-haiku  | 4           | 48    | 1.6%                 | 17.6%                | 58.8%                |
| success.report      | claude-haiku  | 2           | 14    | 0.0%                 | 0.0%                 | 4.0%                 |
| success.report      | claude-haiku  | 3           | 21    | 0.0%                 | 2.0%                 | 11.2%                |
| success.report      | claude-haiku  | 4           | 28    | 1.6%                 | 11.2%                | 32.4%                |
| success.application | claude-sonnet | 2           | 50    | 1.2%                 | 17.6%                | 55.6%                |
| success.application | claude-sonnet | 3           | 75    | 6.8%                 | 46.0%                | 89.2%                |
| success.application | claude-sonnet | 4           | 100   | 12.0%                | 66.8%                | 96.0%                |
| success.diagnosis   | claude-sonnet | 2           | 24    | 0.8%                 | 4.0%                 | 14.4%                |
| success.diagnosis   | claude-sonnet | 3           | 36    | 0.8%                 | 11.6%                | 38.4%                |
| success.diagnosis   | claude-sonnet | 4           | 48    | 1.2%                 | 23.6%                | 60.4%                |
| success.report      | claude-sonnet | 2           | 14    | 0.0%                 | 1.2%                 | 5.2%                 |
| success.report      | claude-sonnet | 3           | 21    | 0.8%                 | 4.4%                 | 15.6%                |
| success.report      | claude-sonnet | 4           | 28    | 1.2%                 | 8.4%                 | 26.4%                |
| success.application | gpt-sol       | 2           | 50    | 3.6%                 | 25.6%                | 64.0%                |
| success.application | gpt-sol       | 3           | 75    | 4.0%                 | 37.6%                | 86.8%                |
| success.application | gpt-sol       | 4           | 100   | 10.0%                | 66.0%                | 97.6%                |
| success.diagnosis   | gpt-sol       | 2           | 24    | 0.4%                 | 7.6%                 | 21.2%                |
| success.diagnosis   | gpt-sol       | 3           | 36    | 1.2%                 | 15.2%                | 45.2%                |
| success.diagnosis   | gpt-sol       | 4           | 48    | 1.2%                 | 22.0%                | 60.8%                |
| success.report      | gpt-sol       | 2           | 14    | 0.0%                 | 0.8%                 | 3.2%                 |
| success.report      | gpt-sol       | 3           | 21    | 0.8%                 | 5.2%                 | 13.2%                |
| success.report      | gpt-sol       | 4           | 28    | 1.2%                 | 4.4%                 | 22.0%                |

With the full matrix, a loss of 10 points passes each of these gates in more
than 93% of the runs. "The success gates pass" is therefore not "success did not
fall".

## Cost

| Repetitions | Pairs | Attempts | Hours at the October rate |
| ----------- | ----- | -------- | ------------------------- |
| 1           | 132   | 264      | 3.2                       |
| 2           | 264   | 528      | 6.4                       |
| 3           | 396   | 792      | 9.6                       |
| 4           | 528   | 1056     | 12.8                      |

The rate is 43.5 seconds per attempt: 396 attempts in 4 h 46 min 53 s on 21
October 2026. Waits for memory, windows and quotas come on top.
