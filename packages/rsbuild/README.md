# @pandamstyle/rsbuild

Rsbuild adapter for the PandamStyle Project Service. Alpha 3 is qualified with
Rsbuild 2.2.11 and its Rspack host.

This package is **PandamStyle Alpha 3** (`0.1.0-alpha.3`); API and behavior may
evolve before a stable release. To install it, add `@pandamstyle/agent` at this
version, then follow `node_modules/@pandamstyle/agent/docs/agent-install.md`.

## Page loads in development

An accepted save loads the open page once, and a refused one does not load it.
The client of Rsbuild asks for that load after each compilation without an
error. The adapter asks only when that client does not, as when the server
environment alone was compiled again. `dev.hmr` stays off.

Three cases are not one load for one save:

- A save without a change loads the page once. Rspack gives each compilation a
  new hash, also for the same bytes, and the client compares only the hash.
- Rspack can report one save twice, and then the page loads twice.
- With a server environment, a save that comes while the page still loads can
  load it twice. The first document can be older than its scripts.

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
`pandamstyle: "agent-repair"` and the state of the files.

With `extend-design-system` beside these two, agents can also apply a checked
edit to the module that `definition` names. It has to be a path, inside the
project root. The grant holds for every local process that attaches.

It also accepts `run-checks`. Agents can then start the checks that
`agent.checks` declares, by ID, and read a closed verdict. The commands run as
the user of the server, and their evidence goes to `agent.onCheckEvidence` only.

`node_modules/@pandamstyle/agent/docs/reference/compiler-api.md` has the rules
of each grant.

Preview has no owner. A normal stop or completed build withdraws the owner
before releasing the output lease. A new host session issues a new identity. On
Linux, choose a private runtime directory outside the project, compiler output,
Rsbuild outputs, and configured watch trees. If the bridge cannot start,
compilation continues and the adapter logs a JSON warning with
`pandamstyle: "agent-bridge"`, `started: false`, and a reason. Bridge cleanup
faults use `closed: false` and `reason: "bridge-close-fault"`.
