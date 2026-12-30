#!/usr/bin/env bash
# Install the browser engines of engines.mjs, at their exact versions.
#
# The npm registry gives the packages, and Playwright downloads the browsers of
# its own release. Nothing is done when the directory has them already.
#
# Usage: install-engines.sh <directory>
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${1:?usage: install-engines.sh <directory>}"

mkdir -p "$DIR"
cd "$DIR"
STAMP="$(sha256sum "$HERE/engines.mjs" "$HERE/install-engines.sh" | cut -d ' ' -f 1)"
if [ "$(cat installed 2> /dev/null)" = "$STAMP" ]; then exit 0; fi

export PLAYWRIGHT_BROWSERS_PATH="$PWD/browsers"
# Two releases share the directory: neither removes what it does not use.
export PLAYWRIGHT_SKIP_BROWSER_GC=1
[ -f package.json ] || echo '{"private":true,"type":"module"}' > package.json
mapfile -t packages < <(node --input-type=module -e '
  import { pathToFileURL } from "node:url";
  const { ENGINE_PACKAGES } = await import(pathToFileURL(process.argv[1]));
  for (const [alias, spec] of Object.entries(ENGINE_PACKAGES))
    console.log(`${alias}@npm:${spec}`);
' "$HERE/engines.mjs")
npm install --save-exact --no-audit --no-fund --loglevel=error --ignore-scripts "${packages[@]}"
node node_modules/playwright/cli.js install firefox webkit
node node_modules/playwright-floor/cli.js install webkit
# It checks the archive against the checksums that the package has.
node node_modules/electron/install.js
# The libraries that both releases name for their browsers on Ubuntu 24.04.
node -e '
  const names = ["playwright", "playwright-floor"].flatMap((alias) => {
    const { deps } = require(`${process.cwd()}/node_modules/${alias}/lib/server/registry/nativeDeps.js`);
    const { firefox, webkit, tools } = deps["ubuntu24.04-x64"];
    return [...firefox, ...webkit, ...tools];
  });
  console.log([...new Set(names)].sort().join("\n"));
' > packages.txt
echo "$STAMP" > installed
