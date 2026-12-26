# @pandamstyle/rsbuild

Rsbuild adapter for the PandamStyle Project Service. Alpha 1 is qualified with
Rsbuild 2.2.11 and its Rspack host.

This package is **PandamStyle Alpha 1** (`0.1.0-alpha.1`); API and behavior may
evolve before a stable release. Ask your coding agent to install PandamStyle
using the
[canonical install contract](https://github.com/lbframe/pandam-style/blob/main/docs/agent-install.md).
For the product overview, see the
[PandamStyle README](https://github.com/lbframe/pandam-style/blob/main/README.md).

## Agent access

The plugin advertises its initialized Project Service through the compiler's
local owner bridge during dev and production compilation. Agents attach with
`session.attach` and use the revision issued by that session. The default grant
is `consult`. Set `agent: false` to disable registration, or set
`agent: { grants: ['consult', 'materialize-audit'] }` to allow agents to write
coverage audit artifacts. The host retains control of publication.

A development server also accepts `simulate`, and `mutate-sources` together with
it. Agents can then apply a repair that the compiler checked. The server
validates the new revision and publishes it like any saved file. If an earlier
server stopped during such a write, the adapter logs a JSON warning with
`pandamstyle: "agent-repair"` and the state of the files. See
[applying a repair](https://github.com/lbframe/pandam-style/blob/main/docs/reference/compiler-api.md#applying-a-repair).

With `extend-design-system` beside these two, agents can also apply a checked
edit to the module that `definition` names. It has to be a path, inside the
project root. The grant holds for every local process that attaches. See
[extending the design system](https://github.com/lbframe/pandam-style/blob/main/docs/reference/compiler-api.md#extending-the-design-system).

It also accepts `run-checks`. Agents can then start the checks that `agent.checks`
declares, by ID, and read a closed verdict. The commands run as the user of the
server, and their evidence goes to `agent.onCheckEvidence` only. See
[running a declared check](https://github.com/lbframe/pandam-style/blob/main/docs/reference/compiler-api.md#running-a-declared-check).

Preview has no owner. A normal stop or completed build withdraws the owner
before releasing the output lease. A new host session issues a new identity. On
Linux, choose a private runtime directory outside the project, compiler output,
Rsbuild outputs, and configured watch trees. If the bridge cannot start,
compilation continues and the adapter logs a JSON warning with
`pandamstyle: "agent-bridge"`, `started: false`, and a reason. Bridge cleanup
faults use `closed: false` and `reason: "bridge-close-fault"`.
