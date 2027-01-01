# Architecture rationale

The [core evolution scope decision of 2026-12-28](architecture/core-evolution-scope-2026-12-28.md)
records the current execution scope of the reviewed plan. The
[decision of 2026-12-31](architecture/core-evolution-scope-2026-12-31.md) leaves out 18 properties
that one of the three browsers lacks. The
[decision of 2027-01-01](architecture/core-evolution-scope-2027-01-01.md) accepts two limits: the
keyword `revert-layer`, and the order of borders in two style resolutions.

## Constraint before composition

The [product contract](PRODUCT.md) makes the design system an authority boundary.
Static recognition, role checks and finite domains allow an agent to compose
approved semantics while the compiler rejects invalid values and provenance.
[ADR 0003](architecture/adr/0003-authoring-api.md) records the authoring choice;
[ADR 0004](architecture/adr/0004-generated-import-model.md) explains why project
vocabulary arrives through an authenticated generated module. Compiler
[policy](../packages/compiler/src/design-system/policy/descriptors.js),
[registry](../packages/compiler/src/design-system/registry/build-system.js)
and [frontend](../packages/compiler/src/frontend/babel/compile-file.js)
implement distinct parts of that boundary.

## Static output and finite execution

[ADR 0005](architecture/adr/0005-runtime-compiler-boundary.md) separates Node-side
source evaluation and CSS extraction from runtime composition. The runtime
operates on already compiled identities and finite recipe data. That keeps
compiler dependencies out of application execution and prevents execution from
becoming an alternate styling language. The
[generated ABI](architecture/generated-design-system-abi-v1.md) describes the
shared contract; [core](../packages/core/src/index.js) owns runtime
reference validation and composition. [ADR 0009](architecture/adr/0009-generated-types-ownership.md)
keeps generated declarations under the same validated definition as the module.

## Revision authority and host lifecycle

Incremental work needs one answer to which source revision was accepted,
validated, staged and committed. [ADR 0006](architecture/adr/0006-single-project-authority.md)
places that authority in the Project Service, implemented by
[api/project.js](../packages/compiler/src/api/project.js) over the
[session](../packages/compiler/src/project/session/index.js) and
[publication transaction](../packages/compiler/src/artifacts/publication/transaction.js).
The [SDK types](../packages/compiler/types/index.d.ts) and
[host types](../packages/compiler/types/host.d.ts) describe exported boundaries.

[ADR 0010](architecture/adr/0010-host-adapter-isolation.md) leaves bundling,
loading, framework lifecycle and HMR with hosts. Hosts consume compiler snapshots
and publication tickets; they do not implement semantic rule maps. This avoids
divergent caches or host-specific publication truth. The accepted ADR discusses
the original Vite/Next boundary; the present Rsbuild integration follows the
same public compiler interface.

An application has one stylesheet, with the rules of every route:
[ADR 0012](architecture/adr/0012-one-stylesheet.md) says why and what it costs.

## Diagnostics and evidence

Structured diagnostics are a versioned agent protocol, as recorded in
[ADR 0008](architecture/adr/0008-diagnostics-protocol.md) and the
[protocol contract](architecture/diagnostics-protocol-v1.md). Exact revision,
coverage, candidates and publication milestones make local repair possible
without treating formatted prose as authority.

The catalog derives topology from manifests/imports and routes related source,
contracts and ADRs. [Catalog maintenance](agentdoc.md) explains its evidence
classes and limitations. Package topology details remain in the existing
[package architecture](architecture/package-architecture-v1.md).
Provenance and retained license obligations follow
[ADR 0007](architecture/adr/0007-donor-deletion-policy.md) and the existing
[derived-source record](architecture/phase-4-derived-source-provenance.md).

### Application check evidence

The [compiler evidence primitives](../packages/compiler/src/agent/evidence.js)
record observations for one check kind at a time. Comparison uses the existing
source revision and publication identities, including the association to the
checked revision. The producer supplies an exact check input digest and an
environment digest with observed tool versions and, when applicable, browser
product and version. A known mismatch makes evidence stale. Otherwise a missing
identity leaves matching unverified. These primitives compare supplied
observations and have no authority to discover or authenticate them. A record
they cannot read is unverified, and a record they can read is not thereby
authentic.

Publication identities in a binding come from the publication receipt or from
an accepted snapshot, where all of them are known. Consult results can redact
them to null. A binding built from such a result is recorded, and is
unverified unless another identity differs.

