# PandamStyle Alpha 3 candidate

**Version:** `0.1.0-alpha.3`. **Candidate, not published.** npm has `0.1.0-alpha.2`.
The project owner approves each publication in writing, for one version
([#459](https://github.com/lbframe/pandam-style/issues/459) has the last one). Until then
no tag, GitHub release or dist-tag names this version.
The install link of the [README](../../README.md#install-with-your-agent) names the published
version: a publication changes it to its own tag.

The [Alpha 2 notes](alpha2.md) stay valid for `0.1.0-alpha.2`.
[Changes between versions](../reference/version-changes.md) is the guide for a project that
moves to this version, and the [changelog](../../CHANGELOG.md) lists every change by area.

## What is new since Alpha 2

| Area | Ticket |
| --- | --- |
| Order of conditions, fallback values, `null` as a removal | #62 |
| Animation names from `keyframes` resources, motion, transitions and transforms | #63, #64 |
| Global rules, a reset, font faces and counters | #65 |
| Font features, lists, generated content and writing modes | #66 |
| Font files, images, addresses and variables of the host | #67 |
| Responsive selections of a recipe | #68 |
| Seven more layout patterns | #69 |
| Design systems shared as packages | #70 |
| One verdict of the types and the compiler | #74 |
| Incremental builds that give the bytes of a new process | #75 |
| Variables only for tokens that something reads | #76 |
| One order of the border records and their parts | #595 |

The hosts and modes are those of the
[installation contract](../agent-install.md#qualified-hosts). They did not change.

## The candidate archives

This is the one place that says how the archives are made and used. A test, a measure or a
migration of the candidate installs these archives, never the packages of the workspace.

### Make them

From a clean tree at the commit to test, with the dependencies of `yarn.lock` installed:

```sh
node tools/pms/package-qualification.js --candidate-archives <output>
```

`--offline` after `--candidate-archives` makes `npm install` read its cache only. The
output has:

- `removal-gate-archives/`: the six archives, by package and version.
- `candidate.v1.json`: the version, the commit, its tree, the toolchain, and for each archive
  its SHA-256, its npm integrity and the size and SHA-256 of each file.
- `report.json`: the result of each check.

The record has no time and no path. Two runs on one commit, from two directories, give
the same archives and the same record when Node.js, npm, zlib and the `umask` are the
same. Another zlib or `umask` gives an archive with other bytes: then the digest of the
archive differs, and those of its files do not.

### Check them

```sh
node tools/pms/candidate-record.js archives <candidate.v1.json> <directory with the archives>
node tools/pms/candidate-record.js installed <candidate.v1.json> <project>
```

The first refuses a changed, missing or added archive. The second reads each copy of the six
packages in `node_modules` of the project, nested ones and those of pnpm too. It refuses
another version, a changed, missing or added file, and a link that leaves the project, such
as one to the workspace. Run it before a test and write the `commit` and the digests with
the result.

### What a later fix makes void

- A commit that changes a packed file gives other archives. Make them again, and write a new
  record. Never edit an archive or a record.
- A result holds for the digests that it names. When the archive of `core` or
  `compiler` changes, each result with the old one is void. When the archive of a host or of
  `agent` changes, the results that used that package are void.
- A commit that changes no packed file gives the same archives with another `commit` in the
  record. The results stay valid. Compare the digests to prove it.
- The release workflow does not take these files. It publishes what the `tests` run of the
  release commit packed. Compare the digest of each file with the record.

### What is checked, and where

| Check, on the installed archives unless it says otherwise | Where |
| --- | --- |
| Clean tree, exact pins, exports, licences and notices, no added file, no test, no private path, no secret. On the archives | The command |
| Each file against the archive and the record, without the workspace | The command |
| Each entry imports, each executable answers, the types of each entry | The command |
| Two source maps that lead to a source, a font file and an image of a definition | The command |
| [The removal gate](../../tools/README.md#removal-gate) | The command |
| Each of these refuses a wrong archive | CI, `tests`, job `static` |
| Install from the registry, the types in the projects of each host, the SDK, the agent and its MCP server, each host mode in development and production | CI, `tests`, job `pandamstyle-packages` and the host jobs |

The command starts no host and no browser. A green command is not a release qualification.
