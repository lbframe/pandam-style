# Issue #239: Classify unstructured atomic-engine CSS lowering exceptions

State: OPEN. Labels: -. Opened 2026-12-06T06:43:28Z, closed -.

Follow-up to #237 and #22. The author of #237 identified unstructured exceptions from the atomic engine outside the structured CSS policy refusals covered by that PR.

Frequency 2/10 × severity 3/10 = **6/100** (author estimate). Independent reproduction and prevalence are unverified.

Capture a minimized representative fixture and establish whether the same structured rule/field projection can classify it without changing compiler verdicts or including project paths, source text or CSS values in consult diagnostics. Keep the existing fallback where attribution is ambiguous.
