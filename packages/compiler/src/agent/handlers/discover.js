/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AgentCodes, AgentError } from '../../protocol/envelope.js';
import { canonicalPath } from '../bridge/runtime-dir.js';
import { stringBytes, validateSchema } from '../schema.js';
import {
  BOUNDS,
  DISCOVER_BOUNDS,
  DISCOVER_CONFIG_EXTENSIONS,
  DISCOVER_CONFIG_ROLES,
  DISCOVER_DEFAULT_OUT_DIR,
  DISCOVER_HOSTS,
  DISCOVER_PACKAGES,
  int,
  isAuditStep,
  obj,
  str,
} from '../schemas.js';

/**
 * `discover` (AG-02.1 §3.11): what can be observed without executing
 * anything. Every file is opened read-only and read as bytes or parsed as
 * JSON; no project module is imported, no session is created and no owner is
 * connected to (A9). Live facts come from session-bound operations. The
 * workspace binding lists the advertised owners: this module, which the
 * registry loads, imports no bridge client.
 *
 * Read policies, not message sizes: a file above its limit is reported
 * `unreadable` or `too-large`, never read in part.
 */
const MANIFEST_READ_LIMIT = 1048576;
const STATE_READ_LIMIT = 4194304;
const CONFIG_HASH_LIMIT = 1048576;

const C = fs.constants;

/**
 * The bytes of a regular file of at most `limit` bytes, read through an open
 * descriptor. `status` is `absent`, `not-regular`, `too-large`, `unreadable`
 * or `observed`. A FIFO or a device is never read (`O_NONBLOCK`, then `fstat`).
 */
