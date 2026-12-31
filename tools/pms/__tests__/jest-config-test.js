/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The root Jest configuration must stay NARROW.
 *
 * Phase B added it because running Jest from the repository root - which is how
 * a cross-package change gets checked - crawled `evidence/`, where
 * `tools/pilot/run-pilot.sh` unpacks a build on every pilot run. The module map
 * then found TWO packages answering to `@pandamstyle/compiler`: the real
 * workspace package and the unpacked copy. Resolution failed with
 * `_assertNoDuplicates`, and every test that loads a design-system definition
 * died on a module map that had nothing to do with what it was testing.
 *
 * Two failure modes follow from that, and this file covers both:
 *
 *   too NARROW   a legitimate source test stops being discovered, and the run
 *                reports a smaller, greener suite than the repository has. A
 *                green run that silently stopped testing something is the
 *                failure mode nobody notices.
 *   too WIDE     a generated tree comes back, the duplicate package returns, and
 *                the whole suite dies on a directory that is not source.
 *
 * So the assertions are two-sided: the generated trees ARE excluded, and the
 * real test surfaces ARE still discovered.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  assertUniqueWorkspacePackageNames,
} = require('../workspace-package-manifests');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const config = require(path.join(REPO_ROOT, 'jest.config.js'));
const { DX_SUITES } = require('../test-results');
const semanticConfig = require(
  path.join(REPO_ROOT, 'tools/semantic-oracle/jest.config.js'),
);

/** Runs Jest at the root and returns its `--listTests` output. */
function listTests(extraArgs = []) {
  const out = execFileSync(
    process.execPath,
    [
      path.join(REPO_ROOT, 'node_modules', 'jest', 'bin', 'jest.js'),
      '--listTests',
      ...extraArgs,
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map((l) => path.relative(REPO_ROOT, l).split(path.sep).join('/'));
}

describe('the root jest configuration excludes the generated trees', () => {
  test('every excluded tree is named in an ignore pattern', () => {
    // The four directories that hold generated or vendored work rather than
    // source. Each one is named here so that deleting an ignore is a test
    // failure rather than a surprise on the next pilot run.
    const patterns = [
      ...(config.modulePathIgnorePatterns ?? []),
      ...(config.testPathIgnorePatterns ?? []),
      ...(config.watchPathIgnorePatterns ?? []),
    ].join('\n');
    for (const dir of ['evidence/', '.pms-bench/', 'examples/', '.unpacked/']) {
      expect(patterns).toContain(dir);
    }
  });

  test('no discovered test lives under an excluded tree', () => {
    const tests = listTests();
    expect(tests.length).toBeGreaterThan(0);
    for (const test of tests) {
      expect(test.startsWith('evidence/')).toBe(false);
      expect(test.startsWith('examples/')).toBe(false);
      expect(test.includes('/.unpacked/')).toBe(false);
    }
  });

  test('the duplicate package is not in the module map', () => {
    // Only package.json files in the root package manager's declared workspace
    // inventory are live packages. Historical tarball extracts under evidence
    // are immutable records and are not current workspace candidates.
    const packages = assertUniqueWorkspacePackageNames(REPO_ROOT);
    const found = packages
      .filter((item) => item.name === '@pandamstyle/compiler')
      .map((item) => item.manifestPath);
    expect(found).toEqual(['packages/compiler/package.json']);
  });

  test('archived manifests are excluded while duplicate live workspaces fail', () => {
    const fixture = fs.mkdtempSync(
      path.join(os.tmpdir(), 'pms-workspace-manifest-inventory-'),
    );
    const writePackage = (relativePath, name) => {
      const file = path.join(fixture, relativePath);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ name }) + '\n');
    };

    try {
      fs.writeFileSync(
        path.join(fixture, 'package.json'),
        JSON.stringify({ name: 'fixture', workspaces: ['packages/*'] }) + '\n',
      );
      writePackage('packages/compiler/package.json', '@pandamstyle/compiler');
      writePackage(
        'evidence/phase-10/archive/package/package.json',
        '@pandamstyle/compiler',
      );

      const packages = assertUniqueWorkspacePackageNames(fixture);
      expect(
        packages
          .filter((item) => item.name === '@pandamstyle/compiler')
          .map((item) => item.manifestPath),
      ).toEqual(['packages/compiler/package.json']);

      writePackage(
        'packages/compiler-copy/package.json',
        '@pandamstyle/compiler',
      );
      expect(() => assertUniqueWorkspacePackageNames(fixture)).toThrow(
        /DUPLICATE_WORKSPACE_PACKAGE_NAMES: @pandamstyle\/compiler: packages\/compiler\/package\.json, packages\/compiler-copy\/package\.json/,
      );
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  });
});

