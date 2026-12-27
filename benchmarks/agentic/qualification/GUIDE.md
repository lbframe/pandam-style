# Qualifying a candidate: operator guide

This runs a candidate against an interleaved Alpha 1 control on one Linux
machine, under [version 2 of the policy](../baseline/POLICY.v2.md). It goes from
a clean checkout to a verdict.

Steps 1 to 5 need no Docker, and were executed on real packages. Steps 6 to 9
need Docker or a provider and **have not been executed in this form**. The
durations marked "October" come from the run of 21 October 2026.

## What you need

- Docker 28 or later, `git`, `tar`, `gzip`, `npm`, and Node 22.22.0 for the
  checkout.
- The Alpha 1 store. The commands below read a copy, never the original.
- The Alpha 1 closures of the 5 fixtures and the npm cache that fills them (the
  setup of October).
- The two CLIs of the policy, byte for byte: Claude Code 2.1.303
  (`375988f4…1450`) and the Codex 0.163.0 distribution (`399ff69c…4215`).
  Another build is another configuration, and needs a new version of the policy.
- About 9.6 hours of machine time (October rate), and a go from the coordinator:
  a run spends provider quota.

Everything a run writes goes to one directory, `$W`, outside the repository:

```sh
export W=/srv/pms-qualification     # any empty directory with 60 GB free
mkdir -p "$W"
alias qualify='node benchmarks/agentic/qualification/bin/qualify.mjs'
```

## 1. Checkout

```sh
git status --short      # must print nothing: a modified checkout is refused
corepack enable && yarn install --frozen-lockfile
yarn bench:agentic:install
```

The runner of this checkout judges both arms. The candidate is another commit,
or the same one.

## 2. The candidate

In a clean checkout of the **candidate commit**, with its dependencies
installed:

```sh
node tools/pms/package-qualification.js --candidate-archives "$W/archives"
```

It builds, packs the six packages and installs them in an outside project. Then,
from the checkout of step 1, which must have that commit:

```sh
qualify pack --archives "$W/archives" --store "$W/candidate"
```

- **Writes** `$W/candidate`: the archives, the source archive of the commit and
  `candidate.v1.json`. It refuses archives from a modified checkout.
- **Lasts** a few minutes, then a few seconds.

## 3. The control

```sh
node benchmarks/agentic/runner/bin/pms-agentic-runner.mjs copy-store \
  --original "$HOME/.local/share/pandamstyle-baselines/alpha1" --dest "$W/alpha1"
```

- **Writes** `$W/alpha1`, a copy of the store.

## 4. Setup file and closures

Write `$W/setup.json`. `trusted` is the grading tree. The control's grading
closure is in the repository.

```json
{
  "schema": "pms-agentic-qualification-setup/v2",
  "npmVersion": "<npm --version>",
  "arms": {
    "control": {
      "store": "<W>/alpha1",
      "trusted": {
        "dir": "benchmarks/core-evolution/epochs/alpha1/closure",
        "cache": "<W>/npm-cache"
      },
      "closures": {
        "vite-react-storefront": {
          "dir": "<W>/closures/control/vite-react-storefront",
          "cache": "<W>/npm-cache"
        }
      }
    },
    "candidate": {
      "store": "<W>/candidate",
      "trusted": {
        "dir": "<W>/closures/candidate/trusted",
        "cache": "<W>/npm-cache"
      },
      "closures": {
        "vite-react-storefront": {
          "dir": "<W>/closures/candidate/vite-react-storefront",
          "cache": "<W>/npm-cache"
        }
      }
    }
  }
}
```

`closures` needs one entry per fixture: `vite-react-storefront`,
`rsbuild-ledger-ts`, `next-webpack-console`, `vite-react-hybrid` and
`vite-react-minimal`. Copy the five closures of October (each a `package.json`
and a `package-lock.json`) to `$W/closures/control/`, and their npm cache to
`$W/npm-cache`. If a closure is lost, make it again, online, and note that it is
new:

```sh
f=vite-react-storefront; d="$W/closures/control/$f"; mkdir -p "$d"
cp "benchmarks/agentic/fixtures/$f/project/package.json" "$d/"
(cd "$d" && npm install --package-lock-only --ignore-scripts --cache "$W/npm-cache")
# Fills the cache, in a directory that is then deleted:
t=$(mktemp -d) && cp "$d"/package*.json "$t" && (cd "$t" && npm ci --ignore-scripts --cache "$W/npm-cache"); rm -rf "$t"
```

