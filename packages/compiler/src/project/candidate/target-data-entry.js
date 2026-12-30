/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import fs from 'node:fs';
import { compareRepairDiagnostics } from '../../agent/repair/comparison.js';
import { buildDesignSystem } from '../../design-system/registry/build-system.js';
import { definitionFingerprints } from '../../design-system/semantics/fingerprints.js';
import { entityRecordsOf } from '../../design-system/semantics/projections.js';
import { publicVocabularyDelta } from '../../design-system/semantics/vocabulary-delta.js';
import { compileFile } from '../../frontend/babel/compile-file.js';
import {
  buildDiagnosticsResult,
  projectDiagnostics,
} from '../../protocol/diagnostics-result-v1.js';
import { verifyTargetProjection } from '../../targets/resolve.js';
import { createResourceFiles } from '../resources/files.js';
import { createProjectSession } from '../session/index.js';
import { isLogicalPath, logicalPath } from './base.js';
import { readDefinitionModule } from './definition-module.js';
import { authorsDesignSystem } from './definition-source.js';
import { logicalCandidateDiagnostics } from './diagnostics.js';
import {
  CandidateInputError,
  decodeCandidateData,
  digestCandidateData,
  hashCandidateBytes,
} from './identity.js';

// Exercise the lazy dependencies of both passes without reading any project
// source. Other lazy loader routes still fail closed at replay.
export function declare() {
  const file = path.resolve('pandamstyle-candidate-declaration.tsx');
  compileFile(
    'const n: number = 1; export const view = <span>{n}</span>;',
    file,
    null,
    {},
    path.dirname(file),
    { targets: {} },
  );
}

// Exported for module-level tests of the coverage proof.
export function compareRepair(project, legacy, base, baseline, rootDir) {
  // Null unless the current revision built its own design system.
  const snapshot = project._currentDesignSystemSnapshot();
  const identity = snapshot?.identity;
  const available =
    identity != null &&
    identity.systemId === base.designSystem.systemId &&
    identity.registryDigest === base.designSystem.registryDigest;
  const document = buildDiagnosticsResult({
    legacy,
    revision: base.revision,
    designSystem: { systemId: available ? identity.systemId : null },
    candidateLimit: 0,
    rootDir,
    sourceDigestOf: (file) =>
      project._consumerSourceDigest(path.resolve(rootDir, file)),
    repairDomain: (query) => project._repairDomain(query),
    entities: available ? () => entityRecordsOf(snapshot) : undefined,
  });
  const { analysed } = project._consumerComparisonCoverage();
  return compareRepairDiagnostics(baseline, document, (file) => {
    const absolute = path.resolve(rootDir, file);
    const sourceDigest = project._consumerSourceDigest(absolute);
    if (!analysed.has(absolute) || sourceDigest == null) return null;
    // This project is cold, so a compiled module proves that the edited file
    // passed every check of its own while another file is still refused.
    const accepted =
      project._artifactFor(absolute) != null &&
      !document.diagnostics.some(
        ({ severity, source }) =>
          severity === 'error' && (source.file == null || source.file === file),
      );
    return { present: true, sourceDigest, accepted };
  });
}

// The verdict never covers the definition: the owner holds it as data and keeps
// the one it has. A change to a file that authors the design system, or to a
// module that such a file imports, is therefore refused.
function refuseDefinitionFiles(files) {
  if (files.length > 0)
    throw new CandidateInputError('definition-source', files);
}

// The definition that the changed file writes, read as data. The current text
// must give the definition of the owner, or this reading proves nothing about
// what the host will load.
function changedDefinition(base, rootDir, versions, readSource) {
  const { path: file } = base.definitionSource;
  // This read counts the change as seen.
  readSource(path.resolve(rootDir, file));
  const { before, after } = versions(file);
  // A module of a package is not read here. Its import gives the value that the
  // host loaded for it, so the changed text can only import the same packages.
  const { packages } = decodeCandidateData(base.definition);
  const imported = new Map();
  const current = readDefinitionModule(before, file, (specifier, prefix) => {
    const value = Object.hasOwn(packages ?? {}, prefix)
      ? packages[prefix]
      : undefined;
    imported.set(specifier, value);
    return value;
  });
  if (definitionFingerprints(current).version !== base.definitionVersion)
    throw new CandidateInputError('definition-differs', [file]);
  return {
    value: readDefinitionModule(after, file, (specifier) =>
      imported.get(specifier),
    ),
    sha256: hashCandidateBytes(after),
  };
}