test('the semantic oracle does not ignore the deleted donor checkout', () => {
  expect(semanticConfig.modulePathIgnorePatterns).not.toContain(
    '<rootDir>/upstream/',
  );
});

describe('the root jest configuration is not a broad ignore', () => {
  test('the real test surfaces are still discovered', () => {
    const tests = listTests();
    // A representative from each maintained surface. If an ignore pattern grows
    // by accident, one of these goes missing and the run reports a smaller
    // suite than the repository has.
    const expected = [
      'packages/compiler/__tests__/pandamstyle/agent-result-test.js',
      'packages/compiler/__tests__/pandamstyle/agent-dirty-input-test.js',
      'packages/compiler/__tests__/pandamstyle/incremental-publication-test.js',
      'packages/compiler/__tests__/pandamstyle/watcher-provider-test.js',
      'packages/compiler/__tests__/engine-absorption-test.js',
      'packages/core/__tests__/core-test.js',
      'tests/semantic/__tests__/browser-test.js',
      'tools/pms/__tests__/test-counts-test.js',
    ];
    for (const file of expected) {
      expect(tests).toContain(file);
    }
  });

  test('every migrated PandamStyle suite remains discoverable', () => {
    const tests = listTests();
    const inventory = JSON.parse(
      fs.readFileSync(
        path.join(
          REPO_ROOT,
          'docs/architecture/phase-5-test-migration-inventory.json',
        ),
        'utf8',
      ),
    );
    const expected = inventory.records
      .filter((record) => record.kind === 'test')
      .map((record) => record.newPath)
      .sort();
    const discovered = tests
      .filter((file) => file.startsWith(`${inventory.newOwnedRoot}/`))
      .sort();
    expect(expected).toHaveLength(inventory.counts.tests);
    expect(discovered).toEqual(
      [
        ...expected,
        'packages/compiler/__tests__/pandamstyle/accepted-snapshot-test.js',
        'packages/compiler/__tests__/pandamstyle/phase-6-design-system-test.js',
        'packages/compiler/__tests__/pandamstyle/phase-6-7-reconciliation-test.js',
        'packages/compiler/__tests__/pandamstyle/phase-15-convergence-test.js',
        'packages/compiler/__tests__/pandamstyle/phase-15a-recipes-test.js',
        'packages/compiler/__tests__/pandamstyle/phase-15b-patterns-host-test.js',
        'packages/compiler/__tests__/pandamstyle/phase-15b-patterns-test.js',
        'packages/compiler/__tests__/pandamstyle/phase-15c-themes-types-test.js',
        'packages/compiler/__tests__/pandamstyle/global-incremental-test.js',
        'packages/compiler/__tests__/pandamstyle/local-publication-test.js',
        'packages/compiler/__tests__/pandamstyle/metadata-authority-test.js',
        'packages/compiler/__tests__/pandamstyle/metadata-classes-test.js',
        'packages/compiler/__tests__/pandamstyle/metadata-diagnostics-test.js',
        'packages/compiler/__tests__/pandamstyle/metadata-ingress-test.js',
        'packages/compiler/__tests__/pandamstyle/metadata-privacy-test.js',
        'packages/compiler/__tests__/pandamstyle/metadata-roundtrip-test.js',
        // AG-03.2 semantic projections and invalidation.
        'packages/compiler/__tests__/pandamstyle/definition-fingerprints-test.js',
        'packages/compiler/__tests__/pandamstyle/semantic-invalidation-test.js',
        'packages/compiler/__tests__/pandamstyle/semantic-projections-test.js',
        'packages/compiler/__tests__/pandamstyle/token-edit-work-test.js',
        // AG-06.1 actionable diagnostics.
        'packages/compiler/__tests__/pandamstyle/actionable-diagnostics-test.js',
        'packages/compiler/__tests__/pandamstyle/diagnostic-contracts-test.js',
        'packages/compiler/__tests__/pandamstyle/diagnostic-privacy-test.js',
        'packages/compiler/__tests__/pandamstyle/published-fields-test.js',
        'packages/compiler/__tests__/pandamstyle/definition-diagnostics-test.js',
        'packages/compiler/__tests__/pandamstyle/pattern-diagnostics-test.js',
        'packages/compiler/__tests__/pandamstyle/style-channel-diagnostics-test.js',
        'packages/compiler/__tests__/pandamstyle/candidate-babel-targets-test.js',
        'packages/compiler/__tests__/pandamstyle/candidate-compiler-graph-test.js',
        'packages/compiler/__tests__/pandamstyle/candidate-determinism-test.js',
        'packages/compiler/__tests__/pandamstyle/candidate-loader-proof-test.js',
        'packages/compiler/__tests__/pandamstyle/candidate-operations-test.js',
        'packages/compiler/__tests__/pandamstyle/candidate-target-data-test.js',
        'packages/compiler/__tests__/pandamstyle/candidate-worker-jobs-test.js',
        'packages/compiler/__tests__/pandamstyle/project-candidate-test.js',
        // AG-07.2 verified repairs.
        'packages/compiler/__tests__/pandamstyle/verified-repairs-test.js',
        'packages/compiler/__tests__/pandamstyle/impact-limitations-test.js',
        'packages/compiler/__tests__/pandamstyle/shared-definition-impact-test.js',
        'packages/compiler/__tests__/pandamstyle/skipped-revision-test.js',
        'packages/compiler/__tests__/pandamstyle/transaction-backup-test.js',
        'packages/compiler/__tests__/pandamstyle/source-map-test.js',
        // CE-01.1 browser targets.
        'packages/compiler/__tests__/pandamstyle/targets-capability-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-catalog-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-incremental-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-outcome-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-pinned-packages-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-policy-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-project-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-resolution-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-subfeature-test.js',
        // AG-01.1 agent operation registry and machine protocol.
        'packages/compiler/__tests__/pandamstyle/agent-freshness-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-paging-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-protocol-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-reachability-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-registry-test.js',
        // AG-12.1 refusals of every operation, static CSS and no provider.
        'packages/compiler/__tests__/pandamstyle/agent-shared-refusals-test.js',
        'packages/compiler/__tests__/pandamstyle/provider-isolation-test.js',
        'packages/compiler/__tests__/pandamstyle/static-css-csp-test.js',
        // Guardrails: generated wrong definitions and pages.
        'packages/compiler/__tests__/pandamstyle/hostile-definitions-test.js',
        'packages/compiler/__tests__/pandamstyle/hostile-pages-test.js',
        // CE-04.1 layout domains, their geometry and the parity with `main`.
        'packages/compiler/__tests__/pandamstyle/layout-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/layout-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/layout-geometry-test.js',
        // CE-04.3 scrolling and data layouts, their geometry and parity.
        'packages/compiler/__tests__/pandamstyle/scroll-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/scroll-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/scroll-geometry-test.js',
        // CE-04.2 grid vocabulary, its geometry and the parity with `main`.
        'packages/compiler/__tests__/pandamstyle/grid-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/grid-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/grid-geometry-test.js',
        // CE-05.4 media, shapes and SVG paint, the browser comparison and the
        // parity with `main`.
        'packages/compiler/__tests__/pandamstyle/media-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/media-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/media-geometry-test.js',
        // CE-01.2 transformation stage.
        'packages/compiler/__tests__/pandamstyle/host-css-corpus-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-transform-browser-test.js',
        'packages/compiler/__tests__/pandamstyle/targets-transform-test.js',
        // #130 Babel path-cache eviction.
        'packages/compiler/__tests__/pandamstyle/babel-path-cache-test.js',
        // #480 modules a full compile loads and prints.
        'packages/compiler/__tests__/pandamstyle/compile-loading-test.js',
        // CE-02.1 property descriptors.
        'packages/compiler/__tests__/pandamstyle/property-descriptors-test.js',
        'packages/compiler/__tests__/pandamstyle/property-domains-test.js',
        // CE-02.2 grammar and finite numeric domains.
        'packages/compiler/__tests__/pandamstyle/grammar-webref-test.js',
        'packages/compiler/__tests__/pandamstyle/manifest-v2-reader-test.js',
        'packages/compiler/__tests__/pandamstyle/migration-examples-test.js',
        'packages/compiler/__tests__/pandamstyle/numeric-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/numeric-token-facts-test.js',
        'packages/compiler/__tests__/pandamstyle/value-grammar-test.js',
        // CE-02.2 PR B value safety and incremental validity.
        'packages/compiler/__tests__/pandamstyle/value-safety-test.js',
        'packages/compiler/__tests__/pandamstyle/ce022-invalidation-test.js',
        // CE-02.3 composite normalization.
        'packages/compiler/__tests__/pandamstyle/composite-normalization-test.js',
        // CE-03.1 typed scalar tokens.
        'packages/compiler/__tests__/pandamstyle/scalar-tokens-test.js',
        // CE-03.2 named resources.
        'packages/compiler/__tests__/pandamstyle/resources-test.js',
        // CE-03.3 conditional tokens and nested themes.
        'packages/compiler/__tests__/pandamstyle/conditional-tokens-test.js',
        // CE-06.1 text domains, their line layout and the parity with `main`.
        'packages/compiler/__tests__/pandamstyle/text-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/text-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/text-layout-test.js',
        'packages/compiler/__tests__/pandamstyle/text-reset-test.js',
        'packages/compiler/__tests__/pandamstyle/border-cascade-test.js',
        'packages/compiler/__tests__/pandamstyle/border-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/border-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/border-order-test.js',
        'packages/compiler/__tests__/pandamstyle/focus-treatment-test.js',
        // CE-05.3 interaction rows, real controls and the parity with `main`.
        'packages/compiler/__tests__/pandamstyle/interaction-controls-test.js',
        'packages/compiler/__tests__/pandamstyle/interaction-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/interaction-domains-test.js',
        // CE-05.2 layered backgrounds, masks, shadows and effects.
        'packages/compiler/__tests__/pandamstyle/effect-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/effect-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/effect-render-test.js',
        // CE-07.1 canonical conditions.
        'packages/compiler/__tests__/pandamstyle/conditions-test.js',
        // CE-07.2 selectors and relationships.
        'packages/compiler/__tests__/pandamstyle/selectors-test.js',
        // CE-12.3 selective emission.
        'packages/compiler/__tests__/pandamstyle/selective-variables-test.js',
        'packages/compiler/__tests__/pandamstyle/selective-render-test.js',
        // AG-01.2 audit read, compute and materialize.
        'packages/compiler/__tests__/pandamstyle/agent-apply-refusals-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-audit-io-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-audit-test.js',
        // AG-02.1 owner bridge, attach and owner-required.
        'packages/compiler/__tests__/pandamstyle/agent-bridge-attack-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-bridge-bounds-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-bridge-flow-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-bridge-placement-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-bridge-process-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-bridge-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-candidate-refusals-test.js',
        // AG-02.5 client SDK.
        'packages/compiler/__tests__/pandamstyle/agent-client-sdk-test.js',
        // AG-02.1 discover and standalone session.open.
        'packages/compiler/__tests__/pandamstyle/agent-discover-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-standalone-test.js',
        // AG-02.2 owner entry and bridge lifecycle.
        'packages/compiler/__tests__/pandamstyle/agent-bridge-close-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-package-test.js',
        // AG-02.5 machine CLI process contract.
        'packages/compiler/__tests__/pandamstyle/agent-cli-test.js',
        // AG-13.2 publication of a project without a host.
        'packages/compiler/__tests__/pandamstyle/agent-publish-test.js',
        // AG-02.6 MCP server and the conformance table of the three surfaces.
        'packages/compiler/__tests__/pandamstyle/agent-mcp-test.js',
        // AG-09.2 application check evidence and collection.
        'packages/compiler/__tests__/pandamstyle/agent-evidence-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-checks-test.js',
        'packages/compiler/__tests__/pandamstyle/declared-checks-test.js',
        // AG-04.1 consumer vocabulary discovery.
        'packages/compiler/__tests__/pandamstyle/agent-discovery-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-discovery-relevance-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-usage-test.js',
        // AG-05.1 task context.
        'packages/compiler/__tests__/pandamstyle/agent-context-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-context-violations-test.js',
        // AG-05.2 private context retention.
        'packages/compiler/__tests__/pandamstyle/agent-context-state-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-context-delta-test.js',
        // AG-07.2 bounded AST repair preparation.
        'packages/compiler/__tests__/pandamstyle/repair-edits-test.js',
        // AG-07.3 bounded source journal and recovery.
        'packages/compiler/__tests__/pandamstyle/repair-apply-operation-test.js',
        // AG-08.1 definition extension: check, apply and result.
        'packages/compiler/__tests__/pandamstyle/extend-apply-operation-test.js',
        'packages/compiler/__tests__/pandamstyle/repair-apply-test.js',
        'packages/compiler/__tests__/pandamstyle/repair-classes-test.js',
        'packages/compiler/__tests__/pandamstyle/sdk-errors-test.js',
        'packages/compiler/__tests__/pandamstyle/repair-operations-test.js',
        'packages/compiler/__tests__/pandamstyle/source-disk-test.js',
        'packages/compiler/__tests__/pandamstyle/source-journal-test.js',
        // AG-08.1 extension requests and proposal handoff.
        'packages/compiler/__tests__/pandamstyle/agent-extension-test.js',
        // AG-10.1 long sessions: cancel, close, crash recovery and bounds.
        'packages/compiler/__tests__/pandamstyle/agent-crash-recovery-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-long-run-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-long-session-test.js',
        // AG-11.1 scoped installation and project-declared build.
        'packages/compiler/__tests__/pandamstyle/agent-install-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-migration-test.js',
        'packages/compiler/__tests__/pandamstyle/agent-operation-refusals-test.js',
        // AG-13.2 removed surfaces.
        'packages/compiler/__tests__/pandamstyle/removed-surfaces-test.js',
        // AG-11.1 migration and measurement operations.
        'packages/compiler/__tests__/pandamstyle/migration-operation-test.js',
        // The names in refusals, and those that stay private (#497).
        'packages/compiler/__tests__/pandamstyle/named-refusals-test.js',
        'packages/compiler/__tests__/pandamstyle/private-refusals-test.js',
        // The order of width conditions (#504).
        'packages/compiler/__tests__/pandamstyle/width-order-test.js',
        // CE-07.3: fallback values, removals and the order of the cascade.
        'packages/compiler/__tests__/pandamstyle/cascade-test.js',
        'packages/compiler/__tests__/pandamstyle/fallback-values-test.js',
        // CE-09.1: global rules, the reset, fonts and counter styles.
        'packages/compiler/__tests__/pandamstyle/global-rules-cascade-test.js',
        'packages/compiler/__tests__/pandamstyle/global-rules-test.js',
        // CE-09.2: files, addresses and host variables.
        'packages/compiler/__tests__/pandamstyle/resource-files-test.js',
        // CE-08.1 keyframes.
        'packages/compiler/__tests__/pandamstyle/keyframes-test.js',
        // CE-08.2 transitions, animations and transforms.
        'packages/compiler/__tests__/pandamstyle/motion-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/motion-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/motion-render-test.js',
        // CE-12.1 one verdict on every fact in every projection.
        'packages/compiler/__tests__/pandamstyle/projection-conformance-test.js',
        // #560 a session that never publishes.
        'packages/compiler/__tests__/pandamstyle/session-without-publication-test.js',
        // CE-12.2 a warm session shows what a cold process shows.
        'packages/compiler/__tests__/pandamstyle/incremental-identity-test.js',
        'packages/compiler/__tests__/pandamstyle/incremental-matrix-test.js',
        // CE-06.2 typography, lists, generated content and writing modes.
        'packages/compiler/__tests__/pandamstyle/typography-differential-test.js',
        'packages/compiler/__tests__/pandamstyle/typography-domains-test.js',
        'packages/compiler/__tests__/pandamstyle/typography-incremental-test.js',
        'packages/compiler/__tests__/pandamstyle/typography-render-test.js',
        // The planned properties of #582.
        'packages/compiler/__tests__/pandamstyle/planned-properties-render-test.js',
        'packages/compiler/__tests__/pandamstyle/planned-properties-test.js',
        // CE-15.1: what an earlier version accepted, and what to write now.
        'packages/compiler/__tests__/pandamstyle/version-changes-test.js',
        // CE-10.2 layout patterns and declaration bundles.
        'packages/compiler/__tests__/pandamstyle/declaration-bundles-test.js',
        'packages/compiler/__tests__/pandamstyle/design-packages-test.js',
        'packages/compiler/__tests__/pandamstyle/layout-patterns-test.js',
        'packages/compiler/__tests__/pandamstyle/pattern-geometry-test.js',
        // CE-10.1 responsive recipe selections.
        'packages/compiler/__tests__/pandamstyle/responsive-recipes-test.js',
        'packages/compiler/__tests__/pandamstyle/responsive-render-test.js',
      ].sort(),
    );
  });

  test('no ignore pattern is a bare catch-all', () => {
    // `<rootDir>` on its own, `/.*/`, or an empty string would exclude the whole
    // repository. Each pattern must name something.
    for (const pattern of [
      ...(config.modulePathIgnorePatterns ?? []),
      ...(config.testPathIgnorePatterns ?? []),
      ...(config.watchPathIgnorePatterns ?? []),
    ]) {
      expect(typeof pattern).toBe('string');
      expect(pattern.trim()).not.toBe('');
      expect(pattern.replace(/\\/g, '')).not.toBe('<rootDir>.');
      expect(pattern).not.toMatch(/^\/.*\*.*\/$/);
    }
  });

  test('the configuration sets only the keys it says it sets', () => {
    // Jest's defaults are what choose how tests are transformed and where Jest
    // looks for modules. A config that also set `roots`, `moduleDirectories`,
    // `modulePaths` or `transformIgnorePatterns` would change what the repository
    // tests rather than only which files it indexes.
    expect(Object.keys(config).sort()).toEqual([
      'modulePathIgnorePatterns',
      'testMatch',
      'testPathIgnorePatterns',
      'transform',
      'watchPathIgnorePatterns',
    ]);
    expect(config.testRegex).toBeUndefined();
    expect(config.roots).toBeUndefined();
    expect(config.moduleDirectories).toBeUndefined();
    expect(config.modulePaths).toBeUndefined();
    expect(config.transformIgnorePatterns).toBeUndefined();
    expect(config.testEnvironment).toBeUndefined();
  });

  test('the configuration admits ONLY the repository test convention', () => {
    // `testMatch` is what stops Jest's default from treating every file under a
    // `__tests__` directory as a test - which is how 128 fixture projects
    // became 128 failed suites. It must therefore name the convention
    // explicitly, so the set of discovered suites is deliberate.
    // `testMatch` is a GLOB; Jest's `testRegex` is the regular expression. So
    // the check is on the pattern strings, and on the NAMES of what was
    // discovered.
    expect(config.testMatch[0]).toBe('**/__tests__/**/*-test.js');
    const offenders = listTests().filter((test) => {
      const base = test.slice(test.lastIndexOf('/') + 1);
      return !base.endsWith('-test.js') && !base.endsWith('.test.js');
    });
    // A LIST rather than a loop of expects, so the failure names every file
    // that does not follow the convention instead of the first one.
    expect(offenders).toEqual([]);
  });

  test('a fixture project is not a test', () => {
    // The specific cause, asserted directly rather than through a count: these
    // are real application sources that a build reads, and the build writes
    // their compiled output into them. Collected as suites they fail to load,
    // and a suite that fails to load makes the passed-test total look BETTER.
    const tests = listTests();
    for (const dir of ['__fixtures__', 'fixtures']) {
      for (const test of tests) {
        expect(test.includes(`/${dir}/`)).toBe(false);
      }
    }
    // And the compiled fixture output specifically, which is what actually
    // appeared in the failing run.
    expect(
      tests.some((t) => t.includes('pandamstyle/fixtures/valid/generated/')),
    ).toBe(false);
  });
});

