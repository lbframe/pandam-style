/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import { sameRevisionIdentity } from '../../protocol/identities.js';
import { capabilityDenial } from '../capabilities.js';
import { validateSchema } from '../schema.js';
import { MAX_SOURCE_FILES, obj, str } from '../schemas.js';

// Keep the handoff within the source journal's content limit.
const MAX_CONTENT_BYTES = 1024 * 1024;
const pathSchema = { type: 'string', format: 'project-relative-path' };
const digestSchema = { type: 'string', format: 'sha256' };
const versionSchema = str(64, { minLength: 1 });
const changeSchema = obj({
  path: pathSchema,
  expectedSha256: digestSchema,
  content: str(MAX_CONTENT_BYTES),
});
const gapSchema = obj({
  path: pathSchema,
  declaration: str(256, { minLength: 1 }),
  reason: str(256, { minLength: 1 }),
});

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const invalid = (schema, value) => validateSchema(schema, value) != null;
const refused = (reason) => ({ state: 'refused', reason });
const logicalPath = (file) =>
  !invalid(pathSchema, file) &&
  !file.includes(':') &&
  Buffer.byteLength(file) <= 512;

function scopeSet(scope) {
  if (
    !Array.isArray(scope) ||
    scope.length === 0 ||
    scope.length > MAX_SOURCE_FILES ||
    !Array.from(scope).every(logicalPath)
  ) {
    return null;
  }
  const paths = new Set(scope);
  return paths.size === scope.length ? paths : null;
}

function matchesSources(base, entries) {
  return entries.every(
    ({ path, expectedSha256 }) =>
      Object.hasOwn(base.sources, path) &&
      !Object.hasOwn(base.hostSourceOverlays, path) &&
      base.sources[path] === expectedSha256,
  );
}

/**
 * Prepare one project-declared, reviewed batch from a canonical candidate
 * base. The owner supplies covered editable sources, excluding generated
 * paths and definitions. The replacements and gap explanations are data.
 * The owner must still check the candidate and application evidence.
 */
export function prepareMigrationBatch(base, declaration, request) {
  if (declaration == null) return refused('declaration-unconfigured');
  const { fromVersion, toVersion, scope } = request;
  if (
    invalid(versionSchema, fromVersion) ||
    invalid(versionSchema, toVersion) ||
    fromVersion === toVersion ||
    fromVersion !== declaration.fromVersion ||
    toVersion !== declaration.toVersion
  ) {
    return refused('version-pair');
  }
  const allowed = scopeSet(scope);
  if (allowed == null) return refused('out-of-scope');
  // An agent answer withholds the registry digest. Only the owner's candidate
  // base has it, and a plan without it would accept any registry.
  if (
    base?.revision == null ||
    typeof base.designSystem?.registryDigest !== 'string'
  )
    return refused('candidate-base-unavailable');

  const { changes, gaps } = declaration;
  if (
    !Array.isArray(changes) ||
    changes.length > MAX_SOURCE_FILES ||
    !Array.isArray(gaps) ||
    gaps.length > MAX_SOURCE_FILES
  ) {
    return refused('invalid-batch');
  }

  const planned = new Map();
  let bytes = 0;
  for (const change of changes) {
    if (invalid(changeSchema, change)) return refused('invalid-batch');
    const { path, expectedSha256, content } = change;
    if (!allowed.has(path)) return refused('out-of-scope');
    bytes += Buffer.byteLength(content);
    if (
      planned.has(path) ||
      bytes > MAX_CONTENT_BYTES ||
      content !== Buffer.from(content).toString('utf8') ||
      digest(content) === expectedSha256
    ) {
      return refused('invalid-batch');
    }
    planned.set(path, Object.freeze({ path, expectedSha256, content }));
  }
  const unresolved = [];
  for (const gap of gaps) {
    if (invalid(gapSchema, gap)) return refused('invalid-batch');
    const { path, declaration, reason } = gap;
    if (!allowed.has(path)) return refused('out-of-scope');
    // Keep an entire file in its legacy styling system if it has an
    // unresolved declaration. Whole-file replacements cannot prove that the
    // unresolved declaration was preserved.
    if (planned.has(path)) return refused('unresolved-source');
    unresolved.push(Object.freeze({ path, declaration, reason }));
  }
  const entries = Object.freeze(
    [...planned.keys()].sort().map((file) => planned.get(file)),
  );
  if (!matchesSources(base, entries)) return refused('source-precondition');

  const { projectId, sessionId, revisionId } = base.revision;
  const { systemId, registryDigest } = base.designSystem;
  const revision = Object.freeze({ projectId, sessionId, revisionId });
  const designSystem = Object.freeze({ systemId, registryDigest });
  const planDigest = digest(
    JSON.stringify([
      'migration-batch-v1',
      fromVersion,
      toVersion,
      revision,
      // An agent reads this digest, and the registry digest covers private
      // declarations. The preflight compares that one itself.
      systemId,
      [...allowed].sort(),
      entries.map(({ path, expectedSha256, content }) => [
        path,
        expectedSha256,
        digest(content),
      ]),
      unresolved,
    ]),
  );
  return Object.freeze({
    state: entries.length === 0 ? 'no-edits' : 'prepared',
    revision,
    designSystem,
    planDigest,
    gaps: Object.freeze(unresolved),
    changes: entries,
  });
}

/**
 * Private handoff to the checked source transaction. The owner resolves the
 * plan and supplies its binding key and the reader of the fresh base of an
 * already open session, which throws for a replaced revision. The owner calls
 * this inside the serialized journal preflight.
 * A separate candidate check and the journal own validation and writes.
 */
export function preflightMigrationApply(
  { bindingKey, capability, plan, captureBase },
  { planDigest, scope },
) {
  const denial = capabilityDenial(capability, bindingKey, 'mutate-sources');
  if (denial != null) return refused(denial);
  if (plan?.state !== 'prepared' || plan.planDigest !== planDigest)
    return refused('plan-stale');
  const allowed = scopeSet(scope);
  if (allowed == null || plan.changes.some(({ path }) => !allowed.has(path)))
    return refused('out-of-scope');

  const current = captureBase(plan.revision);
  if (
    !sameRevisionIdentity(plan.revision, current?.revision) ||
    current.designSystem?.systemId !== plan.designSystem.systemId ||
    current.designSystem?.registryDigest !== plan.designSystem.registryDigest ||
    !matchesSources(current, plan.changes)
  ) {
    return refused('plan-stale');
  }
  return { state: 'checked-preconditions', changes: plan.changes };
}
