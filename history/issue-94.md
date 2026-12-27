# Issue #94: [CE follow-up] Run qualification harnesses against the archived Chromium engine

State: CLOSED. Labels: core-evolution. Opened 2026-10-18T22:22:51Z, closed 2026-10-22T00:02:08Z.

Follow-up from CE-00.3 (#42), outside its acceptance criteria.

By default, the Alpha 1 qualification scripts launch whatever system browser is installed, and the CE-00.3 manifest records these as unpinned. Run the existing qualification harnesses against the archived Chromium 148 engine of the `alpha1` epoch store (via `PMS_CHROMIUM`), so that browser evidence is bound to a pinned engine. Then record the identity in the evidence.

Related: CE-13.4 (#81), browser qualification. Parent epic: #39.
