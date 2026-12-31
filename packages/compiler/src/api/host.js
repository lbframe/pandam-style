/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { requestRefusal } from '../protocol/diagnostics.js';

// CE-10.3: a definition that names packages.
export {
  createDefinitionLoader,
  watchPackages,
} from '../project/resources/definition.js';
// #583: a component file of another format.
export { sourceFormatRefusal } from '../project/resources/source-format.js';

const HOST_OPERATIONS = Object.freeze([
  'readArtifact',
  'readGeneratedArtifacts',
  'preparePublication',
  'commitPrepared',
  'abortPrepared',
  'pinAcceptedSnapshot',
  'readAcceptedArtifact',
  'releaseAcceptedSnapshot',
  'acceptedSnapshotRetentionStats',
  'resourceFiles',
]);

export function createHostBridge(project) {
  if (
    project == null ||
    HOST_OPERATIONS.slice(0, 5).some(
      (name) => typeof project[name] !== 'function',
    )
  ) {
    throw requestRefusal(
      'createHostBridge',
      'project',
      'malformed',
      'createHostBridge() requires a PandamStyle project session.',
    );
  }
  return Object.freeze(
    Object.fromEntries(
      HOST_OPERATIONS.filter((name) => typeof project[name] === 'function').map(
        (name) => [name, project[name].bind(project)],
      ),
    ),
  );
}
