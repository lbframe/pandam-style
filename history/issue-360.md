# Issue #360: AG-09.1: follow-ups of the shared-definition impact review

State: OPEN. Labels: -. Opened 2026-12-25T23:11:27Z, closed -.

Found by the independent reviews of #351. None blocked the merge.

- [ ] `padding: '3px'` in a project without a public spacing token gets no cause in `css.capabilities`. The answer needs a new contract value.
- [ ] Stylesheet classes that no module or page carries can be attributed to a private definition.
- [ ] For a refused revision, which publishes no files, the rows of `css.capabilities` still show a feature such as `function:oklch` that comes from a private value, while `check` does not. The origin is not named. Expected: both answers agree for a refused revision.
- [ ] The theme record lists overrides that differ from the base value, which was already the case on `main` (see #318 and #331).
- [ ] 2 × 2: `describe` and `entityDigest` show whether a private theme override equals the base value. Serve only `declaredOverrides`.
- [ ] 2 × 2: no answer says which local declaration wins.
- [ ] 3 × 1: conditions and property domains are not followed by the impact graph.

Refs #27

🤖 Generated with [Claude Code](https://claude.com/claude-code)

