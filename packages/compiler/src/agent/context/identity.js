/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { recordInfo } from '../../protocol/canonical-json.js';
import { CONTEXT_VERSION } from './schema.js';

// Only use a snapshot from the queued Project Service read withCompilation.
// The registry digest and compilation fingerprint may describe private inputs,
// and public identities mask the registry digest. Keep both, the key and all
// decisions based on them inside the agent process.
export function contextIdentityOf({
  identities: { revision, designSystem, discovery },
  value: { registryDigest, compilationFingerprint },
}) {
  const { projectId, sessionId, revisionId } = revision;
  const key =
    designSystem == null ||
    discovery == null ||
    registryDigest == null ||
    compilationFingerprint == null
      ? null
      : recordInfo([
          CONTEXT_VERSION,
          projectId,
          sessionId,
          revisionId,
          designSystem.systemId,
          registryDigest,
          discovery.schemaVersion,
          discovery.digest,
          compilationFingerprint,
        ]).sha256;
  return { projectId, sessionId, key };
}
