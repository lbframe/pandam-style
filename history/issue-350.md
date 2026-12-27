# Issue #350: [AG-13.3] Close the review follow-ups of the packed Vite surface check

State: CLOSED. Labels: -. Opened 2026-12-25T21:07:03Z, closed 2026-12-26T22:52:14Z.

Follow-ups of the review of #346 (packed Vite surface check in CI).

- [ ] `tools/pms/packed-surface.js` finds the old overlay by its two names and one listener. An overlay with other names, drawn from `pandamstyle:revision` or from the CSS update handler, passes. `tools/README.md` says that the check fails when an overlay is present: state this limit there, or observe what the client draws.
- [ ] `tools/pms/package-qualification.js`: no committed test rejects the removal of the checks on the archive and on the installed files, nor a `clientOverlayMarker` fixed to `false`. Altering the real files by hand was refused.
- [ ] `tools/pms/packed-surface-conformance.mjs` accepts a report whose archive digest is edited in both places, or whose client digest is edited: only format and agreement are checked. Recompute them from the packed files, or say in the result that they are declared by the producer.

Refs #33, #34

🤖 Generated with [Claude Code](https://claude.com/claude-code)

