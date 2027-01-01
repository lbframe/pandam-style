# Repository tools

The tools in this directory support PandamStyle development and qualification.

- `tools/pms/` contains the official verifier's reporting, test discovery,
  package closure, and evidence helpers.
- `tools/semantic-oracle/` runs the independently inventoried semantic cases.
- `tools/pilot/` packs the owned packages and installs them into the Vite
  qualification app outside the workspace.
- `tools/pms/host-pages.mjs` has one project and one set of checks for the pages of
  each announced host: first page without JavaScript, hydration, identities, base
  path, variables, edit, and a second build. `tools/pilot/qualify-host-pages.mjs`
  runs it on Vite and Rsbuild, `tools/pms/qualify-next-pages.mjs` on Next. The
  [host matrix](../docs/research/ce-13.1-host-matrix.md) says what each cell proves.
  `tools/pms/style-policy.mjs` is the strict policy that these pages are served with, and
  the observer of what each page does with styles.
- `tools/pms/run-engines.mjs` runs the shared pages, and one case for each value, unit,
  condition and resource of the catalog (`engine-cases.mjs`, `qualify-engines.mjs`), in the
  engines of `engines.mjs`: Chromium, Firefox, two WebKits and Electron. The workflow
  `browsers` calls it; its [record](../docs/research/ce-13.4-browsers.md) has the commands.
- `tools/pilot/qualify-vitest.mjs` runs component tests with Vitest on the packed
  packages: one-shot, watch, refused revisions, isolation, a workspace, and a
  development server on the same output.
- `tools/husky/` contains the local commit hooks.
- `tools/eslint/` contains lint support used by the repository: the header and
  the rules that `.eslintrc.js` turns on. `yarn lint` finds them; a direct call
  needs `eslint --rulesdir tools/eslint/rules`.
- `tools/guardrails/` contains the ledger of past breakages, the rules on the
  files of the repository, and the proofs that each guard still catches its
  fault; see its [README](guardrails/README.md).
- `tools/pms/check-types.mjs` (`yarn types`) checks the JavaScript of the packages
  with TypeScript: names that do not exist, arguments that contradict a stated
  type, and promises that nobody handles.
- `tools/coverage/` contains the CE-00.2 declaration classifier, calibrated
  against the reported consumer baseline. It measures policy coverage only, not
  rendering; see its [README](coverage/README.md). Its `effective` command
  compiles the same declarations with the built compiler (CE-15.0).
- `tools/baselines/` contains the CE-00.3 tooling for the frozen Alpha 1
  baseline epoch: the digest-bound archive store, measurement workloads and
  harness, and the non-regression budget gate; see its
  [README](baselines/README.md).
- `tools/targets/` contains the CE-01.1 browser-target generators and reports:
  `build-compat-data.mjs` regenerates the bundled BCD 8.1.6 compat data,
  `measure-floor.mjs` measures and freezes the default profile floors,
  `build-builtin-resolutions.mjs` precomputes the built-in profiles' browser
  lists (all three take `--check` to require byte identity), and `impact.mjs`
  reports target outcomes for the CE-00.2 corpus, both Wacando sets and the
  compiler's output (`--profiles <json>` selects enforced targets). Two CE-01.2
  design reports back the
  [transformation-stage note](../docs/architecture/ce-01.2-transformation-stage.md):
  `transform-needs.mjs` evaluates the #45 transformation families and a prefix
  sweep at the O13 minimum and default floors (`--json`), and
  `lightningcss-probe.mjs` runs the Vite-installed Lightning CSS on the same
  probes.

- `tools/policy/delivery-lane.mjs` says whether a change needs an independent
  review, from `.github/guarded-paths.json`.
- `tools/policy/selector-inventory.mjs` prints the CE-07.2 selector table of a
  built checkout, and `selector-differential.mjs --base <built base>` compares
  the rules of styles without markers with that base.
  `cascade-differential.mjs --base <built base>` (CE-07.3) compares whole
  stylesheets, and lets only `:disabled` and conditions of equal weight move.
