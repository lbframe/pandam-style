# Agent CLI reference

`pandamstyle-agent` runs one operation of the compiler and prints one JSON line,
the envelope. It is a binary of `@pandamstyle/agent`. Run it from the project
root as `node_modules/.bin/pandamstyle-agent`. If a workspace package has no such
file, use the one of the workspace root, such as
`../../node_modules/.bin/pandamstyle-agent`, and with Yarn Plug'n'Play, which has
no such folder, use `yarn pandamstyle-agent`.

## Selecting a record

[operations.json](../../packages/agent/reference/operations.json) describes
every implemented operation and every workflow of the installed version. It has
more than a megabyte. Read one record of it.

One workflow other than the build of a component, for which
[agent-use](../agent-use.md) is enough, with its sequence, grants, writes, success evidence and failures:

```sh
node -p 'JSON.stringify(JSON.parse(fs.readFileSync(
  "node_modules/@pandamstyle/agent/reference/operations.json",
)).workflows.find(({ name }) => name === "repair"))'
```

One operation, with its input and output schemas, grants, effects and failures:

```sh
node_modules/.bin/pandamstyle-agent protocol.operations --view detail \
  --owner none --input '{"names":["repair.propose"]}'
```

## Placeholders and marks

A value such as `<from repair.simulate>` is a placeholder: replace it, with its
angle brackets. An example whose fence says `fragment` is a part of a page, of a
definition or of a host configuration, and does not compile alone. Every page
example uses the definition of the
[definition format](definition-format.md#definition-shape).

## Options

| Option | Value | Meaning |
| --- | --- | --- |
| `--input` | JSON, or `-` | The operation input. `-` reads it from standard input |
| `--project` | directory | The project. Default: the working directory |
| `--owner` | `none`, `attach`, `standalone` | See [owner modes](#owner-modes) |
| `--rev` | `session` | Sets `rev` of the input to the current revision of the owner. A standalone command without `--grant` does it for an input that needs `rev` and has none |
| `--session-input` | JSON object | The input of `session.attach` or `session.open`, for the owner step. A standalone owner without it uses the host configuration |
| `--check` | none | For the audit operations with an explicit owner: validates the revision first |
| `--grant` | grant, repeatable | `mutate-sources` for `install.apply`, or `materialize-audit` and `publish` with a standalone owner |
| `--view` | `compact`, `detail` | The amount of detail. Default: `compact` |
| `--max-response-bytes` | integer | The bound of the answer |
| `--request-id` | string | Comes back in the envelope |
| `--deadline-ms` | integer | The longest wait for the answer of an attached owner |

There is no other option. The request has at most 65,536 bytes, and one string
of it at most 4,096.

`--rev session` is a new revision at each call. To act on what you read, send
the `identities.revision` of that answer as `rev`: the owner refuses it when the
project moved on.

## Owner modes

An operation that reads or changes a project needs an owner, the process that
holds its compiler session.

- `standalone` opens a session for this one command, and needs no server:

  ```sh
  node_modules/.bin/pandamstyle-agent check --owner standalone
  ```

  Run it in the directory of the host configuration, or name that directory with
  `--project`. The installed PandamStyle adapter reads the Vite, Rsbuild or Next
  configuration with the loader of the host, as the development command does. The
  definition, the roots and the output directory are those of the host. This runs
  the configuration file and the definition of the project. It starts no server
  and no build, and runs no hook of a plugin. It does not see a root directory
  that the command line of the host, or a hook of another Vite plugin, changes.

  | Refusal | What to do |
  | --- | --- |
  | `host-config-absent` | No configuration in the directory uses PandamStyle. Name another directory, or pass a session module |
  | `host-config-ambiguous` | The configuration names several projects. Pass a session module for one of them |
  | `host-config-unusable` | The configuration throws, or its definition or roots cannot be used. Correct it, or pass a session module |
  | `config-is-definition` | `--session-input` names a definition. Leave the option out, or pass a session module |
  | `owner-present` | A server runs. Run the command of the message, which asks that server. It has `--project` when the root directory of the host is below this one |
  | `output-owned` | Another process holds the output directory. Wait for its end |

  A session module names the project itself, with paths relative to its own
  directory. `--session-input` then replaces the host configuration:

  ```js
  export default {
    definition: './design.pandamstyle.config.mjs',
    roots: ['./src'],
  };
  ```

  ```sh
  node_modules/.bin/pandamstyle-agent check --owner standalone \
    --session-input '{"config":"<module path>","mode":"standalone"}'
  ```

  This mode has the grants `consult` and, with `--grant`, `materialize-audit` and
  `publish`. Its revision ends with the command.

- `attach` is the default for these operations. The owner is the running
  development server or build. Its host configuration gives the grants, and no
  option adds one. The answer `owner-required` with the reason `owner-absent`
  means that no server is registered for the project directory or for one above
  it, and nothing was started. A server can still run for a root directory below,
  which this mode does not look for, or with its agent access off. Run the same
  command with `--owner standalone`: it answers, or its refusal `owner-present`
  says how to ask that server.

- `none` is the only mode of `discover`, `audit.plan`, `install.plan`,
  `install.apply`, `session.attach` and `session.close`, which run in the
  command itself.

## Read the vocabulary

The definition, the module that the host configuration names, has the whole
vocabulary with the token values and the styles of the recipes.

- Up to about 7 kB, read it: it costs less than one `context`.
- Above, ask. An answer of `context` stays near 7.5 kB, for a definition of 1.5 kB
  as for one of 53 kB. With a name in hand, use `query` to find entries and
  `describe` to get one whole: most answers have 2 to 5 kB.

These commands need no server and write no file:

```sh
node_modules/.bin/pandamstyle-agent context --owner standalone \
  --input '{"task":{"objective":{"intent":"compose","text":"button colors spacing"}},"budget":{"bytes":16384}}'
node_modules/.bin/pandamstyle-agent query --owner standalone \
  --input '{"text":"spacing","filter":{"kinds":["token"]}}'
node_modules/.bin/pandamstyle-agent describe --owner standalone \
  --input '{"entity":{"kind":"address","address":{"recipe":"button"}}}'
```

`context` compares the words of `text` and does not guess: use names of components
and token categories. `summary.inputs.objective` counts the words that match
nothing, and the `capability` record lists the categories. Its
[other inputs](compiler-api.md#task-context) include the files of a task.

## Build without a host

`publish` writes the generated files of a project that has no development server
and no bundler integration. It needs a standalone owner and the grant, which you
ask for in the command. Run `check` first: it has the diagnostics.

```sh
node_modules/.bin/pandamstyle-agent check --owner standalone --rev session \
  --session-input '{"config":"<module path>","mode":"standalone"}'
node_modules/.bin/pandamstyle-agent publish --owner standalone --rev session \
  --grant publish \
  --session-input '{"config":"<module path>","mode":"standalone"}'
```

`result` is the receipt: `generationId`, `artifactDigest` and the `identities` of
the revision. A second call on an unchanged project gives the same generation and
digest. A refusal or a failed write keeps the last generation. In a project with a
host, that host publishes, and `publish` is refused with `host-session`, or with
`owner-present` for a standalone owner while the host runs.

In a session that you keep open with the SDK, `publish` writes the files that the
session read when it opened. Open a session again after an edit.

Earlier versions of `@pandamstyle/compiler` had the command
`pms-build --config <file>`. It is removed. `publish` writes the files that it wrote, byte for byte. To replace it:

| `pms-build --config <file>` | `pandamstyle-agent` |
| --- | --- |
| Invalid project: status 1, with `PMS_JSON:` on standard error | `check`: status 21, with the diagnostics in `result.document`. `publish` answers `revision-invalid` and has no diagnostics |
| Success: status 0, with one line of text | `publish`: status 0, with the receipt |
| Missing or invalid configuration: status 2, with text, or 1, with `PMS_JSON:` | Status 20 for `config-not-found`, 21 for `config-threw`, `config-not-object` or `config-invalid` |
| Output held by another process: status 1 | Status 23, `output-owned`, or `owner-present` for a running host |
| Failed write: status 1, with `PMS_JSON:`, or 2, with a stack | Status 26, `publication-failed`, with `outputReason` and the system code `filesystemCode` in `context` |
| Output that cannot be opened, or a damaged journal: status 1, with `PMS_JSON:` | Status 21, `validation-errors` of `session.open`, with `PMS_INVALID_OUTPUT`, as for `check` |
| Without `outDir`, writes `./dist-pandamstyle` | Without `outDir`, writes `.pandamstyle`, as a host does. Set `outDir: './dist-pandamstyle'` to keep the directory |
| Runs on every system | Linux only: a standalone owner answers `unsupported-capability` with `anchoring-unavailable` elsewhere. There, call `createProjectSession` of the [SDK](compiler-api.md) |
| Takes a configuration from any directory | Takes a configuration inside the project of `--project` |

## Envelope

Read `outcome` first. `failure` has the `reason` and whether a `retry` can help,
`result` has the answer, `identities` the revision that it is about, and
`diagnostics` the refusal. Error text is on standard error, as JSON lines.

## Exit status

| Status | Meaning |
| --- | --- |
| 0 | `success` |
| 20 | `invalid-input` |
| 21 | `constraint-violation`. The expected answer of `check` for a project with an error |
| 22 | `unsupported-capability` |
| 23 | `denied-access` |
| 24 | `stale-revision`. Read the current revision and start again from it |
| 25 | `cancelled` |
| 26 | `internal-error` |
| 27 | `owner-required` |
| 28 | The envelope could not be written |
| 29 | The outcome is not known to this version |
| 30 | `limit-exceeded`. `failure` states the limit and the condition for another try |

Any other status means that no envelope is promised.
