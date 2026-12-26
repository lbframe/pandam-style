/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { recordInfo } from '../../protocol/canonical-json.js';
import { CONTEXT_VERSION } from './schema.js';

// The one audience a context is built for (AG-05.1 §3.10). No request field
// selects it. It is part of every retention key, so a context built for
// another audience could never be answered here.
const CONTEXT_AUDIENCE = 'consumer';

// A definition that shares an object between two places has no compilation
// fingerprint. The revision still pins its content, so the key stays usable:
// otherwise a private declaration of that shape would show as a null cursor.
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
    designSystem == null || discovery == null || registryDigest == null
      ? null
      : recordInfo([
          CONTEXT_VERSION,
          CONTEXT_AUDIENCE,
          projectId,
          sessionId,
          revisionId,
          designSystem.systemId,
          registryDigest,
          discovery.schemaVersion,
          discovery.digest,
          compilationFingerprint,
        ]).sha256;
  return { projectId, sessionId, audience: CONTEXT_AUDIENCE, key };
}

/**
 * The name of one list of context items: its revision and its normalized
 * input. It is sent to the caller, so it covers only what the caller sees. The
 * private identities above stay in the retention key.
 */
export function contextCursorOf(
  { revision, designSystem, discovery },
  { level, files, regions, diagnostics, entities, intent, terms },
) {
  const { projectId, sessionId, revisionId } = revision;
  return recordInfo([
    CONTEXT_VERSION,
    CONTEXT_AUDIENCE,
    projectId,
    sessionId,
    revisionId,
    designSystem.systemId,
    discovery.schemaVersion,
    discovery.digest,
    level,
    files,
    regions,
    diagnostics,
    entities,
    intent ?? null,
    terms,
  ]).sha256;
}