// Private qualification entry for module-level and cold project tests.
export function qualify(
  {
    base,
    captured,
    changes = [],
    file,
    source,
    mode,
    includeOutputs,
    repairBaseline,
  },
  readSource,
  versions,
  readFile = null,
) {
  const config = decodeCandidateData(base.config);
  const { rootDir, targets, engineOptions } = config;
  if (
    mode !== 'project' &&
    (!isLogicalPath(file) ||
      !Object.hasOwn(base.sources, file) ||
      typeof source !== 'string')
  ) {
    throw new CandidateInputError('undeclared', [file]);
  }
  if (mode !== 'project' && hashCandidateBytes(source) !== base.sources[file])
    throw new CandidateInputError('base-diverged', [file]);

  const resolution = decodeCandidateData(base.targetResolution);
  const definition = decodeCandidateData(base.definition);
  const packageFacts =
    base.packageFacts === undefined
      ? null
      : decodeCandidateData(base.packageFacts);
  if (
    (packageFacts !== null &&
      digestCandidateData(packageFacts) !== base.packageFactsDigest) ||
    digestCandidateData(config) !== base.configDigest ||
    digestCandidateData(resolution) !== base.targetResolutionDigest ||
    digestCandidateData(base.babelTargets) !== base.babelTargetsDigest ||
    definitionFingerprints(definition).version !== base.definitionVersion
  ) {
    throw new CandidateInputError('compiler-identity-mismatch');
  }
  let record;
  try {
    ({ record } = verifyTargetProjection(
      resolution,
      targets,
      captured,
      base.targetsDigest,
    ));
  } catch {
    throw new CandidateInputError('target-data-mismatch');
  }
  const designSystem = buildDesignSystem(definition, engineOptions, {
    targets: record,
    ...(readFile == null
      ? {}
      : {
          files: createResourceFiles(config, {
            read: readFile,
            known: packageFacts,
          }),
        }),
  });
  if (
    designSystem.snapshot.identity.registryDigest !==
      base.designSystem.registryDigest ||
    designSystem.snapshot.identity.systemId !== base.designSystem.systemId
  ) {
    throw new CandidateInputError('compiler-identity-mismatch');
  }
  if (mode === 'project') {
    const authored = (text) =>
      text != null && authorsDesignSystem(text, base.designSystem.systemId);
    const changed = changes.map(({ path: name }) => name);
    // Only a base that names the definition file has a verdict about it.
    const isDefinition = (name) => name === base.definitionSource?.path;
    refuseDefinitionFiles(
      changed.filter((name) => {
        if (isDefinition(name)) return false;
        const { before, after } = versions(name);
        return authored(before) || authored(after);
      }),
    );
    const next =
      base.definitionSource == null
        ? { value: definition }
        : changedDefinition(base, rootDir, versions, readSource);
    const project = createProjectSession(
      { ...config, definition: next.value },
      {
        targetResolution: resolution,
        babelTargets: base.babelTargets,
        readSource,
        readFile,
        packageFacts,
      },
    );
    try {
      project.applyChanges({ initial: true });
      const { ok } = project.validate();
      // Validation builds the import graph.
      const imported = project._importedBy(
        Object.keys(base.sources)
          .filter((name) => authored(versions(name).after))
          .map((name) => path.resolve(rootDir, name)),
      );
      refuseDefinitionFiles(
        changed.filter(
          (name) =>
            !isDefinition(name) && imported.has(path.resolve(rootDir, name)),
        ),
      );
      const snapshot = project._currentDesignSystemSnapshot();
      const agentResult = project.agentResult();
      const artifacts = includeOutputs
        ? (project._canonicalArtifactsForCurrentRevision()?.files ?? []).map(
            ({ kind, content }) => ({
              kind,
              bytes: Buffer.byteLength(content),
              sha256: hashCandidateBytes(content),
            }),
          )
        : [];
      const modules = includeOutputs
        ? project
            .fileStates()
            .flatMap(({ file: absolute }) => {
              const artifact = project._artifactFor(absolute);
              if (artifact == null) return [];
              const name = logicalPath(rootDir, absolute);
              if (name == null) throw new CandidateInputError('outside-root');
              return [
                {
                  path: name,
                  codeSha256: hashCandidateBytes(artifact.code),
                  mapSha256:
                    artifact.sourceMap == null
                      ? null
                      : hashCandidateBytes(JSON.stringify(artifact.sourceMap)),
                },
              ];
            })
            .sort((left, right) => left.path.localeCompare(right.path, 'en'))
        : [];
      return {
        ok,
        ...(base.definitionSource == null
          ? {}
          : {
              definitionCheck: {
                version: definitionFingerprints(next.value).version,
                sha256: next.sha256,
                vocabulary:
                  snapshot == null
                    ? null
                    : publicVocabularyDelta(designSystem.snapshot, snapshot),
              },
            }),
        ...(repairBaseline == null
          ? {}
          : {
              repairComparison: compareRepair(
                project,
                agentResult,
                base,
                repairBaseline,
                rootDir,
              ),
            }),
        diagnostics: logicalCandidateDiagnostics(
          projectDiagnostics(agentResult.diagnostics, null, {
            rootDir,
            repairDomain: (query) => project._repairDomain(query),
            entities:
              snapshot == null ? undefined : () => entityRecordsOf(snapshot),
            sourceDigestOf: (name) =>
              project._consumerSourceDigest(path.resolve(rootDir, name)),
          }),
          rootDir,
          fs.realpathSync.native(rootDir),
          base.babelTargets.failure?.lookupPaths,
        ),
        ...(includeOutputs ? { artifacts, modules } : {}),
      };
    } finally {
      project.close();
    }
  }
  const passes = [];
  try {
    const output = compileFile(
      source,
      path.resolve(rootDir, file),
      designSystem,
      engineOptions,
      rootDir,
      base.babelTargets,
      (pass, targets) => passes.push({ pass, targets }),
    );
    return { ok: true, output, passes };
  } catch (error) {
    if (!Array.isArray(error.diagnostics)) throw error;
    return { ok: false, diagnostics: error.diagnostics, passes };
  }
}