- `tools/policy/` also contains the CE-02.1 and CE-02.2 property-descriptor tools:
  `build-recognized.mjs` regenerates the recognized property names
  (`packages/compiler/src/design-system/policy/recognized.v1.json`) from the
  CE-00.1 registry (`--check` requires byte identity);
  `alpha1-equivalence.mjs --alpha1 <closure>` compiles the same probes with an
  installed Alpha 1 compiler (such as the CE-00.3 store closure, read only)
  and the workspace build, and fails on any difference other than the
  CE-02.1 rule suffixes, the private-token privacy projection and the two
  CE-02.2 classes (finite defaults and token values refused at use);
  `measure-catalog.mjs [--base <root>] [--definition <design.mjs>]` reports
  the catalog's bundle bytes and heap/RSS costs in the built compiler, with no
  verdict; `numeric-token-report.mjs [<workload id> ...]` reports, for the
  frozen CE-00.3 workloads, the tokens the CE-02.2 token numeric checks would
  refuse on some admitted property and the refusals a validation of the
  workload's own source raises, with no verdict;
  `migration-examples.mjs [--alpha1 <closure>] [--ce021 <pack dir>]` runs the
  CE-02.2 migration examples (M1-M5, M7) against their Alpha 1 or CE-02.1
  baseline and the workspace build, skipping a baseline that is not given
  with its reason (the `migration-examples-test.js` suite reads
  `PMS_ALPHA1_CLOSURE` and `PMS_CE021_PACK`, and
  `published-baselines.mjs <new directory>` installs or builds each of them and
  prints these variables: the CI does, where a skipped check fails); with `--examples` and
  `fixtures/version-changes/examples.json` it runs the rows of
  `docs/reference/version-changes.md` and the component of Alpha 1, against
  `--alpha1` and `--alpha2 <directory with the published packages>` (the
  `version-changes-test.js` suite also reads `PMS_ALPHA2_CLOSURE`), and
  `--candidate <directory>` takes the installed compiler of that directory for
  the workspace build, as `package-qualification.js` does with its archives;
  `value-safety-scan.mjs [--emitted]` runs the CE-02.2 S1 predicate over every
  importable design system (workloads, fixtures, examples, agentic benchmark
  fixtures) and reports the functions they use and every refusal, the scan
  that froze `APPROVED_FUNCTIONS`; with `--emitted` it also compiles each
  workload and re-reads its `styles.css` (S2).

## Packed surface qualification

