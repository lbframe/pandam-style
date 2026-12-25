# Repository tools

The tools in this directory support PandamStyle development and qualification.

- `tools/pms/` contains the official verifier's reporting, test discovery,
  package closure, and evidence helpers.
- `tools/semantic-oracle/` runs the independently inventoried semantic cases.
- `tools/pilot/` packs the owned packages and installs them into the Vite
  qualification app outside the workspace.
- `tools/husky/` contains the local commit hooks.
- `tools/eslint/` contains lint support used by the repository.
- `tools/coverage/` contains the CE-00.2 declaration classifier, calibrated
  against the reported consumer baseline. It measures policy coverage only, not
  rendering; see its [README](coverage/README.md).
- `tools/baselines/` contains the CE-00.3 tooling for the frozen Alpha 1
  baseline epoch: the digest-bound archive store, measurement workloads and
  harness, and the non-regression budget gate; see its
  [README](baselines/README.md).
- `tools/targets/` contains the CE-01.1 browser-target generators and reports:
  `build-compat-data.mjs` regenerates the bundled BCD 8.1.6 compat data,
  `measure-floor.mjs` measures and freezes the default profile floors,
  `build-builtin-resolutions.mjs` precomputes the built-in profiles' browser
  lists (all three take `--check` to require byte identity), and `impact.mjs`
  reports target
  outcomes for the CE-00.2 corpus, both Wacando sets and the compiler's output
  (`--profiles <json>` selects enforced targets). Two CE-01.2 design reports
  back the [transformation-stage note](../docs/architecture/ce-01.2-transformation-stage.md):
  `transform-needs.mjs` evaluates the #45 transformation families and a prefix
  sweep at the O13 minimum and default floors (`--json`), and
  `lightningcss-probe.mjs` runs the Vite-installed Lightning CSS on the same
  probes.

- `tools/policy/` contains the CE-02.1 property-descriptor tools:
  `build-recognized.mjs` regenerates the recognized property names
  (`packages/compiler/src/design-system/policy/recognized.v1.json`) from the
  CE-00.1 registry (`--check` requires byte identity);
  `alpha1-equivalence.mjs --alpha1 <closure>` compiles the same probes with an
  installed Alpha 1 compiler (such as the CE-00.3 store closure, read only)
  and the workspace build, and fails on any difference other than the
  CE-02.1 rule suffixes; `measure-catalog.mjs [--base <root>] [--definition
  <design.mjs>]` reports the catalog's bundle bytes and heap/RSS costs in the
  built compiler, with no verdict.

## Packed surface qualification

Run `node tools/pms/package-qualification.js --packed-surface <output-dir>`
after installing workspace dependencies. The command builds the compiler,
packs core, compiler and Vite, and exercises the installed Vite client in a
temporary consumer with a browserless DOM and HMR fixture. `report.json` records
SHA-256 digests for the [AG-13.1 inventory](../docs/architecture/ag-13.1-surface-inventory.v1.json),
the archives and the observed client, plus inventory entries that still need
proof. The command exits nonzero if a required
input or observation is missing, the overlay is present, or CSS HMR no longer
applies the revision. AG-13.3 remains open and publication remains blocked until
the remaining AG-13.2 work and qualification of the final tarballs.

The AG-12.1 packed Vite check in the `static` CI job generates a fresh
installation report and runs
`node tools/pms/packed-surface-conformance.mjs <output-dir>/report.json`
from a clean checkout. It checks the report against the current commit, tree
and inventory, then recomputes the two Vite verdicts from the recorded
observations. CI retains the installation report and the versioned conformance
result together. The final tarball row uses `external-evidence-unavailable`
while the two locally observed rows use `passed`.

The same job runs
`node tools/pms/agent-conformance.mjs <output-dir>/report.json` and adds
`proof-matrix.json` to the artifact. The matrix check rebuilds the compiler in
the clean checkout, checks the distributed operation reference against the
compiler registry, and runs the existing registry, protocol, freshness and
audit suites. It records the commit, tree, frozen plan digest, registry and
reference digests, and raw packed report digest. It reuses the packed report
validator for the two Vite observations.

Each passing line names the behavior and evidence it covers. The matrix includes
all frozen plan lots, implemented and planned registry operations, workflows and
host modes. Passing the local check yields a report even when qualification is
`blocked`. The outstanding rows name the evidence required from #29, #31 and #33,
the final tarballs, CSP and runtime, provider evaluations, and independent
review. Add `--require-complete` to exit nonzero while any required row is open.
Run the check with the same Linux prerequisites as the static job and a short,
unique `TMPDIR` such as `$(mktemp -d /var/tmp/pm.XXXXXXXX)` for the audit
fixture's Unix socket.

