/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Codes } from '../../protocol/diagnostics.js';
import { AgentError } from '../../protocol/envelope.js';

const FILE_KINDS = ['token', 'recipe', 'theme', 'pattern'];
const ENTITY_UNIT = /^(?:token|recipe|theme|pattern):/;
const NO_FILES = Object.freeze([]);

/** Project analysis is narrowed to the consumer enumeration before counting. */
export function observedUsage(projection) {
  if (projection.usageFiles === null) {
    throw new AgentError({
      outcome: 'constraint-violation',
      code: Codes.INVALID_REVISION,
      reason: 'usage-unavailable',
      stage: 'execution',
    });
  }
  const { records, kindOfAddress, usageFiles } = projection;
  const unitByIndex = records.map(({ entity }) => {
    const kind = kindOfAddress(entity);
    return FILE_KINDS.includes(kind) ? `${kind}:${entity[kind]}` : null;
  });
  const publicUnits = new Set(unitByIndex.filter((unit) => unit !== null));
  const filesByUnit = new Map();
  const unitsByFile = new Map();
  let observed = 0;
  for (const { file, units } of usageFiles) {
    // Both failed analyses and references outside the consumer projection
    // have the same externally visible state.
    if (
      units === null ||
      units.some((unit) => ENTITY_UNIT.test(unit) && !publicUnits.has(unit))
    ) {
      unitsByFile.set(file, null);
      continue;
    }
    const used = new Set();
    for (const unit of units) {
      if (!publicUnits.has(unit) || used.has(unit)) continue;
      used.add(unit);
      if (!filesByUnit.has(unit)) filesByUnit.set(unit, []);
      filesByUnit.get(unit).push(file);
    }
    unitsByFile.set(file, used);
    observed++;
  }
  const coverage = { files: usageFiles.length, observed };
  return {
    coverage,
    forEntity(entityIndex) {
      const unit = unitByIndex[entityIndex];
      if (unit === null)
        return { support: 'unsupported', state: 'unknown', files: NO_FILES };
      const files = filesByUnit.get(unit) ?? NO_FILES;
      if (files.length > 1) files.sort();
      return {
        support: 'file',
        state: stateOf(files.length, coverage.observed === coverage.files),
        files,
      };
    },
    filter(file) {
      const selected = unitsByFile.get(file);
      const scoped = file !== undefined;
      const complete = scoped
        ? selected != null
        : coverage.observed === coverage.files;
      return {
        summary: {
          state: 'observed',
          coverage,
          ...(scoped
            ? {
                file:
                  selected === undefined
                    ? 'unknown'
                    : selected === null
                      ? 'not-observed'
                      : 'observed',
              }
            : {}),
        },
        forEntity(entityIndex) {
          const unit = unitByIndex[entityIndex];
          if (unit === null) return { state: 'unknown', files: 0 };
          const files = scoped
            ? Number(selected?.has(unit) ?? false)
            : (filesByUnit.get(unit)?.length ?? 0);
          return { state: stateOf(files, complete), files };
        },
      };
    },
  };
}

function stateOf(files, complete) {
  if (files !== 0) return 'used';
  return complete ? 'unused' : 'unknown';
}
