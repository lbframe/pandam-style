# Issue #312: [AG-02.5] Clarify how to follow owner-present after a direct session.open

State: CLOSED. Labels: -. Opened 2026-12-14T06:49:16Z, closed 2026-12-14T08:59:53Z.

Follow-up to #311 and #17. The [replay guidance in §5.1](https://github.com/lbframe/pandam-style/blob/f246ae023e884d835c533281eeec759902383683/docs/architecture/ag-02.5-sdk-cli.md#L392-L399) and [row S21](https://github.com/lbframe/pandam-style/blob/f246ae023e884d835c533281eeec759902383683/docs/architecture/ag-02.5-sdk-cli.md#L871) can lead a CLI caller to retry `session.open` with `--owner attach`. The [owner-mode table in §5.5](https://github.com/lbframe/pandam-style/blob/f246ae023e884d835c533281eeec759902383683/docs/architecture/ag-02.5-sdk-cli.md#L671-L687) rejects that invocation before dispatch.

Clarify both passages so that a caller can distinguish two cases.

- After a direct `session.open`, replay the returned `session.attach` reference with its input unchanged, omitting `--owner` and `--session-input`. The attachment lasts for that invocation.
- When standalone opening was a step for a session-bound command such as `session.status`, the caller can run that command with `--owner attach` to use the live owner.

Check the wording against T1.7d, B9 and the 16 direct-open cases in #311. This is a documentation correction. Keep CLI behavior unchanged.