## Local release-candidate archives

After installing workspace dependencies, run
`node tools/pms/package-qualification.js --candidate-archives <output-dir>`.
Use an output directory dedicated to the run. The command builds the compiler,
packs all six packages and saves the inspected archives alongside `report.json`.
The report records each archive's SHA-256, npm integrity, audited manifest and
file inventory. It checks the common release version, exact internal runtime
dependency pins, required files, exports and executable targets. It also
inspects the packed core's module references and runtime dependency boundary.

The command installs those tarballs in an external fixture with workspace
package sources unavailable and lifecycle scripts disabled. It checks the
installed dependency paths, npm lockfile integrity and installed files against
the archives. The report links the install result to the archive and lockfile
digests and the output retains the lockfile. A failed stage exits nonzero and
leaves later stages marked `not-run`. SDK, CLI, MCP, host modes, static CSS,
CSP, consumer migrations and final release qualification require their own
evidence. Publication remains blocked.

Run the archive mutation fixtures with
`node --test tools/pms/__tests__/candidate-archives.test.mjs`.

## Qualification browser

The semantic oracle and the Next and Rsbuild qualifications launch a system
browser. [`pms/browser.js`](pms/browser.js) resolves it for all of them.

- `PMS_CHROMIUM` names the browser executable. It defaults to
  `/opt/google/chrome/chrome`. The `pandamstyle` CI job sets it to the browser
  it installs; see [CI browser](#ci-browser).
- `PMS_NEXT_CHROMIUM` overrides it for the Next qualification only, for
  example with a profile-storage wrapper.
- The tooling reads the browser identity from `<executable> --version` and
  records the executable, product, version and pin in its reports: the
  semantic oracle in `semantic-oracle.json`, the Next and Rsbuild
  qualifications in their `report.json`.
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

The CI runners have no browser. The `pandamstyle` job installs one with the
scripts in [`pms/ci-browser/`](pms/ci-browser/):

- The browser is Chrome for Testing, at the `version` of
  [`pms/ci-browser.json`](pms/ci-browser.json), from Google's archive
  (`chrome-for-testing-public`). [`fetch.sh`](pms/ci-browser/fetch.sh) accepts
  the archive only if it matches the SHA-256 committed in
  [`chrome-linux64.zip.sha256`](pms/ci-browser/chrome-linux64.zip.sha256). The
  job caches the archive; a cached archive is verified like a downloaded one.
  The cache key is exact, so a corrupt entry is evicted by bumping the key in
  the workflow.
- The runner user cannot install packages, so
  [`build-image.sh`](pms/ci-browser/build-image.sh) builds a local image from
  the [`Dockerfile`](pms/ci-browser/Dockerfile): a digest-pinned Ubuntu 24.04
  base, the browser at `/opt/pms-ci-browser/chrome-linux64/chrome`, and the
  packages the archive's own `deb.deps` file lists. The packages come from the
  Ubuntu archive and are not pinned.
- The workflow steps that launch the browser start their shell through
  [`run.sh`](pms/ci-browser/run.sh), which runs it in that image as the runner
  user, with the runner's work tree, home, tool cache, network and environment.
- The browser keeps its sandbox. `run.sh` explains the one container option
  the sandbox needs. The guarantee rests on three things:
  - A static rule on launch options. A tooling test
    (`pms/__tests__/browser-test.js`) parses every tracked browser launch.
    A Playwright launch must pass a literal `chromiumSandbox: true`, because
    Playwright turns the sandbox off by default. No launch, and no tracked
    script, workflow, Dockerfile or `package.json`, may pass a switch that
    turns the sandbox off. Options the test cannot read fail it.
  - Chrome's own start. When its sandbox is unavailable and no disabling
    switch is passed, Chrome aborts with "No usable sandbox!".
  - A check when the image is built.
    [`sandbox-check.sh`](pms/ci-browser/sandbox-check.sh) fails the job unless
    a renderer runs in another user namespace than its browser process, and
    under more seccomp filters (`Seccomp_filters`, Linux 5.9 and later). The
    container filters every process in it, so an inherited filter is not
    evidence. The check ends with a negative control: a browser launched on
    `about:blank` without its own seccomp filter must be rejected.

To change the CI browser, update `version` in `pms/ci-browser.json` and the
archive checksum together. Update `product` only if the new binary's
`--version` output names another product.

Run the full required qualification from the repository root with
`./verify-pms.sh`. Package publication is handled only after the later release
qualification phase; this repository currently keeps its root workspace
private.
