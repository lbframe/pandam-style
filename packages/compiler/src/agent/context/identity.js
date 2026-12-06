/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { recordInfo } from '../../protocol/canonical-json.js';
import { CONTEXT_VERSION } from './schema.js';

// Only use a snapshot from the queued Project Service read withCompilation.
// The compilation fingerprint may describe private inputs. Keep the key and
// all decisions based on it inside the agent process.
export function contextIdentityOf({
  identities: { revision, designSystem, discovery },
  value: { compilationFingerprint },
}) {
  const { projectId, sessionId, revisionId } = revision;
  const key =
    designSystem == null || discovery == null || compilationFingerprint == null
      ? null
      : recordInfo([
          CONTEXT_VERSION,
          projectId,
          sessionId,
          revisionId,
          designSystem.systemId,
          designSystem.registryDigest,
          discovery.schemaVersion,
          discovery.digest,
          compilationFingerprint,
        ]).sha256;
  return { projectId, sessionId, key };
}
