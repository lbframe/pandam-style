# Issue #96: [CE follow-up] Retain evidence/native as a CI artifact and tidy the CE-00.4 record

State: CLOSED. Labels: core-evolution. Opened 2026-10-18T22:54:24Z, closed 2026-10-20T00:42:47Z.

Follow-up from CE-00.4 (#43, #91).

- Upload `evidence/native/` from the `pandamstyle` job as a CI artifact. Today only the step summary reaches the job log, so diagnosing a failure required a temporary job.
- In `docs/research/core-evolution-ci-repair.md`, around lines 148–149, name exactly which oracle-report fields were compared: IDs, dispositions and match results. Separate them from the variable provenance fields (publication digests, session IDs), which legitimately differ between runs.
- Optional: translate the inherited French comments, then remove their `typos.toml` exceptions. `policy/properties.js` is digest-pinned, so this needs an AgentDoc re-review.

Parent epic: #39.
