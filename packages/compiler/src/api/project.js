/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { acquireProcessOutputLease } from './output-lease.js';
import {
  readPublishedGenerationMembers,
  recoverPublishedGeneration,
} from '../artifacts/publication/transaction.js';
import {
  createProjectSession as createSynchronousSession,
  checkSessionPolicies,
} from '../project/session/index.js';
import {
  createProjectIdentity,
  createSessionIdentity,
  makePublicationReceipt,
  makeRevisionIdentity,
  sameRevisionIdentity,
} from '../protocol/identities.js';
import { buildDiagnosticsResult } from '../protocol/diagnostics-result-v1.js';
import { compareDiagnostics } from '../protocol/diagnostic-contracts.js';
import {
  Codes,
  PmsError,
  configRefusal,
  diagnostic,
  outputRefusal,
  requestRefusal,
} from '../protocol/diagnostics.js';
import { normalizeMutationTransaction } from '../project/mutations/transaction.js';
import { captureCandidateBase } from '../project/candidate/base.js';
import { hashCandidateBytes } from '../project/candidate/identity.js';
import { perfNow, recordDuration } from '../observability/metrics.js';
import { ownDefinitionOf } from '../design-system/registry/ingress.js';
import { tokenValueRefusal } from '../design-system/policy/numeric-facts.js';
import {
  discoveryOf,
  entityRecordsOf,
  policyRecordsOf,
  selectEntity,
  selectPolicyEntity,
} from '../design-system/semantics/projections.js';
import {
  addressKey,
  kindOfAddress,
} from '../design-system/semantics/schema.js';
import { enforcementOf } from '../targets/project.js';
import { checkEngineOptions } from './engine-options.js';
import {
  captureAcceptedSnapshot,
  createAcceptedSnapshotStore,
  generatedImportsFor,
} from './accepted-snapshot.js';

export { refusedEngineOption } from './engine-options.js';

// The agent layer's private access to a session (AG-01.1). The symbol is not
// exported from `api/index.js`, so no published entry can reach the hooks.
export const AGENT_SESSION_HOOKS = Symbol('pandamstyle.agentSessionHooks');

/** Private input for discovery on an immutable consumer projection. */
export function discoveryInputOf(snapshot, scope) {
  return {
    scope,
    systemId: snapshot.identity.systemId,
    fingerprint: discoveryOf(snapshot),
    records: entityRecordsOf(snapshot),
    propertyCatalog: snapshot.tooling.manifest.properties.byProperty,
    tokenRefusal: (property, tokenId) =>
      tokenValueRefusal(snapshot.registry, property, tokenId)?.reason ?? null,
    addressKey,
    kindOfAddress,
    select: (selector) => selectEntity(snapshot, selector),
  };
}

/**
 * The only facts of a diagnostic that a task context may use (AG-05.1 §3.5,
 * rule 3). The projection is made here, before the agent layer reads the list,
 * so no code, rule, message or candidate reaches an item, a count or a digest.
 * A position is kept only inside a covered page file.
 */
function violationStubs(diagnostics, pageFiles) {
  const pages = new Set(pageFiles);
  return diagnostics.map(({ severity, source }, index) => {
    const stub = { index, severity };
    if (!pages.has(source?.file)) return stub;
    stub.file = source.file;
    for (const field of ['line', 'column'])
      if (Number.isSafeInteger(source[field])) stub[field] = source[field];
    return stub;
  });
}

// This registry coordinates exclusive output ownership only. It contains no
// project graph, semantic cache, or session object, and entries are removed by
// failed initialization or close().
const activePublisherLeases = new Map();

function canonicalPath(value) {
  const target = path.resolve(value);
  let cursor = target;
  const suffix = [];
  while (true) {
    try {
      const resolved = fs.realpathSync.native(cursor);
      return path.join(resolved, ...suffix);
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') return target;
      const parent = path.dirname(cursor);
      if (parent === cursor) return target;
      suffix.unshift(path.basename(cursor));
      cursor = parent;
    }
  }
}

function snapshotInput(value, seen = new WeakMap()) {
  if (value == null || typeof value !== 'object') return value;
  const prior = seen.get(value);
  if (prior != null) return prior;
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    for (const [key, item] of value) {
      copy.set(snapshotInput(key, seen), snapshotInput(item, seen));
    }
    return copy;
  }
  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    for (const item of value) copy.add(snapshotInput(item, seen));
    return copy;
  }
  const copy = Array.isArray(value)
    ? []
    : Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  for (const key of Reflect.ownKeys(value)) {
    copy[key] = snapshotInput(value[key], seen);
  }
  return copy;
}

