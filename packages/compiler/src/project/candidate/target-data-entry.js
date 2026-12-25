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
import { compileFile } from '../../frontend/babel/compile-file.js';
import {
  buildDiagnosticsResult,
  projectDiagnostics,
} from '../../protocol/diagnostics-result-v1.js';
import { verifyTargetProjection } from '../../targets/resolve.js';
import { createProjectSession } from '../session/index.js';
import { isLogicalPath, logicalPath } from './base.js';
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
    return analysed.has(absolute) && sourceDigest != null
      ? { present: true, sourceDigest }
      : null;
  });
}

// Private qualification entry for module-level and cold project tests.
export function qualify(
  { base, captured, file, source, mode, includeOutputs, repairBaseline },
  readSource,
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
  if (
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
  });
  if (
    designSystem.snapshot.identity.registryDigest !==
      base.designSystem.registryDigest ||
    designSystem.snapshot.identity.systemId !== base.designSystem.systemId
  ) {
    throw new CandidateInputError('compiler-identity-mismatch');
  }
  if (mode === 'project') {
    const project = createProjectSession(
      { ...config, definition },
      {
        targetResolution: resolution,
        babelTargets: base.babelTargets,
        readSource,
      },
    );
    try {
      project.applyChanges({ initial: true });
      const { ok } = project.validate();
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
            entities: () =>
              entityRecordsOf(project._currentDesignSystemSnapshot()),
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
