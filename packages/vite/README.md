# @pandamstyle/vite

Vite adapter for the PandamStyle Project Service. Alpha 1 is qualified with
Vite 8.3.1 using Rolldown.

This package is **PandamStyle Alpha 1** (`0.1.0-alpha.1`); API and behavior may
evolve before a stable release. Ask your coding agent to install PandamStyle
using the [canonical install contract](https://github.com/lbframe/pandam-style/blob/main/docs/agent-install.md).
For the product overview, see the [PandamStyle README](https://github.com/lbframe/pandam-style/blob/main/README.md).

## Agent access

The plugin serves its Project Service to local agents during dev and production
builds, with the `consult` grant. Set `agent: false` to disable it, or list the
grants in `agent: { grants: [...] }`: `materialize-audit` allows coverage audit
writes. A development server also accepts `simulate`, and `mutate-sources`
together with it. Agents can then apply a repair that the compiler checked. The
server validates the new revision and publishes it like any saved file. If an
earlier server stopped during such a write, the plugin logs a JSON warning with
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