Only a completed check with an explicit verdict and matching identities yields
a measurement. A pass conflicts with a nonzero exit code. A completed failing
assertion can itself be measured. A compilation verdict covers compilation, and
a capture verdict covers screenshot capture. DOM, accessibility, visual
comparison and behavior each require their own verdict. The declared kind alone
names the measurement, and a report with undeclared fields is invalid. Evidence
can retain failure or partial output independently of any measurement, with up
to 4096 raw bytes per stdout, stderr and artifact, encoded losslessly as base64.
Each retained output records received byte count and prefix truncation. The
retained report is the tool's claim. Only `assessment.measurement` is a result.

A null browser states that the check used no browser. It does not mean that the
browser was not observed: an executor that cannot tell returns no observation.
The accepted origins depend on the kind:

- `screenshot` and `visual-comparison` need a browser. A null browser is a
  missing identity for them, and they are never measured without one.
- `dom`, `accessibility` and `behavior` accept a browser or an environment
  without one, such as an emulated DOM. With a null browser, the measurement
  covers the declared tools only and says nothing about a real browser. Read
  `evidence.binding.environment.browser` to tell the two apart. An agent reads
  `identities.browser` in the result of `checks.run`.
- `compilation` and `typecheck` usually have a null browser.

The `@pandamstyle/compiler/agent` entry exposes
[`createApplicationCheckCollector`](../packages/compiler/types/agent.d.ts)
for an in-process host only. The host supplies project-declared IDs and kinds, a
task-scoped authorization decision and an executor. A request selects an ID and
exact revision. It cannot supply commands, arguments or capabilities. The
collector chooses no command and starts no process. The host is
responsible for constraining the executor, attesting the inputs actually used
and keeping secrets out of retained output.

The collector resolves the ID, then the executor, then the authorization. An
undeclared ID is therefore reported as `check-not-declared` even to a caller
that would be denied. A host that relays requests from a less trusted caller
must decide whether to pass this difference on. Authorization is asked again
before each executor call and before output is returned. After a revocation the
result is `denied` and carries no output.

The Project Service must already have accepted a snapshot for the current
revision with retention enabled. An invalid revision has none and cannot be
measured. The executor receives the immutable canonical files and transformed
modules from that snapshot, not files read again from the disk. Its actual run
observation must agree with observations before and after the check. The
An executor that starts its browser with the check sets `browserFrom: 'run'`:
the collector then takes the browser from the run observation alone, and
compares every other identity as before. The
collector binds the input digest to the check ID and snapshot ID and rechecks
the Project Service after execution. Known mismatches invalidate the
measurement and missing observations leave it unverified. When the first
observation is missing, the check does not run. A screenshot pass also requires
capture bytes. A returned assessment covers the point of collection. Collect
again to verify after a change.

Each collector admits one in-flight check and applies a bounded deadline. At
the deadline it seals retained output and signals cancellation. The result then
depends on how far the collection went:

- `unavailable` with `check-timeout`: the deadline passed in the collector's own
  steps, before the check ran.
- `unavailable` with `observation-timeout`: the first observation did not
  settle, and the check did not run.
- `collected` with an `incomplete` report: the check had started. Output so far
  is kept. If the check had already reported, its exit status and limitations
  are kept and its verdict is dropped.

An executor that throws or returns an invalid report gives a `failed` report
without an exit status, with the output written so far. Limitations never make a
report invalid by their length or number. The evidence keeps up to 8 entries of
up to 512 bytes each, counted in their JSON form: longer text ends with `…`, a
last entry states that others were omitted, and empty entries are dropped.

The executor owns process cleanup. A timed-out executor holds the collector's
slot until it settles, and its late result is discarded. If it never settles,
every later request to that collector returns `collector-busy`. The collector
has no reset: the host stops the work it started, then creates another
collector. The accepted snapshot is not pinned meanwhile, and the session and
other collectors stay usable.

The operation registry does not expose the collector. It has `checks.run`, which
the development servers of Vite and Rsbuild serve with the grant `run-checks`:
an executor of the compiler starts a command that the project declares, and the
agent gets a closed projection of the result. The whole evidence stays with the
project. See [declared checks](architecture/ag-09.2-declared-checks.md). One Vite
test runs such a check in a real browser. The Next adapters serve none.

`migration.plan` and `migration.apply` use the same candidate worker, journal,
disk store and host step as `repair.apply`, for a batch that the agent wrote.
`measurement.collect` reads what the owner recorded and runs nothing. See the
[operational workflows](architecture/ag-11.1-operational-workflows.md).
