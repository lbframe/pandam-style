![PandamStyle Alpha 1](assets/pandamstyle-alpha1-banner.webp)

# PandamStyle

PandamStyle is a constrained styling language and compiler exclusively for
AI/LLM agents. It lets agents
compose interfaces from design-system semantics instead of inventing
arbitrary micro-design.

**Agents compose. PandamStyle enforces the design system.**

## Install with your agent

Paste this into your coding agent:

```text
Install PandamStyle in this project by following:
https://github.com/lbframe/pandam-style/blob/v0.1.0-alpha.2/docs/agent-install.md
```

The link names the version that npm has. The guide of `main` is for the next one.

## What your agent can do

- Build interfaces with PandamStyle.
- Compose from tokens, styles, recipes, slot recipes, compound variants,
  patterns, and themes.
- Follow an existing design system rather than inventing visual values.
- Compile, diagnose, and repair invalid PandamStyle output.
- Install for a qualified host while preserving the current styling system.
- Audit a project, plan and execute a migration, and benchmark before and after.

## Start here

Read the [PandamStyle skill](.agents/skills/pandamstyle/SKILL.md). To build or
change a component, it names one page, [agent-use](docs/agent-use.md). It routes any
other task to one guide and one workflow record. In a project that has the packages, read
the copy of the installed version instead:
`node_modules/@pandamstyle/agent/skills/pandamstyle/SKILL.md`.

## Supported stacks

The combinations below are the Alpha 3 host support boundary. The exact
versions and modes matter; compatibility with a package's peer range does not
qualify other versions or bundlers. See the [installation contract](docs/agent-install.md)
for required commands and configuration.

| Stack | Status | Qualified scope |
| --- | --- | --- |
| Vite 8 / Rolldown (tested with Vite 8.3.1) | Supported | Development edits and HMR, production, SSR, source maps |
| Next.js 16 / webpack (tested with 16.3.8) | Supported | Development, production, SSR, source maps |
| Next.js 16 / Turbopack (tested with 16.3.8) | Compatibility-tested | Semantic development and fresh-build equivalence; this is not a general Turbopack production qualification |
| Rsbuild 2.2.11 / Rspack 2.2.8 | Supported | Local and global edits, production, maps, recovery and full-reload policy |
| Other host, bundler, or major-version combinations | Not yet qualified | Do not infer support from package dependency compatibility |

The supported Next.js projects use the App Router. The Pages Router is not supported.

## What the compiler decides

The design system defines the vocabulary, and you compose it. The compiler checks
tokens, recipes, slots, compound variants, patterns, themes and conditions
against the definition, generates the types, and answers a violation with a
structured diagnostic. A running Project Service takes each saved file as a new
revision, so generate, check and repair in small steps.

## Alpha status

The sources are those of `0.1.0-alpha.3`, a candidate that is not published: npm has
`0.1.0-alpha.2`. The [candidate note](docs/release/alpha3.md) says how to build, install
and check its archives. To move a project to it, read
[Changes between versions](docs/reference/version-changes.md).

The API and the behavior of PandamStyle can change before a stable release. Do not
describe it as production-stable. Report a defect with
the package versions, the host, the operation and its envelope in
[GitHub issues](https://github.com/lbframe/pandam-style/issues), when your task
authorizes that.

## Performance reference

The retained [Alpha 1 reference dataset](benchmarks/alpha1-reference.json)
contains synthetic compiler-workload measurements with their method and
environment metadata. They are reference results for those workloads, not
host-visible application latency or predictions for another project.

## Agent documentation

The [skill](.agents/skills/pandamstyle/SKILL.md) lists the guide of each intent, and
the [reference index](docs/reference/README.md) the page for each question. Load
only the one that the task needs. `@pandamstyle/agent` ships all of them.

For agents developing PandamStyle itself, start with [AGENTS](AGENTS.md), the
[product contract](docs/PRODUCT.md), and [catalog maintenance](docs/agentdoc.md).
