# Agent contract: recover after an interruption

## Objective

Continue after a server or an agent stopped in the middle of a task, without
losing an edit and without writing one twice. The files on the disk are the
truth. The compiler completes nothing and undoes nothing for you.

## Find the state

1. Start the development command of the project. If a write was cut, the server
   first puts back a file that lost its name, and logs one JSON line with
   `pandamstyle: 'agent-repair'` and the state of each file.
2. If the server stops because the project has an error, correct the source from
   the diagnostics first, as [agent-repair](agent-repair.md) says. Then start it
   again.
3. Read the state. A new server has a new session, so take each `rev` from it.
   The `rev` of the earlier session is refused:

```sh
node_modules/.bin/pandamstyle-agent session.status
node_modules/.bin/pandamstyle-agent check --rev session
```

`session.status` gives the validity of the current revision and the last
published generation.

## Repeat the request that was cut

When you do not know whether `repair.apply`, `extend.apply` or `migration.apply`
wrote its files, send the same request again, with the same `proposalId`,
`checkId`, or `planId` and `planDigest`. Use the new `rev` where the operation
takes one. A request that wrote before writes nothing again: the answer is its
receipt. Do this before any other write, because the project keeps one receipt.

```sh
node_modules/.bin/pandamstyle-agent migration.apply \
  --input '{"planId":"<from migration.plan>","planDigest":"<from migration.plan>","scope":["src/filter.js"]}'
```

| `state` in the answer | What to do |
| --- | --- |
| `applied` | The files hold the edit. Run `check`. `publication` can be `not-observed`: `check` and the server tell the current state |
| `not-applied` | No file holds the edit. Plan, propose or check it again, then apply it |
| `interrupted` | Read each file by its `state`. Make a new request for the files that are `not-written`, and keep a file that is `changed` |

`recovery-required` is about an earlier request than yours. Review `previous`,
then send your request again. `install.apply` has no journal: run `install.plan`
again, as
[agent-install](agent-install.md#machine-workflow-for-a-declared-vite-build)
says.

A file `kept-<id>` or `held` in the directory of the journal, and the reason
`journal-invalid`, need a review of the sources by you. See
[applying a repair](reference/compiler-api.md#applying-a-repair).

## Stop and completion

Do not delete the journal to get rid of a refusal, and do not write a file whose
state you have not read. Finish when `check` answers `success` for the current
revision and each file of the cut request is accounted for. Report the state
that you found, what you sent again, and what you wrote.
