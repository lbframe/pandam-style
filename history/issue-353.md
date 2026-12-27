# Issue #353: [AG-08.1, AG-10.1, AG-11.1] Close the review follow-ups of the audit plan, extension requests and kept ticket

State: OPEN. Labels: -. Opened 2026-12-25T21:40:57Z, closed -.

Follow-ups of the reviews of #347 (`audit.plan`) and #348 (`extend.request`, `extend.propose`, kept publication ticket). None blocked the merge.

**`audit.plan` (#30)**
- [ ] `schemas.js`: the list of audit steps is kept by hand. A new implemented audit operation is left out and reported as unsupported; only the parity of the types fails. Derive it from the registry or fail on the difference.
- [ ] `handlers/discover.js`: for a project directory that cannot be read, `discover` and `audit.plan` list the 24 known configuration names, existing or not. Say that the directory could not be read.
- [ ] `docs/architecture/ag-11.1-audit-plan.md`: say that an empty step name and one over 64 bytes are refused.
- [ ] Catalogue: the entry of the operation does not pin `handlers/discover.js`, its implementation.

**Extension requests (#26)**
- [ ] `handlers/extension.js`: targets that cannot exist get `ready` (`nocategory`, a name with a leading space, `__proto__`, the group `spacing`), and so does a concept made of a zero-width character. Apply the naming rules of the definition before answering. Needed before `extend.apply`.

**Publication ticket (#29)**
- [ ] After an edit on disk that nobody declared with `applyChanges`, a second `validate()` keeps the ticket, and the commit publishes the generation of the declared bytes. Before #348 the ticket was refused, but a new ticket published the same bytes. Decide if a commit must detect the undeclared edit, and document the answer.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