// A container (`config`, `transaction`) spread without its `definition`
// property: only `ownDefinitionOf` reads that one, by descriptor (AG-03.1,
// design note §3.8.0). Keys are defined, so an own `__proto__` stays own.
function withoutDefinition(container) {
  const out = {};
  for (const key of Reflect.ownKeys(container)) {
    if (key === 'definition') continue;
    const descriptor = Object.getOwnPropertyDescriptor(container, key);
    if (!descriptor.enumerable) continue;
    Object.defineProperty(out, key, {
      value: container[key],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function snapshotConfigChanges(config) {
  if (config == null || typeof config !== 'object')
    return snapshotInput(config);
  const copy = snapshotInput(withoutDefinition(config));
  if (Object.hasOwn(config, 'definition'))
    copy.definition = ownDefinitionOf(config);
  return copy;
}

function requireConfigObject(config) {
  if (config == null || typeof config !== 'object' || Array.isArray(config))
    throw configRefusal(
      'config',
      'malformed',
      'The session configuration must be an object.',
    );
}

function requireConfigPath(field, value) {
  if (value != null && typeof value !== 'string')
    throw configRefusal(field, 'malformed', `${field} must be a path string.`);
}

function resolveRoots(input, rootDir, outDir) {
  if (!Array.isArray(input) || !input.every((root) => typeof root === 'string'))
    throw configRefusal(
      'roots',
      'malformed',
      'roots must be an array of path strings.',
    );
  const roots = input.map((root) => canonicalPath(path.resolve(rootDir, root)));
  const index = roots.findIndex(
    (root) => !isWithin(rootDir, root) || isWithin(outDir, root),
  );
  if (index !== -1)
    throw configRefusal(
      'roots',
      'path-out-of-bounds',
      `Project root must stay inside rootDir and outside outDir: roots[${index}].`,
      { index },
    );
  return roots;
}

// The generated module belongs to the output directory: its lease and its undo
// copies cover nothing outside of it (#561). The name is joined to `outDir`.
function checkDesignSystemFile(file, outDir) {
  requireConfigPath('designSystemFile', file);
  if (file == null) return;
  const target = canonicalPath(path.join(outDir, file));
  if (path.isAbsolute(file) || target === outDir || !isWithin(outDir, target))
    throw configRefusal(
      'designSystemFile',
      'path-out-of-bounds',
      'designSystemFile must be a path in outDir, relative to it.',
    );
}

/** `none`: the session answers from memory, and holds and writes no output. */
const PUBLICATIONS = Object.freeze(['output', 'none']);

function resolvePublication(name) {
  if (name == null) return 'output';
  if (PUBLICATIONS.includes(name)) return name;
  throw configRefusal(
    'publication',
    'unknown-value',
    `unknown publication; expected one of ${PUBLICATIONS.join(', ')}.`,
    { admitted: [...PUBLICATIONS] },
  );
}

function resolveConfig(config = {}) {
  requireConfigObject(config);
  for (const field of ['rootDir', 'outDir', 'definitionFile'])
    requireConfigPath(field, config[field]);
  const definition = ownDefinitionOf(config);
  const rootDir = canonicalPath(config.rootDir ?? process.cwd());
  const projectId = config.projectId ?? rootDir;
  const outDir = canonicalPath(
    path.resolve(rootDir, config.outDir ?? '.pandamstyle'),
  );
  const roots = resolveRoots(config.roots ?? [], rootDir, outDir);
  checkDesignSystemFile(config.designSystemFile, outDir);
  return {
    ...withoutDefinition(config),
    projectId,
    rootDir,
    outDir,
    publication: resolvePublication(config.publication),
    roots,
    definition,
    engineOptions: checkEngineOptions(
      snapshotInput(config.engineOptions ?? {}),
    ),
    // CE-01.1: browser targets, plain data; absent means the default profile
    // in advisory mode.
    targets: config.targets == null ? null : snapshotInput(config.targets),
  };
}

function isWithin(parent, target) {
  const relative = path.relative(parent, target);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

function resolveMutationPaths(mutation, rootDir, outDir) {
  const resolvePath = (field, index, file) => {
    const resolved = canonicalPath(path.resolve(rootDir, file));
    if (!isWithin(rootDir, resolved) || isWithin(outDir, resolved)) {
      throw requestRefusal(
        'applyChanges',
        field,
        'path-out-of-bounds',
        `Mutation path must stay inside rootDir and outside outDir: ${field}[${index}].`,
        { index },
      );
    }
    return resolved;
  };
  const resolveAll = (field) =>
    mutation[field].map((file, index) => resolvePath(field, index, file));
  return {
    ...mutation,
    changed: resolveAll('changed'),
    added: resolveAll('added'),
    removed: resolveAll('removed'),
    renamed: mutation.renamed.map(({ from, to }, index) => ({
      from: resolvePath('renamed', index, from),
      to: resolvePath('renamed', index, to),
    })),
  };
}

function resolveConfigChanges(changes, normalized) {
  if (changes == null) return undefined;
  requireConfigObject(changes);
  for (const key of ['projectId', 'rootDir', 'outDir', 'publication']) {
    if (changes[key] === undefined) continue;
    const isPath = key === 'rootDir' || key === 'outDir';
    if (isPath && typeof changes[key] !== 'string')
      throw configRefusal(key, 'malformed', `${key} must be a path string.`);
    const value = isPath
      ? canonicalPath(path.resolve(normalized.rootDir, changes[key]))
      : changes[key];
    if (value !== normalized[key]) {
      throw configRefusal(
        key,
        'identity-change',
        `Project identity field ${key} cannot change within a session.`,
      );
    }
  }
  const roots =
    changes.roots === undefined
      ? undefined
      : resolveRoots(changes.roots, normalized.rootDir, normalized.outDir);
  checkDesignSystemFile(changes.designSystemFile, normalized.outDir);
  // The session would refuse these after it opened a revision.
  checkSessionPolicies(changes);
  const definition = ownDefinitionOf(changes);
  return {
    ...withoutDefinition(changes),
    ...(roots === undefined ? {} : { roots }),
    ...(definition === undefined ? {} : { definition }),
    ...(changes.engineOptions === undefined
      ? {}
      : {
          engineOptions: checkEngineOptions(
            snapshotInput(changes.engineOptions),
          ),
        }),
    ...(changes.targets === undefined
      ? {}
      : {
          targets:
            changes.targets == null ? null : snapshotInput(changes.targets),
        }),
  };
}

function snapshotRevision(value) {
  if (value == null || typeof value !== 'object') return value;
  return Object.freeze({
    projectId: value.projectId,
    sessionId: value.sessionId,
    revisionId: value.revisionId,
  });
}

function immutableCopy(value, seen = new WeakMap()) {
  if (value == null || typeof value !== 'object') return value;
  // Bytes cannot be frozen: the caller gets its own.
  if (value instanceof Uint8Array) return Buffer.from(value);
  const prior = seen.get(value);
  if (prior != null) return prior;
  const copy = Array.isArray(value) ? [] : {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) {
    copy[key] = immutableCopy(item, seen);
  }
  return Object.freeze(copy);
}

function snapshotMutation(transaction) {
  if (transaction == null || typeof transaction !== 'object')
    return transaction;
  return {
    ...withoutDefinition(transaction),
    baseRevision: snapshotRevision(transaction.baseRevision),
    definition: ownDefinitionOf(transaction),
    config: snapshotConfigChanges(transaction.config),
    changed: Array.isArray(transaction.changed)
      ? [...transaction.changed]
      : transaction.changed,
    added: Array.isArray(transaction.added)
      ? [...transaction.added]
      : transaction.added,
    removed: Array.isArray(transaction.removed)
      ? [...transaction.removed]
      : transaction.removed,
    renamed: Array.isArray(transaction.renamed)
      ? transaction.renamed.map((move) => ({ ...move }))
      : transaction.renamed,
    sourceOverlays: Array.isArray(transaction.sourceOverlays)
      ? transaction.sourceOverlays.map((entry) => ({ ...entry }))
      : transaction.sourceOverlays,
  };
}

function resolveSourceOverlays(overlays, mutation, rootDir, outDir) {
  if (overlays === undefined) return [];
  const refuse = (reason, message, context) =>
    requestRefusal('applyChanges', 'sourceOverlays', reason, message, context);
  if (!Array.isArray(overlays)) {
    throw refuse('malformed', 'sourceOverlays must be an array.');
  }
  const writablePaths = new Set([
    ...mutation.changed,
    ...mutation.added,
    ...mutation.renamed.map(({ to }) => to),
  ]);
  const seen = new Set();
  return overlays.map((entry, index) => {
    if (
      entry == null ||
      typeof entry.file !== 'string' ||
      entry.file === '' ||
      path.isAbsolute(entry.file) ||
      typeof entry.source !== 'string'
    ) {
      throw refuse(
        'malformed',
        'Each source overlay requires a project-relative file and string source.',
        { index },
      );
    }
    const file = canonicalPath(path.resolve(rootDir, entry.file));
    if (!isWithin(rootDir, file) || isWithin(outDir, file)) {
      throw refuse(
        'path-out-of-bounds',
        `Source overlay must stay inside rootDir and outside outDir: sourceOverlays[${index}].`,
        { index },
      );
    }
    if (!writablePaths.has(file)) {
      throw refuse(
        'path-not-listed',
        `Source overlay path must be listed as changed, added or renamed.to: sourceOverlays[${index}].`,
        { index },
      );
    }
    if (seen.has(file)) {
      throw refuse(
        'duplicate-path',
        `Duplicate source overlay path: sourceOverlays[${index}].`,
        { index },
      );
    }
    seen.add(file);
    return { file, source: entry.source };
  });
}

function snapshotTicket(ticket) {
  if (ticket == null || typeof ticket !== 'object') return ticket;
  return {
    ticketId: ticket.ticketId,
    projectId: ticket.projectId,
    sessionId: ticket.sessionId,
    revision: snapshotRevision(ticket.revision),
    candidateDigest: ticket.candidateDigest,
    state: ticket.state,
  };
}

function requireOptions(value, operation) {
  if (value === null || typeof value !== 'object')
    throw requestRefusal(
      operation,
      'options',
      'malformed',
      `${operation}() options must be an object.`,
    );
}

/** A failed file operation of the publisher, coded without its path. */
function outputFailure(error) {
  if (error instanceof PmsError || typeof error?.syscall !== 'string')
    return error;
  return outputRefusal(
    'filesystem',
    'The output directory or its publication state could not be read or written.',
    { filesystemCode: error.code ?? null },
  );
}

function lifecycleError(code, message, context = {}) {
  return new PmsError([
    diagnostic({
      code,
      phase: 'lifecycle',
      rule: 'session.revision-identity',
      message,
      context,
    }),
  ]);
}

export function createProjectSession(config) {
  let normalized = resolveConfig(config);
  const project = createProjectIdentity(normalized);
  const session = createSessionIdentity(project.projectId);
  const acceptedSnapshots = createAcceptedSnapshotStore({
    projectId: project.projectId,
    sessionId: session.sessionId,
    options: normalized.acceptedSnapshotRetention,
  });
  let implementation = null;
  let revisionId = 0;
  let initializeAttempted = false;
  let initialized = false;
  let validated = null;
  let closed = false;
  // A failed initialize() closes the session. Later calls keep its cause.
  let initializeFailure = null;
  let candidateWorkerJobs = null;
  let candidateManager = null;
  let candidateDrain = null;
  const candidateScopes = new Set();
  let discoveryScope = null;
  let leaseAcquired = false;
  let processOutputLease = null;
  let association = null;
  let lastCandidateDigest = null;
  let nextTicketSequence = 1;
  const tickets = new Map();
  const watchers = new Set();
  const generatedImportMetadata = new Map();
  let operationTail = Promise.resolve();

  const generatedImportsOf = (javascript, sourceFile, designFile) => {
    if (!acceptedSnapshots.enabled) return Object.freeze([]);
    const previous = generatedImportMetadata.get(sourceFile);
    if (
      previous?.javascript === javascript &&
      previous?.designFile === designFile
    )
      return previous.imports;
    const imports = generatedImportsFor(javascript, sourceFile, designFile);
    generatedImportMetadata.set(sourceFile, {
      javascript,
      designFile,
      imports,
    });
    return imports;
  };

  const revision = (id = revisionId) => makeRevisionIdentity(session, id);
  const enqueue = (operation) => {
    const queuedAt = perfNow();
    const result = operationTail.then(async () => {
      recordDuration('project_service_queue_wait_ms', perfNow() - queuedAt);
      const startedAt = perfNow();
      try {
        return await operation();
      } finally {
        recordDuration('project_service_queue_run_ms', perfNow() - startedAt);
      }
    });
    operationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const revokeTickets = () => tickets.clear();
  const releasePublisherLease = async () => {
    await processOutputLease?.release();
    processOutputLease = null;
    if (
      leaseAcquired &&
      activePublisherLeases.get(project.outDir) === session.sessionId
    ) {
      activePublisherLeases.delete(project.outDir);
    }
    leaseAcquired = false;
  };
  const acquirePublisherLease = async () => {
    const owner = activePublisherLeases.get(project.outDir);
    if (owner != null && owner !== session.sessionId) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'Another active Project Service session owns this output directory.',
        {
          reason: 'output-owned',
          projectId: project.projectId,
          outDir: project.outDir,
        },
      );
    }
    activePublisherLeases.set(project.outDir, session.sessionId);
    leaseAcquired = true;
    try {
      processOutputLease = await acquireProcessOutputLease(project.outDir);
    } catch (error) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'Another process holds this output directory lease, or its OS lease address is unavailable.',
        {
          reason: 'output-owned',
          projectId: project.projectId,
          outDir: project.outDir,
          filesystemCode: error.code ?? null,
        },
      );
    }
  };
  const requireOpen = () => {
    if (initializeFailure != null) throw initializeFailure;
    if (closed)
      throw lifecycleError(
        Codes.SESSION_CLOSED,
        'The project session is closed.',
        { reason: 'session-closed' },
      );
  };
  const publishes = normalized.publication === 'output';
  const requirePublication = (operation) => {
    requireOpen();
    if (!publishes)
      throw lifecycleError(
        Codes.INVALID_REVISION,
        `${operation} is refused: this session has publication 'none'.`,
        { reason: 'publication-disabled' },
      );
  };
  const requireInitialized = (operation) => {
    requireOpen();
    if (!initialized || implementation == null) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        `${operation} requires an initialized session.`,
        { reason: 'not-initialized' },
      );
    }
  };
  const requireRevision = (expected, operation) => {
    requireInitialized(operation);
    if (
      expected == null ||
      typeof expected.projectId !== 'string' ||
      typeof expected.sessionId !== 'string' ||
      !Number.isSafeInteger(expected.revisionId) ||
      expected.revisionId < 1
    ) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        `${operation} requires a complete project/session/revision identity.`,
        {
          reason: 'malformed-identity',
          expected: expected ?? null,
          current: revision(),
        },
      );
    }
    if (
      expected.projectId !== project.projectId ||
      expected.sessionId !== session.sessionId
    ) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        `${operation} received a foreign project or session revision.`,
        { reason: 'foreign-identity', expected, current: revision() },
      );
    }
    if (!sameRevisionIdentity(expected, revision())) {
      throw lifecycleError(
        Codes.STALE_REVISION,
        `${operation} requires the exact current project/session/revision identity.`,
        { reason: 'revision-mismatch', expected, current: revision() },
      );
    }
  };
  const requireValidated = (expected, operation, requireValid = false) => {
    requireRevision(expected, operation);
    if (
      validated == null ||
      !sameRevisionIdentity(validated.revision, revision())
    ) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        `${operation} requires validation of the current revision first.`,
        { reason: 'not-validated' },
      );
    }
    if (requireValid && !validated.ok) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        `${operation} requires a valid current revision.`,
        { reason: 'revision-invalid' },
      );
    }
  };
  // A design-system identity is reported for the current revision only when
  // the current build was derived from its definition and configuration (I9).
  const currentDesignSystem = () => {
    const identity = implementation?._designSystemIdentity() ?? null;
    return identity?.current === true ? identity : null;
  };
  const protocolResult = (legacy, options = {}) => {
    const identity = currentDesignSystem();
    const generationId = legacy?.generation?.generationId ?? null;
    const committed =
      generationId != null && association?.generationId === generationId
        ? association
        : null;
    return buildDiagnosticsResult({
      legacy,
      revision: revision(legacy?.revisionId ?? revisionId),
      designSystem: {
        systemId: identity?.systemId ?? null,
        registryDigest: options.consult
          ? null
          : (identity?.registryDigest ?? null),
      },
      candidateLimit: options.candidateLimit,
      repairDomain:
        identity == null
          ? null
          : (query) => implementation._repairDomain(query),
      entities:
        identity == null
          ? null
          : () =>
              entityRecordsOf(implementation._currentDesignSystemSnapshot()),
      sourceDigestOf: (file) =>
        implementation._consumerSourceDigest(
          path.resolve(normalized.rootDir, file),
        ),
      onDomain: options.onDomain,
      onSite: options.onSite,
      rootDir: normalized.rootDir,
      artifactRevision: committed?.artifactRevision ?? null,
      artifactDigest: options.consult
        ? null
        : (committed?.artifactDigest ?? null),
      associationRevision:
        committed?.associationRevision ??
        (legacy?.generation?.published === true ? revision() : null),
    });
  };
  const summary = (value, options = {}) =>
    immutableCopy({
      ...value,
      revision: revision(value?.revisionId ?? revisionId),
      agentResult:
        value?.agentResult == null
          ? null
          : protocolResult(value.agentResult, options),
    });

  async function initialize() {
    requireOpen();
    if (initializeAttempted) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'initialize() may be called only once per session.',
        { reason: 'already-initialized' },
      );
    }
    initializeAttempted = true;
    try {
      // Without publication the output is another session's: its lease, its
      // files and an interrupted publication of it are neither held nor read.
      if (publishes) await acquirePublisherLease();
      const recovered = publishes
        ? recoverPublishedGeneration(normalized.outDir)
        : null;
      implementation = createSynchronousSession({
        ...normalized,
        // Snapshot retention is bounded by the public project's rootDir. A
        // caller-supplied config field cannot disable that trust boundary.
        rootDirBoundary: true,
        // The stable Project Service owns the publication strategy. Delta
        // publication persists generation identity and lets the publisher
        // reconcile output across cold session restarts.
        publishVariant: 'session_incremental_publish_css',
        initialGenerationId: recovered?.generationId ?? 0,
      });
      const value = implementation.initialize();
      initialized = true;
      revisionId = value.revisionId;
      association = recovered ?? implementation.current();
      lastCandidateDigest = recovered?.candidateDigest ?? null;
      return summary(value);
    } catch (error) {
      initializeFailure = outputFailure(error);
      implementation?.close();
      implementation = null;
      acceptedSnapshots.close();
      await releasePublisherLease();
      closed = true;
      normalized = {
        ...normalized,
        roots: [],
        definition: null,
        engineOptions: {},
      };
      throw initializeFailure;
    }
  }

  async function applyChanges(transaction) {
    requireInitialized('applyChanges()');
    for (const field of ['changed', 'added', 'removed', 'renamed']) {
      if (!Array.isArray(transaction?.[field])) {
        throw requestRefusal(
          'applyChanges',
          field,
          'malformed',
          `applyChanges() requires a complete transaction; ${field} must be an array.`,
        );
      }
    }
    if (typeof transaction?.mode !== 'string') {
      throw requestRefusal(
        'applyChanges',
        'mode',
        'malformed',
        'applyChanges() requires a mutation transaction mode.',
      );
    }
    requireRevision(transaction?.baseRevision, 'applyChanges()');
    const mutation = resolveMutationPaths(
      normalizeMutationTransaction(transaction),
      normalized.rootDir,
      normalized.outDir,
    );
    const sourceOverlays = resolveSourceOverlays(
      transaction?.sourceOverlays,
      mutation,
      normalized.rootDir,
      normalized.outDir,
    );
    const value = implementation.applyChanges({
      mutation,
      sourceOverlays,
      definition: transaction?.definition,
      config: resolveConfigChanges(transaction?.config, normalized),
    });
    revokeTickets();
    revisionId = value.revisionId;
    validated = null;
    return summary(value);
  }

  async function validate(expectedRevision) {
    requireRevision(expectedRevision, 'validate()');
    validated = null;
    try {
      const value = implementation.validate();
      if (acceptedSnapshots.enabled) {
        const covered = new Set(
          implementation.coverageOrder().map(([file]) => path.resolve(file)),
        );
        for (const file of generatedImportMetadata.keys()) {
          if (!covered.has(path.resolve(file)))
            generatedImportMetadata.delete(file);
        }
      }
      validated = { revision: revision(), ok: value.ok === true };
      // Revalidating the same valid revision preserves its ticket.
      // commitPrepared still checks the candidate digest before publishing.
      if (!validated.ok) revokeTickets();
      return summary(value);
    } catch (error) {
      validated = null;
      revokeTickets();
      throw error;
    }
  }

  async function compile(expectedRevision, options = {}) {
    requirePublication('compile()');
    requireRevision(expectedRevision, 'compile()');
    if (
      validated == null ||
      !sameRevisionIdentity(validated.revision, revision())
    ) {
      await validate(revision());
    }
    if (!validated.ok) {
      revokeTickets();
      // The diagnostics of `agentResult()`, with their paths in the project.
      const result = protocolResult(implementation.agentResult({ revisionId }));
      throw new PmsError(result.diagnostics);
    }
    try {
      const candidateDigest =
        options.candidateDigest ?? implementation._publicationCandidateDigest();
      const previousGenerationId = Number.isSafeInteger(
        association?.generationId,
      )
        ? association.generationId
        : 0;
      const targetGenerationId =
        previousGenerationId > 0 &&
        candidateDigest != null &&
        candidateDigest === lastCandidateDigest
          ? previousGenerationId
          : previousGenerationId + 1;
      const result = implementation.compile({
        revisionIdentity: revision(),
        generationId: targetGenerationId,
        candidateDigest,
      });
      const committedGenerationId = result.generationId ?? null;
      const artifactRevision =
        snapshotRevision(result.artifactRevisionIdentity) ?? revision();
      const artifactDigest = result.artifactDigest ?? null;
      lastCandidateDigest = result.candidateDigest ?? candidateDigest;
      association = immutableCopy({
        generationId: committedGenerationId,
        artifactRevision,
        associationRevision:
          snapshotRevision(result.associationRevisionIdentity) ?? revision(),
        artifactDigest,
        designSystem: {
          systemId: identitySystemId(result),
          registryDigest: result.registryDigest ?? null,
        },
        publication: result.publication ?? null,
      });
      revokeTickets();
      const receipt = makePublicationReceipt({
        revision: revision(),
        artifactRevision,
        artifactDigest,
        generationId: committedGenerationId,
        designSystem: association.designSystem,
        publication: association.publication,
      });
      if (acceptedSnapshots.enabled) {
        try {
          const generated =
            implementation._canonicalArtifactsForCurrentRevision();
          const coveredFiles = new Set(
            implementation.coverageOrder().map(([file]) => path.resolve(file)),
          );
          const cssSourceMap = generated.files.find(
            (member) => member.kind === 'css',
          ).sourceMap;
          for (const file of generatedImportMetadata.keys()) {
            if (!coveredFiles.has(path.resolve(file)))
              generatedImportMetadata.delete(file);
          }
          const modules = implementation.fileStates().flatMap((fileState) => {
            if (!coveredFiles.has(path.resolve(fileState.file))) return [];
            if (!isWithin(normalized.rootDir, canonicalPath(fileState.file))) {
              throw lifecycleError(
                Codes.INVALID_REVISION,
                'Accepted snapshots cannot retain sources outside rootDir.',
                { reason: 'outside-root-retention' },
              );
            }
            const compiled = implementation._artifactFor(fileState.file);
            if (compiled == null) return [];
            return [
              {
                source: path
                  .relative(normalized.rootDir, fileState.file)
                  .split(path.sep)
                  .join('/'),
                sourceDigest: compiled.sourceHash,
                javascript: compiled.code,
                sourceMap: compiled.sourceMap,
                dependencies: [...compiled.dependencies],
                revision: receipt.associationRevision,
                designSystem: receipt.designSystem,
                abiVersion: receipt.abiVersion,
                transformedRevision: revision(fileState.compiledRevision),
                generatedImports: generatedImportsOf(
                  compiled.code,
                  fileState.file,
                  path.join(
                    normalized.outDir,
                    generated.files.find(
                      (member) => member.kind === 'design-module',
                    ).file,
                  ),
                ),
              },
            ];
          });
          acceptedSnapshots.retain(
            captureAcceptedSnapshot({
              receipt,
              candidateDigest: lastCandidateDigest,
              generated,
              cssSourceMap,
              modules,
              outDir: normalized.outDir,
            }),
          );
        } catch (error) {
          // Canonical publication has already succeeded. Byte retention is a
          // distinct availability domain and cannot roll that commit back.
          acceptedSnapshots.recordFailure(receipt.associationRevision, error);
        }
      }
      return receipt;
    } catch (error) {
      revokeTickets();
      throw outputFailure(error);
    }
  }

  async function current() {
    requireOpen();
    return immutableCopy({
      revision: initialized ? revision() : null,
      generation:
        association == null || association.generationId == null
          ? null
          : association,
    });
  }

  async function agentResult(expectedRevision, options = {}) {
    requireValidated(expectedRevision, 'agentResult()');
    requireOptions(options, 'agentResult');
    const legacy = implementation.agentResult({
      revisionId,
      candidateLimit: options.candidateLimit,
    });
    return legacy == null ? null : protocolResult(legacy, options);
  }

  const requireCurrentDesignSystem = (operation) => {
    const identity = implementation._designSystemIdentity();
    if (identity?.current === true) return identity;
    throw lifecycleError(
      Codes.INVALID_REVISION,
      `${operation} requires a design system built for the current revision.`,
      {
        reason: 'design-system-unavailable',
        revision: revision(),
        lastValidDesignSystem:
          identity == null
            ? null
            : {
                systemId: identity.systemId,
                registryDigest: identity.registryDigest,
                derivedFromRevision: revision(identity.derivedFromRevisionId),
              },
      },
    );
  };

  async function candidateTokens(query = {}) {
    requireRevision(query.revision, 'candidateTokens()');
    requireCurrentDesignSystem('candidateTokens()');
    const result = implementation.candidateTokens({
      category: query.category,
      offset: query.offset,
      limit: query.limit,
      allowPrivate: false,
    });
    return immutableCopy({
      revision: revision(),
      category: result.category,
      offset: result.offset,
      limit: result.limit,
      total: result.total,
      truncated: result.truncated,
      candidates: implementation
        ._candidateTokenEntries(result.tokens)
        .map(({ tokenId, category }) => Object.freeze({ tokenId, category })),
    });
  }

  async function requestFullAudit(expectedRevision) {
    requirePublication('requestFullAudit()');
    requireValidated(expectedRevision, 'requestFullAudit()', true);
    return immutableCopy({
      ...implementation.requestFullAudit({ revisionId }),
      revision: revision(),
    });
  }

  async function auditMutationSet(expectedRevision) {
    requireRevision(expectedRevision, 'auditMutationSet()');
    return immutableCopy({
      ...implementation.verifyMutationSet(),
      revision: revision(),
    });
  }

  async function watch(options = {}) {
    requireInitialized('watch()');
    requireOptions(options, 'watch');
    const onRevision = options.onRevision;
    const onError = options.onError;
    const onResync = options.onResync;
    let stopped = false;
    let queuedOperation = null;
    let resyncOperation = null;

    const reportError = (error) => {
      if (typeof onError !== 'function') return;
      try {
        onError(error);
      } catch {
        /* host callbacks do not alter Project Service state */
      }
    };
    const reportRevision = (result) => {
      if (typeof onRevision !== 'function') return;
      try {
        onRevision(result);
      } catch (error) {
        reportError(error);
      }
    };
    const submitMutation = (transaction) => {
      if (stopped) return Promise.resolve(null);
      const snapshot = {
        mode: 'watcher',
        changed: [...(transaction.changed ?? [])],
        added: [...(transaction.added ?? [])],
        removed: [...(transaction.removed ?? [])],
        renamed: (transaction.renamed ?? []).map((move) => ({ ...move })),
      };
      const operation = enqueue(() =>
        applyChanges({ ...snapshot, baseRevision: revision() }),
      );
      queuedOperation = operation;
      operation.then(reportRevision, reportError).then(() => {
        if (queuedOperation === operation) queuedOperation = null;
      });
      return operation;
    };
    const submitResync = (reason) => {
      if (stopped) return Promise.resolve(null);
      if (resyncOperation != null) return resyncOperation;
      const operation = enqueue(() =>
        applyChanges({
          baseRevision: revision(),
          mode: 'full-discovery',
          changed: [],
          added: [],
          removed: [],
          renamed: [],
          forceFullDiscovery: true,
        }),
      );
      resyncOperation = operation;
      operation.then((result) => {
        reportRevision(result);
        if (typeof onResync === 'function') {
          try {
            onResync(reason, result);
          } catch (error) {
            reportError(error);
          }
        }
      }, reportError);
      return operation;
    };

    const provider = implementation.watch({
      debounceMs: options.debounceMs,
      maxPending: options.maxPending,
      onFlush: (transaction) => {
        void submitMutation(transaction).catch(() => {});
      },
      onResync: (reason) => {
        void submitResync(reason).catch(() => {});
      },
    });

    const handle = {
      name: provider.name,
      mode: provider.mode,
      get established() {
        return provider.established;
      },
      startFailures: immutableCopy(provider.startFailures),
      flush() {
        if (stopped) return Promise.resolve(null);
        const transaction = provider.pending();
        if (transaction != null) return submitMutation(transaction);
        if (provider.journal.resyncRequired) {
          return submitResync(provider.journal.resyncReason);
        }
        return queuedOperation ?? Promise.resolve(null);
      },
      stats() {
        return immutableCopy(provider.stats());
      },
      close() {
        if (stopped) return;
        stopped = true;
        provider.close();
        watchers.delete(handle);
      },
    };
    watchers.add(handle);
    return Object.freeze(handle);
  }

  async function readArtifact(expectedRevision, moduleId) {
    requireValidated(expectedRevision, 'readArtifact()', true);
    if (
      typeof moduleId !== 'string' ||
      moduleId === '' ||
      path.isAbsolute(moduleId)
    ) {
      throw requestRefusal(
        'readArtifact',
        'moduleId',
        'malformed',
        'readArtifact() requires a project-relative moduleId.',
      );
    }
    const source = canonicalPath(path.resolve(normalized.rootDir, moduleId));
    if (
      !isWithin(normalized.rootDir, source) ||
      isWithin(normalized.outDir, source)
    ) {
      throw requestRefusal(
        'readArtifact',
        'moduleId',
        'path-out-of-bounds',
        'readArtifact() moduleId must stay inside rootDir and outside outDir.',
      );
    }
    const compiled = implementation._artifactFor(source);
    if (compiled == null) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        `No compiled artifact is available for ${moduleId}.`,
        {
          reason: 'uncovered-source',
          covered: false,
          moduleId: path
            .relative(normalized.rootDir, source)
            .split(path.sep)
            .join('/'),
        },
      );
    }
    const generated = acceptedSnapshots.enabled
      ? implementation._canonicalArtifactsForCurrentRevision()
      : null;
    const css =
      generated == null
        ? implementation._cssForCurrentRevision()
        : generated.files.find((member) => member.kind === 'css')?.content;
    if (css == null) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'No validated CSS artifact is available for the current revision.',
        { reason: 'no-css-artifact' },
      );
    }
    const identity = currentDesignSystem();
    return immutableCopy({
      source: path
        .relative(normalized.rootDir, source)
        .split(path.sep)
        .join('/'),
      sourceDigest: compiled.sourceHash,
      javascript: compiled.code,
      generatedImports:
        generated == null
          ? []
          : generatedImportsOf(
              compiled.code,
              source,
              path.join(
                normalized.outDir,
                generated.files.find(
                  (member) => member.kind === 'design-module',
                ).file,
              ),
            ),
      sourceMap: compiled.sourceMap,
      css: [
        {
          file: 'styles.css',
          content: css,
          sourceMap: implementation._cssSourceMapFor(css),
        },
      ],
      dependencies: [...compiled.dependencies],
      revision: revision(),
      designSystem: {
        systemId: identity?.systemId ?? null,
        registryDigest: identity?.registryDigest ?? null,
      },
      abiVersion: 1,
    });
  }

  async function readGeneratedArtifacts(expectedRevision) {
    requireValidated(expectedRevision, 'readGeneratedArtifacts()', true);
    const generated = implementation._canonicalArtifactsForCurrentRevision();
    if (generated == null) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'No canonical generated artifacts are available for the current revision.',
        { reason: 'no-generated-artifacts' },
      );
    }
    return immutableCopy({
      ...generated,
      revision: revision(),
    });
  }

  async function pinAcceptedSnapshot(expectedRevision, options) {
    requireInitialized('pinAcceptedSnapshot()');
    return acceptedSnapshots.pin(expectedRevision, options);
  }

  async function readAcceptedArtifact(pin, moduleId, sourceDigest) {
    requireInitialized('readAcceptedArtifact()');
    if (
      typeof moduleId !== 'string' ||
      moduleId === '' ||
      path.isAbsolute(moduleId) ||
      moduleId.includes('\\') ||
      moduleId
        .split('/')
        .some((part) => part === '..' || part === '.' || part === '')
    ) {
      throw requestRefusal(
        'readAcceptedArtifact',
        'moduleId',
        'malformed',
        'readAcceptedArtifact() requires a project-relative POSIX moduleId.',
      );
    }
    return acceptedSnapshots.read(pin, moduleId, sourceDigest);
  }

  async function releaseAcceptedSnapshot(pin) {
    requireInitialized('releaseAcceptedSnapshot()');
    return acceptedSnapshots.release(pin);
  }

  async function acceptedSnapshotRetentionStats() {
    requireOpen();
    return acceptedSnapshots.stats();
  }

  /** CE-09.2: the files that the definition names, and whether one moved. */
  async function resourceFiles() {
    requireInitialized('resourceFiles()');
    return implementation._resourceFiles();
  }

  async function preparePublication(expectedRevision) {
    requirePublication('preparePublication()');
    requireRevision(expectedRevision, 'preparePublication()');
    if (
      validated == null ||
      !sameRevisionIdentity(validated.revision, revision())
    ) {
      await validate(revision());
    }
    if (!validated.ok) {
      revokeTickets();
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'Invalid revisions cannot prepare publication.',
        { reason: 'revision-invalid' },
      );
    }
    const candidateDigest = implementation._publicationCandidateDigest();
    if (candidateDigest == null) {
      revokeTickets();
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'The validated revision has no publishable artifact candidate.',
        { reason: 'no-publishable-candidate' },
      );
    }
    revokeTickets();
    const id = `${session.sessionId}:${nextTicketSequence}`;
    nextTicketSequence += 1;
    const ticket = Object.freeze({
      ticketId: id,
      projectId: project.projectId,
      sessionId: session.sessionId,
      revision: revision(),
      candidateDigest,
      state: 'prepared',
    });
    tickets.set(id, {
      projectId: project.projectId,
      sessionId: session.sessionId,
      revision: revision(),
      candidateDigest,
    });
    return ticket;
  }

  async function commitPrepared(inputTicket) {
    requirePublication('commitPrepared()');
    const ticket = snapshotTicket(inputTicket);
    if (
      ticket?.projectId !== project.projectId ||
      ticket?.sessionId !== session.sessionId ||
      ticket?.revision?.projectId !== project.projectId ||
      ticket?.revision?.sessionId !== session.sessionId
    ) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'Publication ticket belongs to another project or session.',
        { reason: 'foreign-ticket' },
      );
    }
    const currentTicket = tickets.get(ticket?.ticketId);
    if (
      currentTicket == null ||
      ticket?.state !== 'prepared' ||
      currentTicket.projectId !== project.projectId ||
      currentTicket.sessionId !== session.sessionId ||
      !sameRevisionIdentity(currentTicket.revision, ticket?.revision) ||
      currentTicket.candidateDigest !== ticket?.candidateDigest ||
      !sameRevisionIdentity(ticket.revision, revision()) ||
      currentTicket.candidateDigest !==
        implementation._publicationCandidateDigest()
    ) {
      if (currentTicket != null) tickets.delete(ticket.ticketId);
      throw lifecycleError(
        Codes.STALE_REVISION,
        'Publication ticket is stale, revoked, or no longer matches its candidate.',
        { reason: 'ticket-stale' },
      );
    }
    tickets.delete(ticket.ticketId);
    return compile(ticket.revision, {
      candidateDigest: currentTicket.candidateDigest,
    });
  }

  async function abortPrepared(inputTicket) {
    const ticket = snapshotTicket(inputTicket);
    if (
      ticket?.projectId != null &&
      (ticket.projectId !== project.projectId ||
        ticket.sessionId !== session.sessionId)
    ) {
      throw lifecycleError(
        Codes.INVALID_REVISION,
        'Publication ticket belongs to another project or session.',
        { reason: 'foreign-ticket' },
      );
    }
    const currentTicket = tickets.get(ticket?.ticketId);
    if (currentTicket == null) return false;
    if (
      !sameRevisionIdentity(currentTicket.revision, ticket?.revision) ||
      currentTicket.candidateDigest !== ticket?.candidateDigest
    ) {
      throw lifecycleError(
        Codes.STALE_REVISION,
        'Publication ticket is stale or does not match the prepared candidate.',
        { reason: 'ticket-stale' },
      );
    }
    tickets.delete(ticket.ticketId);
    return true;
  }

  async function close() {
    if (closed) return;
    closed = true;
    discoveryScope = null;
    revokeTickets();
    for (const watcher of [...watchers]) watcher.close();
    watchers.clear();
    const ownedImplementation = implementation;
    const ownedCandidateJobs = candidateWorkerJobs;
    candidateManager?.close();
    candidateManager = null;
    candidateWorkerJobs = null;
    candidateScopes.clear();
    implementation = null;
    validated = null;
    association = null;
    generatedImportMetadata.clear();
    acceptedSnapshots.close();
    try {
      await Promise.all([candidateDrain, ownedCandidateJobs?.close()]);
    } finally {
      try {
        ownedImplementation?.close();
      } finally {
        await releasePublisherLease();
        normalized = {
          ...normalized,
          roots: [],
          definition: null,
          engineOptions: {},
        };
      }
    }
  }

  // ------------------------------------------------- AG-01.1 agent hooks ----
  //
  // Each hook is one queued step, so its identities and its value describe the
  // same session state. `beforeStart` runs first inside the step: the agent
  // layer cancels there, before any effect. Rejections the agent maps to
  // invalid input are returned as `{ rejected }`, never thrown as lifecycle
  // codes. Nothing here runs unless the agent layer calls it.
  const portableFile = (file) =>
    typeof file === 'string' && path.isAbsolute(file)
      ? path.relative(normalized.rootDir, file).split(path.sep).join('/')
      : file;
  const currentDiscoveryIdentity = () => {
    const snapshot = implementation._currentDesignSystemSnapshot();
    if (snapshot == null) return null;
    const { schemaVersion, digest } = discoveryOf(snapshot);
    return { schemaVersion, digest };
  };
  const agentIdentities = () => {
    const identity = implementation?._designSystemIdentity() ?? null;
    const live = initialized && !closed;
    return {
      projectId: project.projectId,
      sessionId: session.sessionId,
      revision: live ? revision() : null,
      discovery: live ? currentDiscoveryIdentity() : null,
      designSystem:
        live && identity?.current === true
          ? {
              systemId: identity.systemId,
              registryDigest: null,
            }
          : null,
      lastValidDesignSystem:
        live && identity != null && identity.current !== true
          ? {
              systemId: identity.systemId,
              registryDigest: null,
              derivedFromRevision: revision(identity.derivedFromRevisionId),
            }
          : null,
    };
  };
  const agentStep = (beforeStart, step) =>
    enqueue(async () => {
      beforeStart?.();
      const value = await step();
      return { identities: agentIdentities(), value };
    });
  async function candidateStep(beforeStart, step) {
    const start = () =>
      candidateDrain == null ? step() : { drain: candidateDrain };
    for (;;) {
      const response = await agentStep(beforeStart, start);
      if (response.value?.drain == null) return response;
      // Wait outside the owner queue without overlapping two worker budgets.
      await response.value.drain;
    }
  }
  function candidateBase(expected) {
    requireValidated(expected, 'candidateBase');
    // The worker reconstructs the registry and needs its exact identity. The
    // agent identities withhold that digest.
    const { systemId, registryDigest } =
      requireCurrentDesignSystem('candidateBase');
    return captureCandidateBase({
      ...implementation._candidateInputs(),
      revision: revision(),
      designSystem: { systemId, registryDigest },
      discovery: currentDiscoveryIdentity(),
    });
  }
  const affectedPage = (offset, limit) => {
    const page = implementation._affectedCoverage({ offset, limit });
    return {
      total: page.total,
      entries: page.entries.map((entry) => ({
        file: portableFile(entry.file),
        role: entry.role ?? null,
        analysed: entry.analysed === true,
        removed: entry.removed === true,
      })),
    };
  };
  const currentDocument = (candidateLimit, onDomain, onSite) =>
    protocolResult(implementation.agentResult({ revisionId, candidateLimit }), {
      candidateLimit,
      onDomain,
      onSite,
      consult: true,
    });
  const candidateCategory = (selector, candidateLimit) => {
    if (selector.kind === 'category') return { category: selector.category };
    if (selector.kind === 'category-index') {
      const categories = implementation._candidateCategories();
      return selector.index < categories.length
        ? { category: categories[selector.index] }
        : { rejected: 'index-out-of-range' };
    }
    requireValidated(revision(), 'diagnostics.candidates');
    if (selector.fix != null && selector.list !== 'fix')
      return { rejected: 'no-candidate-domain' };
    if (selector.list != null) {
      let entries;
      const { diagnostics } = currentDocument(
        candidateLimit,
        (domain, values) => {
          if (domain.index === selector.index && domain.list === selector.list)
            entries = values;
        },
      );
      if (selector.index >= diagnostics.length)
        return { rejected: 'index-out-of-range' };
      return entries == null
        ? { rejected: 'no-candidate-domain' }
        : { entries };
    }
    const diagnostics = currentDocument(candidateLimit).diagnostics;
    if (selector.index >= diagnostics.length)
      return { rejected: 'index-out-of-range' };
    const { expected, context } = diagnostics[selector.index];
    const category = expected?.category ?? null;
    if (category != null && typeof context.property === 'string') {
      const domain = { kind: 'token', category };
      const tokens = implementation._repairDomain({
        ...domain,
        property: context.property,
      });
      if (
        tokens != null &&
        tokens.length !== implementation._repairDomain(domain)?.length
      ) {
        return {
          entries: implementation
            ._candidateTokenEntries(tokens)
            .map(({ tokenId, category }) => ({ tokenId, category })),
        };
      }
    }
    return category == null
      ? { rejected: 'no-candidate-domain' }
      : { category };
  };
  const agentHooks = Object.freeze({
    closed: () => closed,
    paths: () => ({ rootDir: project.rootDir, outDir: project.outDir }),
    // A validated source failure is a usable base if its design system built.
    // Capturing it here never runs validation or consults the filesystem.
    candidateBase: (expected) => {
      const requestedRevision = snapshotRevision(expected);
      return enqueue(() => candidateBase(requestedRevision));
    },
    // One owner step gives the diagnostics and the base of the same revision.
    // It allocates no candidate and starts no worker.
    repairInputs: (expected, options, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'repair');
        const base = candidateBase(expected);
        // Where each diagnostic is written. Only the planner reads it.
        const sites = new Map();
        const document = currentDocument(
          options.candidateLimit,
          undefined,
          (index, site) => sites.set(index, site),
        );
        return { document, base, sites };
      }),
    // Keep the checked source transaction in one owner step. The callback
    // owns the storage lease and can capture the base without re-enqueueing.
    candidateApplyStep: (operation) => enqueue(() => operation(candidateBase)),
    // Compares the source of the current revision, valid or not, with the disk.
    // The host asks it about a watcher event that its own write caused.
    sourceCurrent: (file) =>
      enqueue(() => {
        const absolute = path.resolve(normalized.rootDir, file);
        const held = implementation?._sourceDigest(absolute) ?? null;
        try {
          return held === hashCandidateBytes(fs.readFileSync(absolute));
        } catch {
          return false;
        }
      }),
    // A declared check pins its own snapshot. This refuses another revision
    // first, with the identities that every revision-bound operation gives.
    applicationCheck: (expected, beforeStart) =>
      agentStep(beforeStart, () => requireRevision(expected, 'checks.run')),
    candidateStart: (beforeStart, start) =>
      candidateStep(beforeStart, () => {
        requireInitialized('candidate');
        return start({
          manager: (scope, creating) => {
            if (creating) {
              candidateManager ??= scope.createManager(
                (createJobs) => (candidateWorkerJobs ??= createJobs()),
              );
              candidateScopes.add(scope);
            }
            return candidateManager;
          },
          capture: candidateBase,
          revision: revision(),
        });
      }),
    candidateFinish: (finish) =>
      agentStep(null, () => finish(closed ? null : revision())),
    candidateRetained: (read) =>
      closed ? null : read(candidateManager, revision()),
    disposeCandidateScope: (scope) =>
      enqueue(() => {
        if (!candidateScopes.delete(scope)) return { pending: candidateDrain };
        if (candidateScopes.size !== 0)
          return { pending: Promise.all(candidateManager.dispose(scope)) };

        candidateManager.close();
        candidateManager = null;
        candidateDrain = candidateWorkerJobs.close().finally(() => {
          candidateDrain = null;
        });
        candidateWorkerJobs = null;
        return { pending: candidateDrain };
      })
        .then(({ pending }) => pending)
        .then(() => undefined),
    // The trusted candidate layer installs a shared job table on first use.
    // Starting jobs stays outside the owner queue so it can always close them.
    ownCandidateWorkerJobs: (create) =>
      candidateStep(null, () => {
        requireInitialized('ownCandidateWorkerJobs');
        return (candidateWorkerJobs ??= create());
      }).then(({ value }) => value),
    // What the session recorded already. It validates and publishes nothing, and
    // a revision that nobody validated has no result.
    measurements: (expected, beforeStart) =>
      agentStep(beforeStart, () => {
        requireRevision(expected, 'measurement.collect');
        const legacy =
          validated != null &&
          sameRevisionIdentity(validated.revision, revision())
            ? implementation.agentResult({ revisionId, candidateLimit: 0 })
            : null;
        const severities = legacy?.diagnostics?.map(({ severity }) => severity);
        return {
          timings: legacy?.timings ?? null,
          diagnostics:
            severities == null
              ? null
              : {
                  errors: severities.filter((value) => value === 'error')
                    .length,
                  warnings: severities.filter((value) => value === 'warning')
                    .length,
                },
          publication:
            association?.generationId == null
              ? null
              : {
                  generationId: association.generationId,
                  revision: association.associationRevision,
                  byKind: association.publication?.byKind ?? null,
                },
        };
      }),
    status: (beforeStart, scope) =>
      agentStep(beforeStart, () => {
        requireOpen();
        const generationId = association?.generationId ?? null;
        const checked =
          validated != null &&
          sameRevisionIdentity(validated.revision, revision());
        return {
          initialized,
          generationId,
          validity: !checked
            ? 'not-validated'
            : validated.ok
              ? 'valid'
              : 'invalid',
          // After a restart this is the revision of the owner that published.
          publishedRevision:
            generationId == null
              ? null
              : (association.associationRevision ?? null),
          candidate: candidateManager?.lastCheck(scope) ?? null,
        };
      }),
    check: (expected, options, beforeStart) =>
      agentStep(beforeStart, async () => {
        requireRevision(expected, 'check');
        // A verdict for the exact current revision is reused, so a reader
        // never revokes a live publication ticket (F1). Without one, no live
        // ticket can exist: preparing one validates first.
        if (
          validated == null ||
          !sameRevisionIdentity(validated.revision, revision())
        ) {
          await validate(revision());
        }
        return {
          document: currentDocument(options.candidateLimit),
          affected: affectedPage(0, options.affectedLimit).entries,
        };
      }),
    document: (expected, options, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'records.read');
        return { document: currentDocument(options.candidateLimit) };
      }),
    compareDiagnostics: (expected, baseline, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'diagnostics.compare');
        const coverage = implementation._consumerComparisonCoverage();
        return compareDiagnostics(
          baseline,
          revision(),
          currentDocument(0),
          (file) => {
            if (
              path.isAbsolute(file) ||
              file.includes('\\') ||
              file
                .split('/')
                .some((part) => part === '' || part === '.' || part === '..')
            )
              return null;
            const absolute = path.resolve(normalized.rootDir, file);
            if (coverage.analysed.has(absolute)) {
              return {
                present: true,
                sourceDigest: implementation._consumerSourceDigest(absolute),
              };
            }
            return coverage.removed.has(absolute) ? { present: false } : null;
          },
        );
      }),
    extensionTargets: (expected, { operation, target, parent }, beforeStart) =>
      agentStep(beforeStart, () => {
        requireRevision(expected, operation);
        requireCurrentDesignSystem(operation);
        const snapshot = implementation._currentDesignSystemSnapshot();
        const hasEntity = (address) =>
          selectEntity(snapshot, { kind: 'address', address }).rejected == null;
        return {
          targetExists: target != null && hasEntity(target),
          parentExists: parent == null || hasEntity(parent),
        };
      }),
    describe: (expected, { selector, offset, limit }, beforeStart) =>
      agentStep(beforeStart, () => {
        requireRevision(expected, 'describe');
        requireCurrentDesignSystem('describe');
        const snapshot = implementation._currentDesignSystemSnapshot();
        const selection = selectPolicyEntity(snapshot, selector);
        if (selection.rejected != null) return selection;
        const { index, children, entitiesTotal } = selection;
        const total = 1 + children.length;
        const indexes = children.slice(
          Math.max(0, offset - 1),
          offset + limit - 1,
        );
        if (offset === 0) indexes.unshift(index);
        const records = policyRecordsOf(snapshot);
        return {
          index,
          entitiesTotal,
          total,
          indexes,
          entries: indexes.map((i) => records[i]),
        };
      }),
    entityRecord: (expected, index, beforeStart) =>
      agentStep(beforeStart, () => {
        requireRevision(expected, 'records.read');
        requireCurrentDesignSystem('records.read');
        return policyRecordsOf(implementation._currentDesignSystemSnapshot())[
          index
        ];
      }),
    cssCapabilities: (expected, { feature, offset, limit }, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'css.capabilities');
        requireCurrentDesignSystem('css.capabilities');
        const { targets } = implementation._currentDesignSystemSnapshot();
        const facts = implementation._targetFacts();
        // Indexes address the unfiltered revision table: several emitted forms
        // can share one public feature key.
        const rows = (facts?.features ?? [])
          .map((entry, index) => ({ entry, index }))
          .filter(
            ({ entry }) => feature === undefined || entry.feature === feature,
          );
        const page = rows.slice(offset, offset + limit);
        return {
          entries: page.map(({ entry: { enhancement, ...entry } }) => ({
            ...entry,
            // Policy kind is enforced data. The author's note is prose.
            enhancement:
              enhancement == null ? null : { kind: enhancement.kind },
          })),
          indexes: page.map(({ index }) => index),
          total: rows.length,
          evaluation:
            facts == null
              ? 'not-evaluated'
              : feature !== undefined && rows.length === 0
                ? 'not-observed'
                : 'evaluated',
          limitations: ['definition-origin-not-reported'],
          factsDigest: facts?.digest ?? null,
          resolutionDigest: targets.digest,
          enforcement: enforcementOf(targets),
          compatDataVersion: targets.data.compatData.bcd.version,
        };
      }),
    impact: (expected, { selector, scope, offset, limit }, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'impact');
        requireCurrentDesignSystem('impact');
        const snapshot = implementation._currentDesignSystemSnapshot();
        const selection = selectEntity(snapshot, selector);
        if (selection.rejected != null) return selection;
        const { index } = selection;
        const records = entityRecordsOf(snapshot);
        const record = records[index];
        const unitOf = ({ entity }) => {
          const kind = kindOfAddress(entity);
          return ['token', 'recipe', 'theme', 'pattern'].includes(kind)
            ? `${kind}:${entity[kind]}`
            : null;
        };
        const publicEntities =
          scope === 'shared-definition'
            ? new Map(
                records.map((entry, entityIndex) => [
                  unitOf(entry),
                  { entityIndex, entityDigest: entry.digest },
                ]),
              )
            : null;
        return {
          ...implementation._semanticUsagePage(
            unitOf(record),
            new Set(records.map(unitOf)),
            { offset, limit, publicEntities },
          ),
          entityIndex: index,
          entityDigest: record.digest,
          origin: record.origin.entity,
        };
      }),
    discoverySnapshot: (
      expected,
      operation,
      beforeStart,
      {
        withFiles = false,
        observeUsage = false,
        observeImports = false,
        withCompilation = false,
        withDiagnostics = false,
        observeDiagnostics = false,
      } = {},
    ) =>
      agentStep(beforeStart, () => {
        requireRevision(expected, operation);
        const { registryDigest } = requireCurrentDesignSystem(operation);
        if (withFiles || observeUsage || observeImports || observeDiagnostics)
          requireValidated(expected, operation);
        const projection = discoveryInputOf(
          implementation._currentDesignSystemSnapshot(),
          (discoveryScope ??= {}),
        );
        const pageFiles = withFiles ? implementation._contextPageFiles() : [];
        if (withFiles) projection.files = pageFiles.map(portableFile).sort();
        // Reads evidence the revision already has, and never validates.
        if (withDiagnostics || observeDiagnostics)
          projection.violations =
            validated != null &&
            sameRevisionIdentity(validated.revision, revision())
              ? violationStubs(
                  currentDocument(0).diagnostics,
                  implementation._contextPageFiles().map(portableFile),
                )
              : null;
        if (observeUsage)
          projection.usageFiles =
            implementation._usageFacts()?.map(({ file, units }) => ({
              file: portableFile(file),
              units,
            })) ?? null;
        // Agent identities mask the registry digest. Private retention reads it
        // here, in the step that checks the revision.
        if (withCompilation) {
          projection.registryDigest = registryDigest;
          projection.compilationFingerprint =
            implementation._currentCompilationFingerprint();
        }
        if (observeImports) {
          const facts = implementation._contextImportFacts(pageFiles);
          projection.imports =
            facts === null
              ? null
              : new Map(
                  facts.map(({ file, module, ...fact }) => [
                    portableFile(file),
                    { ...fact, module: portableFile(module) },
                  ]),
                );
        }
        return projection;
      }),
    affected: (expected, { offset, limit }, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'diagnostics.affected');
        return affectedPage(offset, limit);
      }),
    candidates: (expected, options, beforeStart) =>
      agentStep(beforeStart, () => {
        requireRevision(expected, 'diagnostics.candidates');
        requireCurrentDesignSystem('diagnostics.candidates');
        const selected = candidateCategory(
          options.selector,
          options.candidateLimit,
        );
        if (selected.rejected != null) return selected;
        const categories = implementation._candidateCategories();
        if (selected.entries != null) {
          return {
            categoriesTotal: categories.length,
            categoryIndex: null,
            total: selected.entries.length,
            entries: selected.entries.slice(
              options.offset,
              options.offset + options.limit,
            ),
          };
        }
        // Membership is checked against the enumeration, never by property
        // lookup, so a category such as `constructor` is simply empty.
        const { tokens, total } = categories.includes(selected.category)
          ? implementation.candidateTokens({
              category: selected.category,
              offset: options.offset,
              limit: options.limit,
              allowPrivate: false,
            })
          : { tokens: [], total: 0 };
        const categoryIndex = categories.indexOf(selected.category);
        return {
          categoriesTotal: categories.length,
          categoryIndex: categoryIndex < 0 ? null : categoryIndex,
          total,
          entries: implementation
            ._candidateTokenEntries(tokens)
            .map(({ tokenId, category }) => ({ tokenId, category })),
        };
      }),
    // AG-01.2 §3.6. Read and compute assign nothing and never validate: an
    // unvalidated revision is refused, so its validation state is preserved.
    auditCompute: (expected, options, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'audit.compute');
        return implementation._auditCoverage({
          offset: options.offset,
          limit: options.limit,
          summary: options.summary === true,
          canonical: options.summary === true,
        });
      }),
    auditReadEvidence: (expected, operation, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, operation);
        return implementation._auditReadEvidence();
      }),
    // One queued step: the revision, validity and generation checks and the
    // write see the same state. It never stages and never revokes a ticket.
    auditMaterialize: (expected, expectedGenerationId, beforeStart) =>
      agentStep(beforeStart, () => {
        requireValidated(expected, 'audit.materialize', true);
        if (implementation._auditGenerationId() !== expectedGenerationId) {
          throw lifecycleError(
            Codes.STALE_REVISION,
            'audit.materialize expected another generation.',
            { reason: 'generation-changed' },
          );
        }
        return implementation._materializeAudit();
      }),
    // The one-shot build of a project, as one queued step: validation, the
    // coverage document of the generation, publication. Every refusal comes
    // before the write, and only an error of the write is a `failure`.
    // A revision that this session published already keeps its generation, and
    // nothing is written while that generation is whole on the disk.
    publish: (expected, beforeStart) =>
      agentStep(beforeStart, async () => {
        requireRevision(expected, 'publish');
        if (
          validated == null ||
          !sameRevisionIdentity(validated.revision, revision())
        ) {
          await validate(revision());
        }
        requireValidated(expected, 'publish', true);
        if (implementation._publicationCandidateDigest() == null) {
          throw lifecycleError(
            Codes.INVALID_REVISION,
            'The validated revision has no publishable artifact candidate.',
            { reason: 'no-publishable-candidate' },
          );
        }
        if (
          sameRevisionIdentity(association?.associationRevision, revision())
        ) {
          try {
            readPublishedGenerationMembers(normalized.outDir, association);
            return { receipt: association };
          } catch {
            // Publish again what somebody removed or changed. The coverage
            // document is still requested.
          }
        } else {
          await requestFullAudit(expected);
        }
        try {
          return { receipt: await compile(expected) };
        } catch (failure) {
          return { failure };
        }
      }),
  });

  return Object.freeze({
    // An agent is sent to the owner of an output, which this session is not.
    ...(publishes ? { [AGENT_SESSION_HOOKS]: agentHooks } : {}),
    projectId: project.projectId,
    sessionId: session.sessionId,
    initialize: () => enqueue(initialize),
    applyChanges: (transaction) => {
      const snapshot = snapshotMutation(transaction);
      return enqueue(() => applyChanges(snapshot));
    },
    validate: (expectedRevision) => {
      const snapshot = snapshotRevision(expectedRevision);
      return enqueue(() => validate(snapshot));
    },
    compile: (expectedRevision) => {
      const snapshot = snapshotRevision(expectedRevision);
      return enqueue(() => compile(snapshot));
    },
    current: () => enqueue(current),
    agentResult: (expectedRevision, options = {}) => {
      const revisionSnapshot = snapshotRevision(expectedRevision);
      const optionsSnapshot = snapshotInput(options);
      return enqueue(() => agentResult(revisionSnapshot, optionsSnapshot));
    },
    candidateTokens: (query = {}) => {
      const querySnapshot = {
        ...query,
        revision: snapshotRevision(query?.revision),
      };
      return enqueue(() => candidateTokens(querySnapshot));
    },
    requestFullAudit: (expectedRevision) => {
      const snapshot = snapshotRevision(expectedRevision);
      return enqueue(() => requestFullAudit(snapshot));
    },
    auditMutationSet: (expectedRevision) => {
      const snapshot = snapshotRevision(expectedRevision);
      return enqueue(() => auditMutationSet(snapshot));
    },
    watch: (options = {}) => {
      const snapshot = snapshotInput(options);
      return enqueue(() => watch(snapshot));
    },
    readArtifact: (expectedRevision, moduleId) => {
      const snapshot = snapshotRevision(expectedRevision);
      return enqueue(() => readArtifact(snapshot, moduleId));
    },
    readGeneratedArtifacts: (expectedRevision) => {
      const snapshot = snapshotRevision(expectedRevision);
      return enqueue(() => readGeneratedArtifacts(snapshot));
    },
    pinAcceptedSnapshot: (expectedRevision, options = {}) => {
      const snapshot = snapshotRevision(expectedRevision);
      const optionsSnapshot = { owner: options?.owner };
      return enqueue(() => pinAcceptedSnapshot(snapshot, optionsSnapshot));
    },
    readAcceptedArtifact: (pin, moduleId, sourceDigest) => {
      const snapshot = snapshotPin(pin);
      return enqueue(() =>
        readAcceptedArtifact(snapshot, moduleId, sourceDigest),
      );
    },
    releaseAcceptedSnapshot: (pin) => {
      const snapshot = snapshotPin(pin);
      return enqueue(() => releaseAcceptedSnapshot(snapshot));
    },
    acceptedSnapshotRetentionStats: () =>
      enqueue(acceptedSnapshotRetentionStats),
    resourceFiles: () => enqueue(resourceFiles),
    preparePublication: (expectedRevision) => {
      const snapshot = snapshotRevision(expectedRevision);
      return enqueue(() => preparePublication(snapshot));
    },
    commitPrepared: (ticket) => {
      const snapshot = snapshotTicket(ticket);
      return enqueue(() => commitPrepared(snapshot));
    },
    abortPrepared: (ticket) => {
      const snapshot = snapshotTicket(ticket);
      return enqueue(() => abortPrepared(snapshot));
    },
    close: () => enqueue(close),
  });
}

function snapshotPin(pin) {
  return {
    pinId: pin?.pinId,
    projectId: pin?.projectId,
    sessionId: pin?.sessionId,
    snapshotId: pin?.snapshotId,
    owner: pin?.owner,
  };
}

function identitySystemId(result) {
  return result?.designSystem?.systemId ?? result?.manifest?.systemId ?? null;
}

export function projectServiceResourceStats() {
  return Object.freeze({ activePublisherLeases: activePublisherLeases.size });
}
