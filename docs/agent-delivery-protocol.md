# Agent delivery and review protocol

This document defines how contributing agents deliver and review repository
work. It is a **contribution process**: it is not a PandamStyle API, a product
behavior or a shipped capability. It applies to every delegated implementation
task and every independent review in this repository, across initiatives.

It was adopted on 2026-10-18 by the core-evolution (#39) and agentic
optimizations (#4) orchestrators, after review loops of 7 rounds (CE-00.2), 5
rounds (AG-00.1) and 3 rounds (CE-00.1). Those loops came from scope added
during fix rounds, unvetted mechanisms prescribed in briefs, expectations
inferred instead of observed, fixes that closed one instance instead of the
class, and the absence of a severity and exit contract.

## Implementation

1. **No scope added during fix rounds.** A tool, checker or capability that is
   not required by the issue's acceptance criteria becomes a follow-up issue.
   It is never added as part of a fix.
2. **Design note before implementation** when the task has a privacy, security
   or adversarial-oracle surface. The note covers the threat model, the
   invariants that hold by construction and exactly what is published. It gets
   a short review before code is written. A brief never prescribes a concrete
   mechanism without checking it against that threat model.
3. **Execute, don't infer.** No expectation, baseline or claimed diagnostic is
   committed unless it was observed by running it. A claim made only by reading
   source must be labeled unverified.

   This rule never requires decrypting a sealed dataset, such as the AG
   held-out set. For sealed data, observation goes through digests, manifests
   and checks that need no passphrase. Decryption stays limited to the uses
   listed in that dataset's access policy.
4. **Self-review before handoff.** For each acceptance criterion and
   invariant, the implementer enumerates the failure classes that could make
   the delivery wrong. Each class is covered by class-level tests or mutations,
   not only by the reproduction that revealed it.

**Five answers before a review.** The description of the pull request answers
each line with evidence (a command, a path or `file:line`), `not done` or
`not applicable`:
- the change itself ran, with the changed tests and the tests of the modules
  that it touches, those outside the CI included;
- each added test fails when the fault that it is for is introduced;
- for anything replaced or removed, a quoted search lists what is left, stored
  data included, with the reason for each leftover;
- the documents, state files and version files that the change touches are
  named, and the sentences that it makes false elsewhere are corrected;
- what was not run or not checked.

This is an instruction to the author, not a CI check. The reviewer does not
redo the list. A missing or false answer blocks only when it hides a real
fault. Rules 3 and 4 still apply.

## Review

An independent review is required when a change touches a path of
[`.github/guarded-paths.json`](../.github/guarded-paths.json): agent access and
rights, writes to project sources, publication, private data, CI and packages.
`node tools/policy/delivery-lane.mjs` prints `guarded` for such a change and
names the paths. Any other change prints `fast`: it needs the same checks and no
review. Decided by the project owner on 2026-12-26. A new file that does one of
these things is added to the list by the change that creates it.

5. **Review contract.** Decided by the project owner on 2026-12-26.
   - The reviewer judges against the issue's acceptance criteria and
     constraints, and demonstrates each finding with a command or a cited line.
   - Each finding has two scores from 1 to 10: frequency, how often it would
     really happen, and severity, how bad it is when it happens. The report
     states both and their product.
   - `block` needs all three: the defect is demonstrated, this change introduces
     it, and the product is 5 or more.
   - Every other finding is an issue, and this change leaves that code as it is.
   - A severity of 8 or more (privacy, security, data loss, money, production)
     always reaches 5, even when it is rare. When this change did not introduce
     the defect, it gets its own issue and its own fix, and that fix is always
     made.
   - Neither the reviewer nor the author works on rare or future cases that
     nobody asked about.
   - For a blocking finding, the reviewer names its class and lists the other
     instances found.
6. **Round limit.** At most two reviews.
   - The first review is full.
   - The second one answers "fixed" or "not fixed" for each blocking finding,
     and says what the fixes broke. Such a break blocks when it meets rule 5.
     Any other new observation becomes an issue and never blocks.
   - There is no third review, and another reviewer or model does not reset the
     count. A finding that is still not fixed is corrected by the author and
     checked by the orchestrator, or the pull request is parked with the reason.
   - A blocking finding that stays uncorrected can be accepted as a residual
     risk only by the user. Below severity 8, an orchestrator the user has
     explicitly delegated that decision to can accept it too.
7. **Fixes close the class.** A fix is accepted when it closes the class of
   failure, with class-level tests, not only the reproduction. An instance whose
   own product is below 5 does not extend the fix.
8. **Merge a tested head.** The merged head contains the current `main`, and its
   checks passed on that exact commit. A skipped check is not a pass. A merge of
   `main` without a conflict (`git show --remerge-diff` prints nothing) keeps the
   review. The orchestrator checks a resolution of code by hand, which is new
   code. Refreshed evidence hashes of the catalogue are not.

## Publication

9. **Local leak scan before the first push.** Any branch containing data
   derived from a private or sealed source is scanned locally before its first
   push. Pushing a branch to this public repository publishes its commits;
   deleting the branch afterwards does not make them unreachable by SHA.
   Existing guards include the CE-00.2 publication gate
   (`tools/coverage/publication.mjs`) and the AG held-out guard
   (`node benchmarks/agentic/bin/pms-agentic.mjs heldout guard`).

## Reviewer briefs

When briefing reviewers on adversarial oracles or checks, describe the review
in terms of scoring correctness: false acceptances and false rejections.
Avoid sandbox-escape wording, which has triggered provider safety filters on
otherwise legitimate review tasks.
