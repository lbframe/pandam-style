# PandamStyle Alpha 3 reference index

Load only the page needed for the current task. Workflow rules live in the
[`agent-*.md` contracts](../agent-use.md), not in this API index.

| Question | Read |
| --- | --- |
| How do I build or change a component? | [agent-use](../agent-use.md), and no page of this directory |
| How do I write the definition: tokens, property domains, conditions, themes, recipes, slots, compound variants, `patternStyles()`? | [Definition format](definition-format.md) |
| Which layout patterns can a definition add, what replaces a pattern of another library, and when is a bundle, a recipe or a pattern right? | [Layout patterns](layout-patterns.md) |
| How does a selection of a recipe change with the width? | [Responsive recipes](responsive-recipes.md) |
| How do I test a component with Vitest, and what does a test prove? | [Component tests](component-tests.md) |
| How do projects share tokens, recipes and files in a package, and what does a refusal of a package ask for? | [Design-system packages](packages.md) |
| How do I share React components with their styles in a package, in one repository or from a registry? | [Component packages](component-packages.md) |
| Which property values and composite forms does the definition approve? | [Property values](property-values.md) |
| What changes for a project of an earlier version of PandamStyle? | [Changes between versions](version-changes.md) |
| How do I ask for the vocabulary, call an operation, select its record, or read its exit status? | [Agent CLI reference](agent-cli.md) |
| What compiler SDK, config helpers, diagnostics, host option types and operations exist, and what do they answer? | [Compiler and host API reference](compiler-api.md) |

The packages hold the source of these pages. When a page and the installed version
disagree, the installed version is right: read the types in
`node_modules/@pandamstyle/compiler/types/index.d.ts`, the generated module of the
project, and the record of the operation.
