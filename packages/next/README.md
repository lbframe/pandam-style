# @pandamstyle/next

Next.js adapter for the PandamStyle Project Service. Alpha 1 is qualified with
Next.js 16.3.8 on webpack for development and production, and for semantic
development with Turbopack.

On Linux with procfs anchoring, the supervised Turbopack commands expose the
owner's session over the authenticated agent bridge. The default grant is
`consult`. On macOS, the owner can still take the OS output lease and the
bridge reports `anchoring-unavailable`. Set `agent: false`
in `withPandamStyle` to disable the bridge. In semantic development, the agent
can consult the current compiler revision while the supervisor publishes valid
edits. In a strict build the agent can consult the prepared revision while the
supervisor waits for Next's public completion and successful exit to publish.
When the command completes normally, its bridge closes. A later owner requires
a fresh attach and revision.

This package is **PandamStyle Alpha 1** (`0.1.0-alpha.1`); API and behavior may
evolve before a stable release. Ask your coding agent to install PandamStyle
using the [canonical install contract](https://github.com/lbframe/pandam-style/blob/main/docs/agent-install.md).
For the product overview, see the [PandamStyle README](https://github.com/lbframe/pandam-style/blob/main/README.md).
