/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The two arms, ready to run (POLICY.v2.md section 6). For a provider-backed
// run, everything the arms share is checked once, everything else has to be
// equal, and only the product may differ: its packages with what they bring,
// its agent documents and its grading tree.

import path from 'node:path';
import { loadCorpus, findTask } from '../src/corpus.mjs';
import { enforcementPlan } from '../runner/src/capabilities.mjs';
import {
  harnessIdentity,
  hostFacts,
  startLoadSampler,
} from '../runner/src/identity.mjs';
import { bindProductBuild } from '../runner/src/store.mjs';
import { CORPUS_ROOT, REPO_ROOT, readJson } from '../runner/src/util.mjs';
import { ARMS, POLICY, controlProblems } from '../baseline/gates.v2.mjs';
import { bindCandidate, missingCommands } from './candidate.mjs';
import {
  agentVersionOf,
  closureDifferences,
  sharedLockDigest,
} from './closure.mjs';
import { armConfig, configErrors } from './pairs.mjs';

export const SETUP_SCHEMA = 'pms-agentic-qualification-setup/v2';
export const ALPHA1_MANIFEST = path.join(
  REPO_ROOT,
  'benchmarks/core-evolution/epochs/alpha1/manifest.v1.json',
);

const refuse = (message, details = []) =>
  Object.assign(
    new Error([message, ...details.map((d) => `  - ${d}`)].join('\n')),
    { code: 'arms' },
  );

/** Binds the Alpha 1 control from a verified copy of its store. */
export function bindControl({ storeCopy, originalStore }) {
  return bindProductBuild({
    storeCopy: path.resolve(storeCopy),
    manifestPath: ALPHA1_MANIFEST,
    manifestSource: path.relative(REPO_ROOT, ALPHA1_MANIFEST),
    expectedManifestSha256: POLICY.control.manifestSha256,
    corpus: loadCorpus(CORPUS_ROOT).corpus,
    ...(originalStore == null ? {} : { originalStore }),
  });
}

/** What the configuration says of a bound product. */
export const productOf = (binding) => ({
  digest: binding.digest,
  manifestSha256: binding.provenance.manifestSha256,
  sourceCommit: binding.source.commit,
});

/** Both bindings; the candidate runs on the control's Node. */
export function bindArms({ setup, originalStore }) {
  const control = bindControl({
    storeCopy: setup.arms.control.store,
    originalStore,
  });
  const candidate = bindCandidate({
    storeDir: path.resolve(setup.arms.candidate.store),
    node: control.binding.node,
  });
  if (candidate.binding.epoch !== POLICY.epoch)
    throw refuse(`the candidate is bound to epoch ${candidate.binding.epoch}`);
  return { control, candidate };
}

/** Fixtures whose dependencies are installed before the agent starts. */
export function installedFixtures(config, loaded) {
  const out = new Set();
  for (const t of config.matrix.tasks) {
    const { task } = findTask(loaded, t);
    const meta = loaded.fixtures.get(task.workspace.fixture)?.meta;
    if (
      task.environment.install === 'before-agent' &&
      enforcementPlan(task, meta).refusals.length === 0
    )
      out.add(task.workspace.fixture);
  }
  return [...out].sort();
}

/** What differs between the arms beside the product; empty when nothing. */
export function armDifferences({ setup, fixtures }) {
  const { control, candidate } = setup.arms;
  const agentVersion =
    candidate.store == null
      ? null
      : agentVersionOf(
          readJson(
            path.join(path.resolve(candidate.store), 'candidate.v1.json'),
          ).packages,
        );
  const out = [];
  const compare = (name, a, b, options) => {
    if (a?.dir == null || b?.dir == null) {
      out.push(
        `${name}: a closure is missing in ${a?.dir == null ? 'control' : 'candidate'}`,
      );
      return;
    }
    for (const d of closureDifferences(
      path.resolve(a.dir),
      path.resolve(b.dir),
      options,
    ))
      out.push(`${name}: ${d}`);
  };
  for (const f of fixtures)
    compare(`closure ${f}`, control.closures?.[f], candidate.closures?.[f], {
      agentVersion,
    });
  compare('grading tree', control.trusted, candidate.trusted, { exact: false });
  return out;
}

/** Refuses a candidate whose documents name a command its projects lack. */
export function requireDocumentedCommands({ setup, candidate }) {
  const missing = missingCommands({
    agentDocsDir: candidate.agentDocsDir,
    closures: Object.values(setup.arms.candidate.closures ?? {}),
  });
  if (missing.length > 0)
    throw refuse(
      'the candidate documents name commands that no package of its projects provides:',
      missing,
    );
}

