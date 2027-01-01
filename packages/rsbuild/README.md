# @pandamstyle/rsbuild

Rsbuild adapter for the PandamStyle Project Service. Alpha 3 is qualified with
Rsbuild 2.2.11 and its Rspack host.

This package is **PandamStyle Alpha 3** (`0.1.0-alpha.3`); API and behavior may
evolve before a stable release. To install it, add `@pandamstyle/agent` at this
version, then follow `node_modules/@pandamstyle/agent/docs/agent-install.md`.

## Page loads in development

A refused save does not load the page. `dev.hmr` stays off. An accepted save
loads it:

- **Once with one environment.** The client of Rsbuild asks for that load after
  each compilation without an error.
- **Twice with several environments**, such as a browser and a server. The
  document can be older than its scripts when it was asked for before the save,
  and nothing public tells which page has such a document. So the adapter loads
  every open page again, about 100 ms after the publication.

There is one more load in these cases:

- With several environments, a page connects in the five seconds after the load
  of the adapter, and that load did not take it away: a page that was reloaded
  by hand or opened, or whose document takes longer than about 100 ms. All the
  open pages are then loaded once more.
- A publication fails after the compilation. The save is compiled again.
- Rspack reports one save twice.

A save without a change loads the page once: Rspack gives each compilation a new
hash, also for the same bytes, and the client compares only the hash.

With several environments, a page can still keep an old document when the server
takes more than five seconds for it, or when another page was closed in these
five seconds. The next save or a reload by hand shows the new one.

With one environment, a page can keep an old stylesheet beside the new script: a
save compiled between the two requests of a page that was loading. It was seen
with a script request 40 ms or more after the one of the stylesheet, as on a slow
connection to the development server. The next save or a reload by hand repairs it.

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
