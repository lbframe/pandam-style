# @pandamstyle/compiler

PandamStyle's compiler, design-system authoring API, diagnostics, and
revision-based Project Service. The package also provides the `pms-build`
binary for explicit build workflows. An agent builds a project without a host with
the operations `check` and `publish` of `@pandamstyle/agent`.

This package is part of **PandamStyle Alpha 1** (`0.1.0-alpha.1`). Its API and
behavior may evolve before a stable release. Read the skill of `@pandamstyle/agent` at this version first:
`node_modules/@pandamstyle/agent/skills/pandamstyle/SKILL.md`. It routes each task
to one guide.

Host integrations are published separately as `@pandamstyle/vite`,
`@pandamstyle/next`, and `@pandamstyle/rsbuild`.
