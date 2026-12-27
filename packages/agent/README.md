# PandamStyle for agents

This package has what an agent needs to work with PandamStyle: the instructions,
the machine description of each operation, a command line client and an MCP
server. All of it is of the version of `@pandamstyle/compiler` that this package
pins. Every page is packed, so nothing here sends you to another version.

**To build or change a component, read [agent-use](docs/agent-use.md).** That page is
enough. For any other task, start with the [skill](skills/pandamstyle/SKILL.md). It
routes the task to one guide and to one workflow record. Do not read the other
guides.

## What is here

| File | Content |
| --- | --- |
| [skills/pandamstyle/SKILL.md](skills/pandamstyle/SKILL.md) | The entry point of the other tasks |
| [docs/agent-use.md](docs/agent-use.md) | The one page to build or change a component |
| `docs/agent-*.md` | One guide for each other intent. The skill names the right one |
| [docs/reference](docs/reference/README.md) | The CLI, the format of the definition and the operations |
| [reference/operations.json](reference/operations.json) | Each operation with its schemas, grants, effects and failures, and each workflow. About 1 MB: [select one record](docs/reference/agent-cli.md#selecting-a-record) |
| [reference/alpha1-reference.json](reference/alpha1-reference.json) | The reference cells of a [quick estimate](docs/agent-benchmark.md#quick--estimate-mode) |

## Command line client

```sh
node_modules/.bin/pandamstyle-agent discover --input '{"include":["versions"]}'
node_modules/.bin/pandamstyle-agent check --rev session
```

The first word is an operation. The [CLI reference](docs/reference/agent-cli.md)
has the options, the owner modes, the envelope and the exit statuses. The server
of the project gives the grants, and gives them to every client. To keep them
from an agent that writes pages, give that agent an MCP server without
`--grant`.

## MCP server

`pandamstyle-agent-mcp` serves the implemented operations as MCP tools over
stdio, its only transport. It opens no network listener. The
[server reference](docs/reference/compiler-api.md#agent-mcp-server) defines its
launch options, answers, logs and limits.

```json mcp-servers
{
  "mcpServers": {
    "pandamstyle": {
      "command": "node_modules/.bin/pandamstyle-agent-mcp",
      "args": ["--project", "."]
    }
  }
}
```

The launch options fix the project, the owner mode and the grants. No request
changes them. The default is `--owner attach` with the `consult` grant, which
needs a live owner for the operations bound to a session.

`lib/mcp-sdk.js` bundles `@modelcontextprotocol/sdk` 1.32.2 and the packages it
loads, at the versions of this repository's `yarn.lock`. Their licences are in
`lib/mcp-sdk.LICENSES.txt`. An installation resolves no MCP package, so an audit
of the dependency tree does not report on them, and a fix needs a new release of
this package.
