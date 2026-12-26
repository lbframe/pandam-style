Repository lbframe/pandam-style, one small task on your pull request #420: correct the one finding of its second and last review.

START
Branch `claude/35-candidate-runner`, head 0958898ac069f7ab335f8448da1ea34a6650ae38. This message comes from the coordinator who wrote your first brief: it allows more pushes to your own branch. If the branch on GitHub has another head, stop and say so. Do not merge `main`, no rebase, no force push.
The review confirmed your four corrections, with 6 of 6 mutations rejected. There is no third review: you correct, the coordinator reads the correction.

THE FINDING (blocks, reproduced with fake CLIs for `unclassified` and for `evidence-bound`)
`benchmarks/agentic/runner/src/matrix.mjs:315` and `:325`, with `benchmarks/agentic/baseline/gates.v2.mjs:360` and `:392`. The first arm of a pair loses an attempt without a record. After the resume, its next attempt ends with a record that is not retried. `finalInvalid` asks for `crashed === 0`, so the state still says "can still run", but `run()` has returned and the second arm has run. The verdict asks for a resume. The resume starts attempt 3 of the first arm, after the second arm, and every later check says "the frozen order was not followed". The run can never end.

WANTED
1. In a qualification, `run()`, `historyState`/`canStillRun`, `pending` and the verdict agree on whether a repetition is over. A repetition whose last attempt left an invalid record without a retry is final, whatever was lost before it. An attempt lost after that record is another case: say what happens there and test it. Version 1 keeps its behaviour and its records.
2. The class: the second arm of a pair never starts while the first arm can still run. Hold this in `qualification/pairs.mjs` itself, so that another reason to return early cannot break the order again. Check that a resume still ends every such pair.
3. Enumerate the short histories instead of picking cases. For each arm, every sequence of up to 3 attempts over: no record, valid, invalid with retry, invalid without retry, quota refusal, cancelled. A test drives the real loop with fake CLIs, or the real state functions where the loop would take too long, with a resume wherever the run stops. Each run ends in a verdict or in a named refusal that is not a request to resume, after a bounded number of resumes, and no pair breaks the frozen order. No fault gives the candidate a better outcome.
4. If POLICY.v2.md section 5 or GUIDE.md say something else than the code after this, correct them.

STATUS LINES, same push
The coordinator accepted the margin before any run (comment on #420).
- `PLAN-20.md`: "The margin of 10 points is a proposal. It has to be accepted or changed before the run." becomes: the margin of 10 points was accepted before any candidate run (#420). Change the heading "Proposal" if it then says something false.
- `POLICY.v2.md`: the status "proposed" becomes accepted after two independent reviews of #420, and no candidate result has been observed. Do not write that a review approved the last correction: the coordinator read it.
- `benchmarks/agentic/README.md:24`: "Proposed (#35)" follows.
Read what `policy-v2.test.mjs` expects of these files first.

LIMITS
No other scope. `POLICY.md`, its gates and its records stay byte for byte. No test dropped or loosened, no threshold, seed or margin changed.

CHECKS
Each new test fails on 0958898a or with the fault put back. `yarn bench:agentic:runner:test`, the suites `policy-v2`, `baseline-gates`, `baseline-stats`, `corpus`, `isolation`; `yarn bench:agentic:validate`; eslint and prettier on the touched files; `agentdoc validate`, `compile`, `check --strict --require-clean`. Independent suites at the same time when the machine has the room.

RULES
The rules of your first brief still hold: public repository, no provider call, no held-out data, commit trailer. If auto mode denies an action, do not do it another way: say it in the first line of your report. Write a result only after the command that gave it.

HANDOVER
Push the branch once, as a fast-forward, and check that `git ls-remote` gives your head. Do not touch the state or the text of the pull request, and comment nowhere. Push nothing after your report. Last message, in English, under 1500 characters: `CLOUD RESULT fix-420b`, denials or `no denial`, head commit, the correction and the guard with the tests that hold them, how many histories the enumeration covers and what else it found, checks with counts, what was not run.