const armSetup = (arm) => ({
  storeCopy: arm.store,
  trustedClosure: arm.trusted.dir,
  trustedCache: arm.trusted.cache,
  closures: arm.closures,
});

/** Arms of a provider-backed run. Refuses before the first attempt. */
export async function providerArms({
  config,
  setup,
  stateDir,
  bind = bindArms,
}) {
  if (setup?.schema !== SETUP_SCHEMA)
    throw refuse(`the setup file must have schema ${SETUP_SCHEMA}`);
  const errors = configErrors(config);
  if (errors.length > 0) throw refuse('the qualification is refused:', errors);
  const {
    productArguments,
    providerEvidence,
    providerPreflight,
    trustedTreeFor,
  } = await import('../runner/src/provider.mjs');
  const loaded = loadCorpus(CORPUS_ROOT);
  const harness = harnessIdentity();
  const bound = bind({ setup });
  for (const a of ARMS) {
    const got = productOf(bound[a].binding);
    for (const k of Object.keys(got))
      if (got[k] !== config.products[a][k])
        throw refuse(
          `the ${a} product is not the configured one: ${k} ${got[k]}, configured ${config.products[a][k]}`,
        );
  }
  const fixtures = installedFixtures(config, loaded);
  const differences = armDifferences({ setup, fixtures });
  if (differences.length > 0)
    throw refuse('the arms differ by more than the product:', differences);
  requireDocumentedCommands({ setup, candidate: bound.candidate });
  const shared = {
    npmVersion: setup.npmVersion ?? null,
    npmSha256: setup.npmSha256 ?? null,
  };
  for (const a of ARMS)
    providerPreflight({
      config: armConfig(config, a),
      identity: { harness },
      setup: {
        schema: 'pms-agentic-provider-setup/v1',
        manifest: 'bound',
        ...armSetup(setup.arms[a]),
      },
      loaded,
    });
  const trees = {};
  for (const a of ARMS)
    trees[a] = trustedTreeFor({
      stateDir,
      binding: bound[a].binding,
      setup: armSetup(setup.arms[a]),
    });
  const evidence = providerEvidence({ config: config.matrix, stateDir });
  const products = {};
  const arms = {};
  for (const a of ARMS) {
    const { binding, agentDocsDir } = bound[a];
    const { digest, pandamstyleDigest } = trees[a];
    products[a] = {
      ...productOf(binding),
      packages: binding.packages.map((p) => ({
        name: p.name,
        version: p.version,
        sha256: p.sha256,
      })),
      agentDocsDigest: binding.agentDocs.treeDigest,
      trustedTree: { digest, pandamstyleDigest },
    };
    arms[a] = productArguments({
      config: armConfig(config, a),
      setup: { ...shared, ...armSetup(setup.arms[a]) },
      loaded,
      harness,
      binding,
      agentDocsDir,
      trusted: trees[a],
      lockDigest: sharedLockDigest,
      ...evidence,
    });
  }
  const problems = controlProblems(products.control);
  if (problems.length > 0) throw refuse('the control is refused:', problems);
  return {
    arms,
    products,
    inputs: {
      ...shared,
      node: bound.control.binding.node.sha256,
      closures: Object.fromEntries(
        fixtures.map((f) => [
          f,
          sharedLockDigest(
            path.join(
              path.resolve(setup.arms.control.closures[f].dir),
              'package-lock.json',
            ),
          ),
        ]),
      ),
    },
  };
}

/** Arms of an adapter-fixture run: fake CLIs, no container, no product. */
export function fixtureArms({
  config,
  executorFor,
  effectiveConfigFor,
  grading,
}) {
  const harness = harnessIdentity();
  const arms = {};
  for (const a of ARMS) {
    const { digest, sourceCommit } = config.products[a];
    arms[a] = {
      identity: {
        harness,
        productBuild: { digest, epoch: config.matrix.epoch, sourceCommit },
        environment: {
          images: { agent: null, grader: null, proxy: null },
          dockerVersion: null,
          ...hostFacts(),
          cgroup: null,
          isolationSelfTest: null,
        },
        startLoadSampler,
      },
      grading: grading?.[a] ?? { mode: 'dev-ancestor', hostCommands: false },
      executorFor: executorFor(armConfig(config, a)),
      effectiveConfigFor,
    };
  }
  return { arms, products: { ...config.products }, inputs: {} };
}
