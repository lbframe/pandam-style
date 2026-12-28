/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { observedUsage } from '../discovery/usage.js';

const directoryOf = (file) => file.slice(0, file.lastIndexOf('/') + 1);

/** Only the consumer-safe usage view contributes facts to context. */
export function contextUsageOf(projection) {
  if (projection.usageFiles == null) return null;
  const usage = observedUsage(projection);
  const isObserved = (file) => usage.filter(file).summary.file === 'observed';
  const byEntity = new Map();
  const byDirectory = new Map();
  const usingFiles = (entity) => {
    if (!byEntity.has(entity))
      byEntity.set(entity, usage.forEntity(entity).files);
    return byEntity.get(entity);
  };
  return {
    usingFiles,
    isObserved,
    convention({ file: fileIndex, entity }) {
      const file = projection.files?.[fileIndex];
      const record = projection.records[entity];
      if (file === undefined || record === undefined) return undefined;
      const directory = directoryOf(file);
      if (!byDirectory.has(directory)) {
        byDirectory.set(
          directory,
          new Set(
            projection.files.filter(
              (name) => directoryOf(name) === directory && isObserved(name),
            ),
          ),
        );
      }
      const observed = byDirectory.get(directory);
      const uses = usingFiles(entity);
      const using = uses.filter(
        (name) => name !== file && observed.has(name),
      ).length;
      if (using === 0) return undefined;
      return {
        file,
        entityIndex: entity,
        entityDigest: record.digest,
        neighbours: {
          observed: observed.size - Number(observed.has(file)),
          using,
        },
        self: !observed.has(file)
          ? 'unknown'
          : uses.includes(file)
            ? 'uses'
            : 'does-not-use',
      };
    },
  };
}
