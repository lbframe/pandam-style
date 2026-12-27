# Issue #214: Clarify compiler manifest discovery for ambiguous installations

State: OPEN. Labels: -. Opened 2026-12-06T03:11:55Z, closed -.

Follow-up from the independent PASS review of #188 (F3, 1 × 4 = 4). Existing discover treats a package directory without a manifest, a broken link, or a PnP installation as absent in the reported cases. Pin the intended distinction among absent, unresolved and unreadable using representative fixtures, preserving fail-closed behavior when a manifest is present but unreadable.
