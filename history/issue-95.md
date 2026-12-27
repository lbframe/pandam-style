# Issue #95: [CE follow-up] Pin and record the CI browser identity in qualification evidence

State: CLOSED. Labels: core-evolution. Opened 2026-10-18T22:54:23Z, closed 2026-10-20T00:42:47Z.

Follow-up from CE-00.4 (#43, #91).

Since #91, CI runs the semantic oracle and the Next qualification with the runner's Google Chrome (`PMS_CHROMIUM=/opt/google/chrome/chrome`). Its version moves with the runner image; the last observed version was 155.0.8059.39.

- Record the executable path and the browser version in each semantic-oracle report. Today only the Next reports carry it.
- Keep more than the last 1200 characters of browser stderr in the reports.
- Unify the default browser across the tooling, and document `PMS_CHROMIUM` in `tools/README.md`.
- Pin the CI browser binary, or fail on an unexpected version. Coordinate with #94 (archived Chromium engine) and CE-13.4 (#81).

Parent epic: #39.