The candidate's closures come from the control's, so that only the product
differs. The command adds `@pandamstyle/agent` to the `package.json` of each
project, so `pandamstyle-agent` is installed there. The registry has to be
reachable. `npm_config_before` is the time at which the control's closures were
made: npm then resolves what the candidate brings as the registry was at that
time. Without it, a newer version of such a package can ask for a newer version
of a shared one, and `differences` names it:

```sh
export npm_config_before=2026-10-19T19:39:00Z
for f in vite-react-storefront rsbuild-ledger-ts next-webpack-console vite-react-hybrid vite-react-minimal; do
  qualify closure --setup "$W/setup.json" --cache "$W/npm-cache" \
    --control "$W/closures/control/$f" --dest "$W/closures/candidate/$f"
done
qualify closure --grading-tree --setup "$W/setup.json" --cache "$W/npm-cache" \
  --control benchmarks/core-evolution/epochs/alpha1/closure \
  --dest "$W/closures/candidate/trusted"
unset npm_config_before
```

- **Writes** one closure per command, and the packages in `$W/npm-cache`. Each
  is proved by an offline `npm ci`.
- **Says** `"differences": []`. Anything else is a difference outside the
  product, and the run would be refused.
- **Lasts** about 20 to 30 seconds each.

## 5. Bind the two products

```sh
qualify bind --setup "$W/setup.json"
```

It checks every archive again and prints `products`, for the configuration
below. It refuses a candidate whose documents name a command that no package of
its closures provides. The digests contain the place of the stores: do not move
them afterwards.

## 6. Images

```sh
qualify images --control-store "$W/alpha1" \
  --claude <path of the claude binary> --codex <directory of the codex distribution>
```

- **Creates** two Docker images, `pms-agentic-qualification:harness` and
  `:agent`, and prints their ids. Both arms use them.
- **Needs** the network, for the base image and `git`.

## 7. Configuration and self-test

Write `$W/qualification.json`. Copy `tasks`, `models`, `budgets`, `network` and
the values of `container` from `matrix` in
[`policy.v2.json`](../baseline/policy.v2.json); any other value is refused for
`"scope": "full"`.

```json
{
  "schema": "pms-agentic-qualification/v2",
  "scope": "full",
  "seed": "<a text chosen now, for example the date and the candidate commit>",
  "products": "<the products of step 5>",
  "machine": {
    "minAvailableMemoryBytes": 8000000000,
    "minFreeDiskBytes": 20000000000,
    "pollSeconds": 30
  },
  "matrix": {
    "schema": "pms-agentic-matrix/v1",
    "kind": "provider-backed",
    "purpose": "qualification",
    "epoch": "alpha1",
    "tasks": "<policy>",
    "models": "<policy>",
    "repetitions": 3,
    "maxAttempts": 3,
    "images": "<the images of step 6>",
    "container": {
      "cpus": 2,
      "memoryBytes": 4294967296,
      "pidsLimit": 1024,
      "tmpfsBytes": 1073741824,
      "workspaceBytesCap": 4294967296,
      "cpuShares": 256,
      "graderMemoryBytes": 6442450944
    },
    "network": "<policy>",
    "budgets": "<policy>",
    "retry": { "baseSeconds": 60, "capSeconds": 1800 },
    "credentials": "<as in baseline/2026-10-21/matrix.json>",
    "schedule": {
      "order": "interleaved",
      "concurrencyPerProvider": 1,
      "timeWindows": ["20:00-08:00"],
      "wallClockCapSeconds": null
    },
    "authorization": "orchestrator-go"
  }
}
```

- `timeWindows`: local time, may cross midnight; `[]` for no limit.
- `cpuShares`: 1024 is the weight of any other container; 256 gives way to them.
- `graderMemoryBytes`: 6 GiB, of which 2 GiB can be the scratch disk of the
  grader. **Not measured:** look at it in the smoke run.

```sh
qualify validate "$W/qualification.json" --setup "$W/setup.json"
qualify selftest "$W/qualification.json" --state-dir "$W/state"
```

`validate` names every reason for a refusal. `selftest` proves the isolation of
exactly these images and limits. Its result is written in `$W/state` and holds
for **24 hours**: repeat it before a later resume.

## 8. Smoke run

