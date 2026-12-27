# Issue #425: The browser data that the compiler pins is replaced by the application's when both are installed

State: OPEN. Labels: -. Opened 2026-12-27T00:12:32Z, closed -.

## Problem

`packages/compiler/package.json` pins `caniuse-lite`, `electron-to-chromium`, `baseline-browser-mapping` and `browserslist`, and `packages/compiler/src/targets/resolve.js` says that profiles are resolved "with the exact-pinned" packages. An application that has another `caniuse-lite` at its root breaks this without a word.

`next@16.3.8` brings `caniuse-lite@1.0.30001816`. npm then installs:

```
node_modules/browserslist                                        4.28.0
node_modules/caniuse-lite                                        1.0.30001816
node_modules/@pandamstyle/compiler/node_modules/caniuse-lite     1.0.30001799   (the pin, not used)
```

`browserslist` is hoisted, so it loads the `caniuse-lite` beside it. `installedReaders()` follows it (`fromList.resolve(...)`), so the record is honest about what was loaded (`data.pinned` is false), but nothing reports it and the pin has no effect.

## Consequence

The same project, configuration and compiler give a different target resolution, so different `manifest.json`, `artifacts.json`, `build-report.json` and generation digests, according to the neighbours in `node_modules`. With a query such as `last 2 versions` the browser list itself can differ.

## Evidence

Found by the short trial of the qualification (#20), on 471f87baf403b9d62666083c69064f35aa959bb2. The task `composition-positive-order-summary` failed for the candidate with the three models, and passed for Alpha 1. The only failed check is `generated-untouched`: the grader compiles the project again with its own install, which also holds Next.

Recompiled offline from the retained files of one attempt:

| `caniuse-lite` and `baseline-browser-mapping` at the root | `manifest.json`, `artifacts.json` |
| --- | --- |
| as npm installs them with Next (1816, 2.11.29) | differ from the build of the agent, in digests only: `targets.digest`, `targetRequirements.digest`, `targetsDigest` and what derives from them |
| the versions that the compiler pins (1799, 2.11.23), nothing else changed | identical, byte for byte |

## Expected

- The resolution uses the data that the compiler pins, whatever the application installs, with npm, Yarn and pnpm layouts.
- The recorded identity is still that of the data really used, and the isolated candidate check still gets the same bytes.
- A test installs or builds a layout with another `caniuse-lite` beside a hoisted `browserslist`, and fails without the fix.
- The frozen rules of the evaluation (`benchmarks/agentic`) do not change: the grader is right to compare bytes.

This blocks the qualification pass of #20 and #35.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