Run `node tools/pms/package-qualification.js --packed-surface <output-dir>`
after installing workspace dependencies. The command builds the compiler, packs
core, compiler and Vite, and exercises the installed Vite client in a temporary
consumer with a browserless DOM and HMR fixture. `report.json` records SHA-256
digests for the
[AG-13.1 inventory](../docs/architecture/ag-13.1-surface-inventory.v1.json), the
archives and the observed client, plus the entries that this run does not
observe. The archives and the client stay beside the report. The command exits
nonzero if a required input or observation is missing, the client draws
something, or CSS HMR no longer applies the revision. It covers three packages:
the [removal gate](#removal-gate) covers the inventory, and publication remains
blocked until qualification of the final tarballs.

[`pms/vite-client-probe.mjs`](pms/vite-client-probe.mjs) runs the client in a
page that has the stylesheet link only, sends each event that it listens to, and
records every other use of the page, under any name, during 50 ms. It does not
see a client that waits longer, or that draws only for a payload that the probe
does not send.

`node tools/pms/packed-surface-conformance.mjs <output-dir>/report.json` judges
such a report from a clean checkout. It checks the report against the current
commit, tree and inventory. From the archives beside the report, it recomputes
their digests, the digest of the installed files, the client, what the client
draws and the search for the old overlay, and refuses a report that differs. The
final tarball row uses `external-evidence-unavailable` while the two locally
observed rows use `passed`.

## Agent conformance proof matrix

`node tools/pms/agent-conformance.mjs <empty-output-dir>` builds the AG-12.1
matrix from a clean checkout. It runs all its evidence itself and accepts no
earlier report: the output directory must be empty.

The checkout check refuses files that the commit does not hold, also when Git
ignores them, except `lib` and `node_modules` of a package. It guards against
mistakes. The reference run is the one of the CI, from a fresh checkout.

1. It runs the packed surface qualification, which builds the compiler, and
   validates the report as above. It also packs core, compiler and Vite again
   and compares the archive digests.
2. It checks the distributed operation reference against the compiler registry
   and runs its tests. A skipped, filtered, missing or unknown one is an error.
   The `NODE_OPTIONS` of the caller are ignored, because they can filter tests.
3. It runs the registry, protocol, freshness and audit suites. A skipped test, a
   missing suite or a named block of tests that did not run is an error.
4. It checks that each proof the matrix names exists, then writes
   `proof-matrix.json` beside `report.json`, with the commit, tree, plan digest,
   registry and reference digests, and packed report digest.

The rows come from three places:

- The pinned plan gives every bullet (`requirement:*`) and the exit criteria of
  each lot. The lots, workflows and host modes in
  [`agent-conformance-requirements.mjs`](pms/agent-conformance-requirements.mjs)
  must match the terms of the plan, each exactly once.
- The compiler registry gives every `operation:*` row, with its declared effects
  and refusals.
- The requirements file names the local checks, the checks that #34 asks for by
  name, and the evidence still expected from evaluations with models (#35), the
  release tarballs (#36) and the final review (#37).

Each open row names its proofs, says why a cell is unsupported, or says what is
missing. A proof is a block of tests in a suite, a verification step, or entries
that the [removal gate](#removal-gate) observed in the archives. Those of the
operations are in
[`agent-conformance-operations.mjs`](pms/agent-conformance-operations.mjs), by
declared refusal and effect, and the others in `PROOFS`, in the requirements
file. The `static` job checks this mapping early. It fails, and names the row,
for a suite or a title that no longer exists, a new operation, and a new
refusal, reason or effect that has neither a test nor a recorded gap. When an
operation changes, name a test that asserts the reason in the answer of this
operation. A refusal that no path of the operation raises leaves the registry.
When a path raises it and no test can provoke it, add it to `gaps`, with the
cause in `why`. Each operation also names the tests of its transport parity, or
says in `transportGap` what no test compares. No check can tell that an existing
test proves another thing than the entry says: read the test before you name it.

`packages/compiler/__tests__/pandamstyle/agent-helpers.js` watches the other
side. It puts a check around every handler of its bindings, so a test fails when
a handler raises a refusal that the registry does not declare. The dispatcher
does not check it: it serves the refusal unchanged.

The verdict needs the results of the other jobs. The compiler steps,
`verify-dx-runtime.mjs` and the webpack owner suite write the result of each
test in `tests/<run>.json`, in their evidence. The `pandamstyle` job joins the
evidence of one commit, run and attempt, then
`node tools/pms/agent-conformance-verdict.mjs <matrix> <groups> <joined>` writes
`proof-verdict.json` beside the joined summary. It reads `removal-gate.json`
itself: the gate has to be closed, for this commit and this inventory, whatever
the result of its step. An entry that only names a test proves nothing here.

| Status                          | Meaning                                                   |
| ------------------------------- | --------------------------------------------------------- |
| `passed`                        | Every named proof passed for this commit, and none misses |
| `proof-required`                | `missing` says what no proof covers yet                   |
| `external-evidence-unavailable` | `missing` says why no check of the CI can replace it      |
| `unsupported`                   | The host does not have this mode, for the stated reason   |
| `planned`                       | The registry does not implement the operation             |
| `failed`                        | A named proof did not pass, or left no result             |

`awaiting-results` is only in the matrix of the `static` job: the mapping is
complete and the verdict is still to be taken. A test that is absent, renamed,
skipped or failed, evidence that is missing or comes from another commit, and a
row without a result make the command fail. An open row does not: the matrix is
then `blocked`. Only the local checks, the reference and the two Vite rows get
their result in the `static` job, where `--require-complete` exits nonzero while
any row is open. `publication` is always `blocked`: the matrix never allows a
release.

The compiler suites of [`run-compiler-tests.js`](pms/run-compiler-tests.js) and
the node suites of [`verify-dx-runtime.mjs`](pms/verify-dx-runtime.mjs) run
under [`provider-guard.js`](pms/provider-guard.js). The tooling, semantic oracle
and webpack owner suites do not. The guard removes the credentials of the known
model providers from the environment, and refuses a connection of the test
process that leaves the machine. Child processes get no credential, but their
connections are not watched. Start `provider-isolation-test.js` alone with
`node --require ./tools/pms/provider-guard.js node_modules/jest/bin/jest.js`.
Provider evaluations are separate commands with a budget.

The `static` CI job keeps the report, the conformance result and the matrix
together, in an artifact that `join-groups.js` does not collect and that the
verdict reads. To run the matrix locally, use a user other than root and a short
`TMPDIR` such as `$(mktemp -d /var/tmp/pm.XXXXXXXX)`: the audit suite creates a
Unix socket and unreadable files.

## Local release-candidate archives

After installing workspace dependencies, run
`node tools/pms/package-qualification.js --candidate-archives <output-dir>`. Use
an output directory dedicated to the run. The tree must be clean.
[The candidate archives](../docs/release/alpha3.md#the-candidate-archives) says how to use
the result and what makes it void. The command builds the compiler, packs
all six packages and saves the inspected archives alongside `report.json` and the
record `candidate.v1.json`, which `tools/pms/candidate-record.js` checks. The
report records each archive's SHA-256, npm integrity, audited manifest and file
inventory. It checks the common release version, exact internal runtime
dependency pins, required files, exports and executable targets. It also
inspects the packed core's module references and runtime dependency boundary.

The command installs those tarballs in an external fixture with workspace
package sources unavailable and lifecycle scripts disabled. It checks the
installed dependency paths, npm lockfile integrity and installed files against
the archives. The report links the install result to the archive and lockfile
digests and the output retains the lockfile. It then imports every installed
module export and starts every installed command without arguments, and requires
the expected answer. It checks the types of every entry, and compiles a definition with a
font file and an image, whose maps and addresses must lead to a file. A failed stage exits nonzero and leaves later stages marked
`not-run`. SDK, CLI, MCP, host modes, static CSS, CSP, consumer migrations and
final release qualification require their own evidence. Publication remains
blocked. The last stage is the [removal gate](#removal-gate).

Run the archive mutation fixtures with
`node --test tools/pms/__tests__/candidate-archives.test.mjs`. They pack built
files, so run `yarn build` first. The `static` CI job runs these fixtures, not
the command above.

## Removal gate

The removal gate (AG-13.3) compares the six packed archives with the
[surface inventory](../docs/architecture/ag-13.1-surface-inventory.md#11-removal-gate-ag-133),
in both directions. **AG-12 is blocked while it is open: the command then exits
nonzero and names each surface.** It is a stage of the package qualification,
not a separate one:

- `node tools/pms/package-qualification.js --candidate-archives <output-dir>` is
  the short way to run it.
- `verify-pms.sh` runs it in the step `package-qualification`, so in the CI job
  `pandamstyle-packages`, then judges the report again. A missing or open report
  fails the step.

It prints one line for each entry (decision, what observed it, result) and the
digests of the archives, and writes `removal-gate.json` with the archives in
`removal-gate-archives/`. `named-test` means that the gate found the test and
did not run it. `node tools/pms/removal-gate.js <output-dir>/removal-gate.json`
judges a report again on the same commit, from these archives: it refuses an
archive that changed after the report.

When you add a packed file, command, export, dependency or a call that writes a
text, the gate names it: give it an entry with the evidence that an agent needs
it, or do not ship it. A migration line that you reword changes in the inventory
too.

After `yarn build`, `node --test tools/pms/__tests__/removal-gate.test.mjs` puts
one fault at a time into an archive and requires that the gate names it. The
`static` CI job runs it.

## Qualification browser

The semantic oracle and the Next and Rsbuild qualifications launch a system
browser. [`pms/browser.js`](pms/browser.js) resolves it for all of them.

- `PMS_CHROMIUM` names the browser executable. It defaults to
  `/opt/google/chrome/chrome`. The `pandamstyle-*` CI jobs set it to the browser
  they install; see [CI browser](#ci-browser).
- `PMS_NEXT_CHROMIUM` overrides it for the Next qualification only, for example
  with a profile-storage wrapper.
- The tooling reads the browser identity from `<executable> --version` and
  records the executable, product, version and pin in its reports: the semantic
  oracle in `semantic-oracle.json`, the Next and Rsbuild qualifications in their
  `report.json`.
- [`pms/ci-browser.json`](pms/ci-browser.json) commits the expected CI browser
  product and full version. When `CI` is set, the semantic oracle and the Next
  and Rsbuild qualifications fail before any case or build runs if the browser
  reports another identity. Locally, they only print a warning.
- `PMS_BROWSER_PIN` names another committed pin, as a path inside this
  repository (relative paths resolve from its root). The pin replaces the CI
  pin, and a browser with another identity fails even outside CI.
  [`epochs/alpha1/browser.v1.json`](../benchmarks/core-evolution/epochs/alpha1/browser.v1.json)
  pins the archived Chromium engine of the `alpha1` store; see
  [Browser evidence on the archived engine](../benchmarks/core-evolution/README.md#browser-evidence-on-the-archived-engine).
- A semantic-oracle browser failure keeps the last 65,536 characters of the
  browser's stderr in its case report. A longer stream is cut with an explicit
  truncation line.
- The Next qualification reads computed styles through
  [`pms/page-readiness.js`](pms/page-readiness.js). Before a page expected to be
  valid, once the server has answered HTTP 200, it navigates again while the
  document is a transient 5xx or reloads itself, for at most
  `QUALIFIED_ELEMENT_TIMEOUT_MS`. Each re-navigation is listed in the report's
  `documentRenavigations`. It then waits up to the same bound for the elements
  to exist. A persistent 5xx, another status or an element that never appears
  fails with the page URL, the document's HTTP status and a body excerpt. Steps
  that expect a failure never re-navigate.

### CI browser

The CI jobs do not use the runner's own browser. Each `pandamstyle-*` job
installs a pinned one with the scripts in [`pms/ci-browser/`](pms/ci-browser/):

- The browser is Chrome for Testing, at the `version` of
  [`pms/ci-browser.json`](pms/ci-browser.json), from Google's archive
  (`chrome-for-testing-public`). [`fetch.sh`](pms/ci-browser/fetch.sh) accepts
  the archive only if it matches the SHA-256 committed in
  [`chrome-linux64.zip.sha256`](pms/ci-browser/chrome-linux64.zip.sha256). The
  jobs cache the archive; a cached archive is verified like a downloaded one.
  The cache key is exact, so a corrupt entry is evicted by bumping the key in
  the workflow.
- To not depend on what the runner has installed,
  [`build-image.sh`](pms/ci-browser/build-image.sh) builds a local image from
  the [`Dockerfile`](pms/ci-browser/Dockerfile): a digest-pinned Ubuntu 24.04
  base, the browser at `/opt/pms-ci-browser/chrome-linux64/chrome`, and the
  packages the archive's own `deb.deps` file lists, with the ones the
  qualification scripts and the Node binaries need. The packages come from the
  Ubuntu archive and are not pinned.
- The workflow steps that launch the browser start their shell through
  [`run.sh`](pms/ci-browser/run.sh), which runs it in that image as the runner
  user, with the runner's work tree, home, tool cache, network and environment.
- The browser keeps its sandbox. `run.sh` explains the one container option the
  sandbox needs. The guarantee rests on three things:
  - A static rule on launch options. A tooling test
    (`pms/__tests__/browser-test.js`) parses every tracked browser launch. A
    Playwright launch must pass a literal `chromiumSandbox: true`, because
    Playwright turns the sandbox off by default. No launch, and no tracked
    script, workflow, Dockerfile or `package.json`, may pass a switch that turns
    the sandbox off. Options the test cannot read fail it.
  - Chrome's own start. When its sandbox is unavailable and no disabling switch
    is passed, Chrome aborts with "No usable sandbox!".
  - A check when the image is built.
    [`sandbox-check.sh`](pms/ci-browser/sandbox-check.sh) fails the job unless a
    renderer runs in another user namespace than its browser process, and under
    more seccomp filters (`Seccomp_filters`, Linux 5.9 and later). The container
    filters every process in it, so an inherited filter is not evidence. The
    check ends with a negative control: a browser launched on `about:blank`
    without its own seccomp filter must be rejected.

To change the CI browser, update `version` in `pms/ci-browser.json` and the
archive checksum together. Update `product` only if the new binary's `--version`
output names another product.

## Verification in CI

CI splits `verify-pms.sh` into groups of steps that run in parallel, one job per
group. [`pms/step-groups.js`](pms/step-groups.js) is the only list of steps per
group: a job named `pandamstyle-<group>` reads its `PMS_ONLY_STEPS` there. Every
group also runs `install` and `build`. A group run is incomplete by itself.

The qualifications install exact direct versions. For the ranges below them,
`verify-pms.sh` sets `npm_config_before`, so npm resolves them as on that day: a
version published during a run cannot fail it. Move the day when you pin a
version that is newer; npm then refuses it as absent. Move it now and then too,
because it also holds back the repairs of these packages.

The `pandamstyle` job gives the only verdict. It also needs the `static` job,
for the agent proof matrix only: the result of that job does not change this
one. [`pms/join-groups.js`](pms/join-groups.js) joins the uploaded evidence into
one step table, and [`pms/run-summary.js`](pms/run-summary.js) judges it with
the code that writes the summary of a local run. The job passes only if:

- every step of [`pms/step-contracts.js`](pms/step-contracts.js) ran in the
  group that owes it, and in no other, and is verified;
- `install` and `build` passed in every group;
- the parts of the Next qualification join into one;
- all groups report the same commit, tree, lockfile digest and toolchain;
- each group has exactly one evidence upload, from this run and this attempt;
- every group job ended in `success`.

The Next qualification is five parts and a join. The parts run on their own, in
separate CI groups or one after the other in a local run:

- `next-webpack-owner`: the webpack owner suite on an installed Next;
- `next-webpack`: strict webpack in production and development, the failure
  cases, the minimum Node and the native tests of the semantic-dev host;
- `next-turbopack-node22`: the Turbopack lane on Node 22.22.0;
- `next-turbopack-node24`: the Turbopack lane on Node 24.21.0;
- `next-turbopack-node26`: the experimental lane on Node 26.10.0. It must run
  and be recorded; its failed rows never decide the verdict. The final job shows
  them as a warning, and `next-qualification/report.json` lists them under
  `turbopack.experimental`.

The Node 24 and Node 26 lanes also run
[`pms/qualify-candidates.js`](pms/qualify-candidates.js) with their own runtime:
the loader proof, one candidate and one simulated repair. This check is required
in both lanes, and a skipped test fails it. Its result is `candidates` in the
lane report.

A lane whose runtime does not start, or that runs no row, is not a result: its
part fails, for the experimental lane too, and the join refuses it.

Each part packs the delivered packages, installs them in its own external app
and writes its own report. The `next-qualification` step runs
[`pms/join-next-qualification.mjs`](pms/join-next-qualification.mjs) on these
reports and does what needs more than one part: every part belongs to this run,
used the same browser and tested the same package bytes; both required lanes
have all 40 rows; and each lane matches the strict webpack regression (row T39).
It only reads files, so in CI the final job runs it, once every part is
verified.

The compiler suites are two steps of one group, both run by
[`pms/run-compiler-tests.js`](pms/run-compiler-tests.js). `pandamstyle` runs
with three workers. `pandamstyle-in-band` runs the suites that measure time or
send signals one at a time; the script names them, and its test fails when a
suite of that kind is not named.

Because evidence from an earlier attempt is refused, use "Re-run all jobs" after
a failure. "Re-run failed jobs" cannot pass.

For draft and fork pull requests, the group jobs and the `pandamstyle` job are
all skipped. The `pandamstyle` job keeps that guard next to `always()`: there is
no evidence to judge.

A step added to the contracts must be added to one group, or to `JOINED_STEPS`;
`pms/__tests__/join-groups-test.js` fails otherwise.

Run the full required qualification from the repository root with
`./verify-pms.sh`. Package publication is handled only after the later release
qualification phase; this repository currently keeps its root workspace private.

## Next semantic-dev prepared publication race

T09 binds the observer's Server and imported external writes, including both
digests, to the prepared R2 ticket and its coordinator session. If the matching
R2 commit precedes the coordinator's admission of the external write, the
harness records the missed race and verifies that the installed loader
transforms the exact R3 source using the current immutable pair. For the next of
at most 12 attempts it closes that coordinator, clears the fixture's Next cache
and starts a fresh session and durable observer with the normal snapshot
retention budget.

Passing T09 requires an external input revision that supersedes R2 before the
coordinator rejects the ticket with `PMS_STALE_REVISION`. It then waits for
matching `watcher-journal` diagnostics before calling the loader. The current R3
transform, public SSR and Chrome must agree on the accepted snapshot. A later
loader request for the original R2 bytes must also be rejected while the R3
snapshot stays current. Every attempt stays in the report. Exhausting the
attempts or failing to produce any of the required evidence fails T09, even when
the fixture can recover and run later rows.

## Next semantic-dev historical snapshot and fresh oracle

The packed Next semantic-dev harness qualifies the T10 reference before editing.
The installed Server loader must select the historical descriptor's immutable
pair. Chrome must render the fixture's text, opacity, spacing and colors with
that snapshot loaded in both the home tab and the tab that will go offline. The
offline observation must retain the same document and computed values.

The fresh T11 and T34 oracles choose a loopback port just before spawning the
supervisor. The fixture accepts readiness after Next binds, a new matching
supervisor session is ready and the origin returns HTTP 200. Only an exact
pre-readiness Next bind collision on the requested port allows one fresh-port
retry within the original startup deadline. The failed command and port stay in
the report. Same-origin restart rows keep their established port.

## Next semantic-dev route recovery

Leave a temporary route in Chrome before deleting its source. Its Fast Refresh
client can initiate a competing navigation to the removed route. T10 and T24
discard the temporary document on `about:blank` before removal. T13 observes the
home page before removing the added route and its semantic module.

T10 verifies the historical route against the old accepted snapshot and checks
the disconnected client separately. It then verifies the recovered home document
before T11 writes the burst. T13 verifies home after watcher acceptance of the
deletion. T24 checks the empty route, not-found route and error boundary, then
verifies home and checks that the canonical files and semantic revision match
their pre-removal state.

Route snapshot evidence ties the HTTP 200 response for the expected URL to the
fresh main document's Chrome loader ID. That document must show the expected
computed styles and a matching opacity rule in the enabled same-origin Turbopack
chunk for the accepted snapshot's `styles.css`. The check uses the chunk
pathname and verifies that the sheet and its rule apply under their CSS
conditions. Incidental cross-origin sheets are ignored.

## Packaged operation reference

`packages/agent/reference/operations.json` is generated from the built workspace
compiler's `protocol.operations` detail records. After a registry or schema
change, run `yarn build` then `node tools/agent/build-operation-reference.mjs`
from the repository root. CI runs the generator with `--check` and requires byte
identity. `node --test tools/agent/*.test.mjs` also packs and installs the
packages outside the repository and compares the installed reference with the
installed compiler. Its `workflows` come from `tools/agent/workflows.mjs`. The
generator refuses a workflow that names another grant or effect than the
registry.

## Packed agent resources

`@pandamstyle/agent` ships the consumer skill, the task guides and the reference
pages as copies. Edit the sources, then run
`node tools/agent/build-agent-resources.mjs`. With `--check` it refuses a
missing, changed or additional copy. `tools/agent/resources.mjs` has the list. A
link that leaves the packed pages stops the generator.

`tools/agent/documentation.test.mjs` checks every link, command, input, example
and closed term of these pages and of the package READMEs, and refuses `npx`. The
[design note](../docs/architecture/ag-11.2-packed-agent-resources.md#5-what-checks-each-text)
has the marks of an example.

`node tools/agent/trials.mjs prepare <workflow> <directory>` packs the packages
and installs the project of one trial outside the workspace. The directory gets
a `task.json` with the request and the resources of the agent.
`node tools/agent/trials.mjs check <workflow> <directory>` then reads the disk,
the receipts and the saved answers. `tools/agent/trials.test.mjs` runs both with
scripted solutions. No model runs here.

`node tools/pms/mcp-packed-call.mjs <pandamstyle-agent-mcp.js> <project>` lists
the tools of an installed MCP server and calls one on the Node that runs the
script. The package qualification runs it on each of its Node versions.

## Next Turbopack agent qualification

The Next qualification includes separate agent rows for Turbopack `semantic-dev`
and `strict` on Linux. Each row uses Next 16.3.8 and the packed adapter. For a
focused replay, build the compiler and test support, then run the probe with an
existing packed consumer installation and an evidence directory outside that
consumer.

```sh
scratch=$(mktemp -d /var/tmp/pms-next-agent.XXXXXX)
export TMPDIR="$scratch" YARN_CACHE_FOLDER="$scratch/yarn"
node tools/pms/qualify-next-turbopack-agent.mjs /path/to/packed-consumer "$scratch/evidence"
```

The host descriptor keeps the registry digest. The probe expects a null registry
digest in the public `consult` identity and the `check` document. While the
strict build is held, `diagnostics.compare` compares the clean revision to its
own empty baseline. The report records both revision identities and the empty
comparison page.

The aggregate check binds each saved agent report to the Node version,
executable and consumer root recorded by the lane. It matches the dev session
and both strict builds to their coordinator traces by command, supervisor,
project, session and revision. Each strict trace must record public framework
completion, successful build exit and publication in that order. The clean build
starts without a generation. The unchanged rebuild must retain its generation,
artifact revision, digest and members in the new session. The fixture's command
journal records a SHA-256 digest of the command label, cell result and
coordinator events before aggregation. This distinguishes the designated rebuild
from the A/B trials even when a supervisor PID is reused.

The strict owner grants only `consult`. During the held build, each candidate
operation must report the missing `simulate` grant and preserve canonical state.

The report includes the held strict registry outcomes and four strict rebuild
trials in idle, loaded, loaded, idle order. Each trial starts with a cold Next
cache and an existing generation. The loaded trials run two authenticated
clients that alternate `session.status` and `check`. The probe reports total and
post-release wall time and sampled peak supervisor RSS and heap used. The four
trials provide observations for the qualification runner's load and Node
version. They define no performance threshold.

The bridge checks use Linux procfs. The bridge-disabled coordinator lease test
covers process exclusion and recovery after process death. It exercises the TCP
fallback when run on macOS.