export function readRegular(file, limit, { follow }) {
  let fd;
  try {
    fd = fs.openSync(
      file,
      C.O_RDONLY | C.O_NONBLOCK | (follow ? 0 : C.O_NOFOLLOW),
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR')
      return { status: 'absent' };
    // `O_NOFOLLOW` on a symbolic link.
    if (error?.code === 'ELOOP') return { status: 'not-regular' };
    return { status: 'unreadable' };
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return { status: 'not-regular' };
    if (stat.size > limit) return { status: 'too-large', bytes: stat.size };
    const buffer = Buffer.alloc(limit + 1);
    let read = 0;
    for (;;) {
      const count = fs.readSync(fd, buffer, read, limit + 1 - read, null);
      if (count === 0) break;
      read += count;
      if (read > limit) return { status: 'too-large', bytes: null };
    }
    return { status: 'observed', bytes: read, data: buffer.subarray(0, read) };
  } catch {
    return { status: 'unreadable' };
  } finally {
    fs.closeSync(fd);
  }
}

/** A JSON object read as data, or its file status. */
function readJsonObject(file, limit, options) {
  const read = readRegular(file, limit, options);
  if (read.status === 'absent') return { status: 'absent' };
  if (read.status !== 'observed') return { status: 'unreadable' };
  try {
    const value = JSON.parse(read.data.toString('utf8'));
    return value != null && typeof value === 'object' && !Array.isArray(value)
      ? { status: 'observed', value }
      : { status: 'unreadable' };
  } catch {
    return { status: 'unreadable' };
  }
}

function ancestorsOf(dir) {
  const out = [dir];
  for (let cursor = dir; path.dirname(cursor) !== cursor; ) {
    cursor = path.dirname(cursor);
    out.push(cursor);
  }
  return out;
}

/** The nearest installed manifest, shared by discovery and standalone open. */
export function observePackageVersion(dirs, name) {
  for (const [ancestor, dir] of dirs.entries()) {
    const manifest = readJsonObject(
      path.join(dir, 'node_modules', name, 'package.json'),
      MANIFEST_READ_LIMIT,
      { follow: true },
    );
    if (manifest.status === 'absent') continue;
    const version = manifest.value?.version;
    const observed =
      manifest.status === 'observed' &&
      manifest.value.name === name &&
      typeof version === 'string' &&
      version.length > 0 &&
      stringBytes(version) <= DISCOVER_BOUNDS.version;
    return {
      name,
      status: observed ? 'observed' : 'unreadable',
      version: observed ? version : null,
      ancestor,
    };
  }
  return { name, status: 'absent', version: null, ancestor: null };
}

export function discoverCompilerVersion(projectDir) {
  return observePackageVersion(
    ancestorsOf(canonicalPath(projectDir)),
    '@pandamstyle/compiler',
  );
}

function versionsFact(project) {
  const dirs = ancestorsOf(project);
  return {
    label: 'observed',
    packages: DISCOVER_PACKAGES.map((name) =>
      observePackageVersion(dirs, name),
    ),
  };
}

const configFileName = (role, extension) => `${role}.config.${extension}`;

/** Whether the names inside the project directory can be looked up. */
function isReadableProject(project) {
  try {
    fs.accessSync(project, C.X_OK);
    return fs.statSync(project).isDirectory();
  } catch {
    return false;
  }
}

/** The config files that exist, by their closed names. */
export function configFiles(project) {
  const files = [];
  for (const role of DISCOVER_CONFIG_ROLES) {
    for (const extension of DISCOVER_CONFIG_EXTENSIONS) {
      const name = configFileName(role, extension);
      const read = readRegular(path.join(project, name), CONFIG_HASH_LIMIT, {
        follow: false,
      });
      if (read.status === 'absent') continue;
      files.push({
        path: name,
        role,
        status: read.status,
        bytes: read.bytes ?? null,
        sha256:
          read.status === 'observed'
            ? crypto.createHash('sha256').update(read.data).digest('hex')
            : null,
      });
    }
  }
  return files;
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

function hostsFact(project, files) {
  const manifest = readJsonObject(
    path.join(project, 'package.json'),
    MANIFEST_READ_LIMIT,
    { follow: true },
  );
  const declared =
    manifest.status === 'observed'
      ? (name) =>
          DEPENDENCY_FIELDS.some((field) => {
            const table = manifest.value[field];
            return (
              table != null &&
              typeof table === 'object' &&
              Object.hasOwn(table, name)
            );
          })
      : () => null;
  return {
    label: 'observed',
    manifest: manifest.status,
    entries: Object.entries(DISCOVER_HOSTS).map(([host, names]) => ({
      host,
      dependency: declared(names.package),
      adapter: declared(names.adapter),
      configFiles: files.filter((file) => file.role === host).length,
    })),
  };
}

const PUBLISHED_BY = obj({
  projectId: str(BOUNDS.projectId),
  sessionId: str(BOUNDS.requestSessionId),
  revisionId: int(0),
});

function isDirectory(dir) {
  try {
    return fs.lstatSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The default `outDir` and its state file, as found on disk. Freshness is
 * never verified here: only an owner knows the current revision.
 */
function artifactsFact(project, subject) {
  const state = readJsonObject(
    path.join(project, `.${DISCOVER_DEFAULT_OUT_DIR}.pms-state.json`),
    STATE_READ_LIMIT,
    { follow: false },
  );
  const base = {
    outDir: DISCOVER_DEFAULT_OUT_DIR,
    directory: isDirectory(path.join(project, DISCOVER_DEFAULT_OUT_DIR)),
  };
  const unknown = (reason) => ({
    label: 'unknown',
    reason,
    ...base,
    generationId: null,
    publishedBy: null,
    freshness: null,
  });
  if (state.status === 'absent') return unknown('requires-config');
  const generationId = state.value?.generationId;
  const identity = state.value?.artifactRevisionIdentity ?? null;
  if (
    state.status !== 'observed' ||
    !(
      generationId == null ||
      (Number.isSafeInteger(generationId) && generationId >= 0)
    ) ||
    (identity !== null && validateSchema(PUBLISHED_BY, identity) != null)
  )
    return unknown('state-unreadable');
  const live = subject != null && !subject.closed;
  return {
    label: 'observed',
    reason: null,
    ...base,
    generationId: generationId ?? null,
    publishedBy: identity,
    freshness: {
      status: 'unverified',
      reason: live ? `owner-${subject.kind}` : 'owner-absent',
      ownerSessionId: live ? subject.sessionId : null,
    },
  };
}

/** Advertised descriptors, unverified: `discover` does not connect. */
function ownersFact(workspace) {
  const base = {
    label: 'advertised',
    verified: false,
    absenceProvesNoWriter: false,
  };
  const none = (runtimeDir) => ({
    ...base,
    runtimeDir,
    entries: [],
    total: 0,
    truncated: false,
    invalid: 0,
  });
  let listed;
  try {
    listed = workspace.advertisedOwners();
  } catch (error) {
    if (
      error instanceof AgentError &&
      error.code === AgentCodes.OPERATION_UNSUPPORTED
    )
      return none('unsupported');
    throw error;
  }
  if (listed.handle == null)
    return none(listed.unusable ? 'unusable' : 'absent');
  listed.handle.close();
  const entries = [];
  let invalid = listed.invalid;
  for (const { descriptor } of listed.valid) {
    const rootDepth = listed.roots.indexOf(descriptor.rootDir);
    // A name whose prefix matched an ancestor that its descriptor does not
    // name: not a descriptor of this project.
    if (rootDepth < 0) invalid += 1;
    else
      entries.push({
        rootDepth,
        outDir: descriptor.outDir,
        host: descriptor.owner.host,
        createdAt: descriptor.createdAt,
      });
  }
  return {
    ...base,
    runtimeDir: 'usable',
    entries: entries.slice(0, DISCOVER_BOUNDS.owners),
    total: entries.length,
    truncated: entries.length > DISCOVER_BOUNDS.owners,
    invalid,
  };
}

/**
 * `audit.plan` (AG-11.1): the static facts that precede an audit, and the
 * registry contract of each coverage audit operation. It dispatches none of
 * them. A config file under another name is not observed, so an empty list
 * proves no absence.
 */
export async function auditPlan(ctx) {
  ctx.beforeStart?.();
  const { workspace, registry, input } = ctx;
  const discovery = {
    'config-files': {
      ...configFilesFact(canonicalPath(workspace.projectDir)),
      absenceProvesNoConfig: false,
    },
    owners: ownersFact(workspace),
  };
  const selected = new Set(input.steps ?? ['audit.read', 'audit.compute']);
  const steps = [];
  for (const entry of Object.values(registry.byName).filter(isAuditStep)) {
    const { name: operation } = entry;
    steps.push({
      operation,
      selection: selected.delete(operation) ? 'selected' : 'unconfigured',
      grant: entry.requires.grant,
      effects: entry.effects,
      preconditions: entry.preconditions.map(({ id }) => id),
    });
  }
  return {
    identities: null,
    result: { discovery, steps, unsupportedSteps: [...selected] },
  };
}

// A directory that cannot be read has no list: an empty one would say that the
// files are not there, and one entry for each name that they are.
function configFilesFact(
  project,
  files = isReadableProject(project) ? configFiles(project) : null,
) {
  return files == null
    ? {
        label: 'unknown',
        reason: 'project-unreadable',
        interpreted: false,
        files: [],
      }
    : { label: 'observed', reason: null, interpreted: false, files };
}

/** Only a workspace binding serves it; a host binding already is the owner. */
export async function discover(ctx) {
  if (ctx.workspace == null)
    throw new AgentError({
      outcome: 'unsupported-capability',
      code: AgentCodes.OPERATION_UNSUPPORTED,
      reason: 'binding',
      stage: 'request',
      capability: 'binding:workspace',
    });
  ctx.beforeStart?.();
  const include = new Set(ctx.input.include);
  const project = canonicalPath(ctx.workspace.projectDir);
  const files = !isReadableProject(project)
    ? null
    : include.has('hosts') || include.has('config-files')
      ? configFiles(project)
      : [];
  const result = { kind: 'pandamstyle-agent-discovery', version: 1 };
  if (include.has('versions')) result.versions = versionsFact(project);
  if (include.has('hosts')) result.hosts = hostsFact(project, files ?? []);
  if (include.has('roots'))
    result.roots = { label: 'unknown', reason: 'requires-config' };
  if (include.has('config-files'))
    result['config-files'] = configFilesFact(project, files);
  if (include.has('artifacts'))
    result.artifacts = artifactsFact(project, ctx.workspace.subject());
  if (include.has('owners')) result.owners = ownersFact(ctx.workspace);
  return { identities: null, result };
}
