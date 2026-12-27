# Third-party attribution and source provenance

This file records third-party source used by PandamStyle and reference source
consulted during its development. It is a provenance record, not a legal
opinion. See each source's license text and the retained notices in source
files.

## Facebook StyleX

- Repository: [`facebook/stylex`](https://github.com/facebook/stylex)
- Recorded release: `0.19.1`
- Recorded source commit: `fe0be7f0e76ccc585385f0fa56d9b50053ff9ca2`
- License: MIT; the root [`LICENSE`](LICENSE) carries the Meta Platforms notice.
- PandamStyle use: selected engine helpers were refactored into owned compiler
  modules. Their source headers and file-by-file mapping are preserved in the
  [derived-source provenance map](docs/architecture/phase-4-derived-source-provenance.md).

## Panda CSS reference source

- Repository: [`chakra-ui/panda`](https://github.com/chakra-ui/panda)
- Recorded comparison commit: `1a310482ff18102c44b2a478b7644b064a80d7c6`
- License: MIT; the vendored tree's exact license text is retained at
  [`LICENSES/PANDA-MIT-LICENSE.md`](LICENSES/PANDA-MIT-LICENSE.md).
- PandamStyle use: comparison and design rationale only. The source was not
  absorbed into the compiler. Its license text is retained for attribution.

## Browserslist and its data

The compiler package contains unmodified files of these packages, copied by its
build into `lib/target-packages.v1.json`, `lib/target-browserslist.cjs` and
`lib/target-browserslist-tables.cjs`. The only additions are the wrapper that
loads each file and the notice at the top.

- `browserslist` 4.28.0 ([repository](https://github.com/browserslist/browserslist)), MIT: Query parser and resolver.
  Licence: [`LICENSES/BROWSERSLIST-MIT-LICENSE.txt`](LICENSES/BROWSERSLIST-MIT-LICENSE.txt).
- `caniuse-lite` 1.0.30001799 ([repository](https://github.com/browserslist/caniuse-lite)), CC-BY-4.0: Browser versions, usage, regions and features. Author: Ben Briggs. The data comes from
  [caniuse.com](https://caniuse.com).
  Licence: [`LICENSES/CANIUSE-LITE-CC-BY-4.0-LICENSE.txt`](LICENSES/CANIUSE-LITE-CC-BY-4.0-LICENSE.txt).
- `electron-to-chromium` 1.5.459 ([repository](https://github.com/kilian/electron-to-chromium)), ISC: Chromium version of each Electron release.
  Licence: [`LICENSES/ELECTRON-TO-CHROMIUM-ISC-LICENSE.txt`](LICENSES/ELECTRON-TO-CHROMIUM-ISC-LICENSE.txt).
- `baseline-browser-mapping` 2.11.23 ([repository](https://github.com/web-platform-dx/baseline-browser-mapping)), Apache-2.0: Baseline years and downstream browsers.
  Licence: [`LICENSES/BASELINE-BROWSER-MAPPING-APACHE-2.0-LICENSE.txt`](LICENSES/BASELINE-BROWSER-MAPPING-APACHE-2.0-LICENSE.txt).
- `node-releases` 2.0.27 ([repository](https://github.com/chicoxyzzy/node-releases)), MIT: Node release lists.
  Licence: [`LICENSES/NODE-RELEASES-MIT-LICENSE.txt`](LICENSES/NODE-RELEASES-MIT-LICENSE.txt).

## Notices

Retained source-file copyright and license headers remain alongside the
derived modules. The repository root `LICENSE` covers PandamStyle files; the
Panda comparison license and the licenses of the packages above are copied
without alteration into `LICENSES/`.