/**
 * Host suites run under `node --test`, outside Jest discovery: each must be
 * in the list that `tools/pms/verify-dx-runtime.mjs` runs, and CI must run it, or
 * a host suite (the Vite and Rsbuild `targets` forwarding) is never executed.
 */
describe('host node:test suites are run by CI', () => {
  const repo = path.resolve(__dirname, '../../..');
  const suites = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(repo, dir), {
      withFileTypes: true,
    })) {
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== 'node_modules') walk(rel);
      else if (entry.name.endsWith('.test.mjs')) suites.push(rel);
    }
  };
  for (const pkg of fs.readdirSync(path.join(repo, 'packages'))) {
    if (fs.existsSync(path.join(repo, 'packages', pkg, 'test'))) {
      walk(path.join('packages', pkg, 'test'));
    }
  }

  test('every host suite is listed by verify-dx-runtime.mjs', () => {
    const runner = fs.readFileSync(
      path.join(repo, 'tools/pms/verify-dx-runtime.mjs'),
      'utf8',
    );
    expect(suites.length).toBeGreaterThan(0);
    // The list is beside the recorder of the results, and the runner takes it.
    expect(runner).toContain('    ...DX_SUITES,\n');
    expect(suites.filter((suite) => !DX_SUITES.includes(suite))).toEqual([]);
  });

  test('a pandamstyle group job in CI runs verify-dx-runtime.mjs', () => {
    const workflow = fs.readFileSync(
      path.join(repo, '.github/workflows/tests.yml'),
      'utf8',
    );
    const start = workflow.indexOf('\n  pandamstyle-packages:\n');
    const end = workflow.indexOf('\n  pandamstyle:\n');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(workflow.slice(start, end)).toMatch(
      /\n\s+- run: node tools\/pms\/verify-dx-runtime\.mjs evidence\/native\n/,
    );
  });
});

describe('the paths that need an independent review', () => {
  const repo = path.resolve(__dirname, '../../..');
  const lane = (...files) =>
    execFileSync(
      process.execPath,
      [path.join(repo, 'tools/policy/delivery-lane.mjs'), '--files', ...files],
      { encoding: 'utf8' },
    ).split('\n')[0];

  test('every guarded path names files of the repository', () => {
    const { guarded } = JSON.parse(
      fs.readFileSync(path.join(repo, '.github/guarded-paths.json'), 'utf8'),
    );
    const stale = Object.values(guarded)
      .flat()
      .filter((glob) => fs.globSync(glob, { cwd: repo }).length === 0);
    expect(stale).toEqual([]);
  });

  test('one guarded file is enough, and a name that only resembles one is not', () => {
    expect(lane('docs/ARCHITECTURE.md', 'packages/core/src/recipe.js')).toBe(
      'fast',
    );
    expect(
      lane(
        'docs/ARCHITECTURE.md',
        'packages/compiler/src/agent/bridge/server.js',
      ),
    ).toBe('guarded');
    expect(lane('packages/next/test/fixtures/package.json')).toBe('fast');
    expect(lane('packages/next/package.json')).toBe('guarded');
  });
});
