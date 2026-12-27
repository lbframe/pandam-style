# Issue #147: [CE follow-up] Output lease: symlinked outDir created after start allows two writers; lease name visible to other local users

State: OPEN. Labels: -. Opened 2026-10-22T07:28:57Z, closed -.

Parent epic: #39. Found by the AG-02.1 probes (#11, design note in #146, probe P1). The output lease belongs to CE: it is publication state, close to CE-12.2 (#75).

**1. Two writers on one directory (correctness).**
The output lease is keyed on the canonical \`outDir\` at the moment it starts.
1. An owner starts while \`outDir\` does not exist yet.
2. That path later becomes a symlink.
3. A second owner, configured with the symlink's target, then gets its own lease.

Both owners now write to the same directory.

Expected:
- Key the lease on the identity of the directory actually written, re-resolved and checked when the lease is taken and before each publication. Alternatively, refuse to publish when the realpath has changed since the lease was taken, with an explicit diagnostic.
- Add a regression test that reproduces the scenario.

**2. Lease name visible to other local users (low).**
The abstract socket name \`\\0pandamstyle-output-<sha256(outDir)>\` can be listed by any local user through \`/proc/net/unix\` (mode 444). That reveals a hash of the output path and allows probing for collisions in the same network namespace.

Options:
- a per-user namespace in the name, such as a uid prefix;
- a pathname socket in a 0700 runtime directory, which is the model AG-02.1 uses;
- an explicit decision to accept it, with a recorded rationale.

**Notes.**
- Lease exclusion semantics must stay unchanged; it remains writer exclusion only.
- libuv silently truncates pathname socket paths beyond 108 bytes. Any pathname variant must guard this, as AG-02.1 does.