Copy the configuration to `$W/smoke.json` with `"scope": "partial"`, two tasks
(for example `discovery-positive-card-vocabulary` and
`composition-positive-order-summary`), `"repetitions": 1` and
`"timeWindows": []`. That is 6 pairs, 12 attempts, about 10 minutes (October
rate).

```sh
qualify run "$W/smoke.json" --run-id smoke-1 \
  --setup "$W/setup.json" --runs-root "$W/runs" --state-dir "$W/state"
```

It ends with status 2 and the verdict `not-a-qualification`. Check in
`$W/runs/smoke-1/report.md` that every pair ran, and in the records that no
grading failed.

## 9. The run

```sh
setsid nohup node benchmarks/agentic/qualification/bin/qualify.mjs \
  run "$W/qualification.json" --run-id q-1 \
  --setup "$W/setup.json" --runs-root "$W/runs" --state-dir "$W/state" \
  > "$W/q-1.log" 2>&1 &
```

`setsid` matters: a Ctrl-C in the same terminal would reach the containers'
clients and break the open attempt.

| To do                     | Command                                                   |
| ------------------------- | --------------------------------------------------------- |
| See where it is           | `qualify status "$W/runs/q-1"`                            |
| Stop after the open pair  | `qualify stop "$W/runs/q-1"`, or `kill -TERM` its process |
| Resume                    | the same `run` command                                    |
| Reports and verdict again | `qualify check "$W/runs/q-1"`                             |

Exit status of `run`:

| Status | Meaning                                  | What to do                                                                                                                    |
| ------ | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 0      | finished, the verdict is `pass`          |                                                                                                                               |
| 2      | finished, another verdict                | read `report.md`                                                                                                              |
| 75     | stopped, or a provider refused for quota | run the same command after the reset it prints                                                                                |
| 1      | refused, or halted by an error           | read the message and `journal.jsonl`, remove the cause, run the same command. If it says to start a new run, this one is over |

- **Do not change** the configuration, the setup, the stores or the checkout
  during the run: a resume and the verdict refuse. Put them back, or start again
  with a new `--run-id`. `qualify check` needs that same checkout later too.
- **An error that repeats costs attempts.** Each start that fails, for example
  because Docker is down, uses up one of the 3 attempts of the repetition it was
  at. After the third, or as soon as an attempt fails in a way that is not
  retried, that repetition is final without a result, and the run goes on. The
  report names it. Repair Docker before the next resume.
- **Do not kill it with `-9`.** The open attempt then counts as a contested
  repetition: a failure if it was the candidate's.
- **Do not start a second one** with another `--state-dir`: at its start, a
  runner removes every container labelled `pms-agentic`.
- A quota refusal costs nothing but time: the attempt runs again. An expired
  login is not a quota refusal, and its repetition stays without a valid
  attempt. Check both logins before the start.

What it writes, all under `$W/runs/q-1`:

| File                                       | Content                                                                            |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| `frozen.json`                              | what was fixed before the first attempt: policy, products, order of the pairs      |
| `journal.jsonl`                            | starts, resumes, waits and their reasons, ends                                     |
| `attempts.jsonl`                           | one line per attempt, in the order they started                                    |
| `arms/q-1.control/`, `arms/q-1.candidate/` | one matrix directory each, as the runner writes it: records, evidence, `report.md` |
| `verdict.json`, `report.md`                | the gates, both arms and October beside each other, what the run says about #20    |

The raw artifacts stay on the machine. Before publishing records, follow section
6, step 1, of [version 1 of the policy](../baseline/POLICY.md).

## 10. Remove what the run created

Keep `$W/runs/q-1` until its review is over. When nothing runs any more:

```sh
# Leftovers of attempts, if a crash left some; it also returns a refreshed
# Codex login to its place. Do it before deleting anything.
node benchmarks/agentic/runner/bin/pms-agentic-runner.mjs recover \
  --runs-root "$W/runs/q-1/arms" --state-dir "$W/state"

docker network rm pms-agentic-egress
docker image rm pms-agentic-qualification:agent pms-agentic-qualification:harness
rm -rf "$W"
```

`docker image rm` leaves the base image, which other work may use; so does this
list for everything that does not carry these names. Two small directories stay
in the temporary directory of the machine for each start of a run
(`pms-agent-docs-*`, the agent documents). Do not use `docker system prune`: it
removes the work of others.
