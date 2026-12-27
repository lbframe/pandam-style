# PandamStyle Alpha 1 reference index

Load only the page needed for the current task. Workflow rules live in the
[`agent-*.md` contracts](../agent-use.md), not in this API index.

| Question | Read |
| --- | --- |
| How do I write consumer styles, and compose recipes, slots, patterns and themes? | [agent-use](../agent-use.md) |
| What belongs in the system definition? How do tokens, visibility, conditions and themes work? | [Design-system reference](design-system.md) |
| What does a property admit? How do I declare a recipe, slots or compound variants? | [Authoring reference](authoring.md) |
| How do I call an operation, select its record, or read its exit status? | [Agent CLI reference](agent-cli.md) |
| What compiler SDK, config helpers, diagnostics, host option types and operations exist, and what do they answer? | [Compiler and host API reference](compiler-api.md) |

The packages hold the source of these pages. When a page and the installed version
disagree, the installed version is right: read the types in
`node_modules/@pandamstyle/compiler/types/index.d.ts`, the generated module of the
project, and the record of the operation.
