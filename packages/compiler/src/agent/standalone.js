/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { types } from 'node:util';
import { createProjectSession, refusedEngineOption } from '../api/project.js';
import { AgentCodes, AgentError } from '../protocol/envelope.js';
import { PmsError } from '../protocol/diagnostics.js';
import { createDefinitionLoader } from '../project/resources/definition.js';
import { createAgentBinding } from './binding.js';
import { canonicalPath, isInside } from './bridge/runtime-dir.js';
import { configFiles } from './handlers/discover.js';
import { DISCOVER_HOSTS } from './schemas.js';

/**
 * AG-02.1 standalone ownership (§3.10): the only module of the agent layer
 * that executes a project's configuration or creates a session. The workspace
 * binding loads it with a dynamic `import()` when `session.open` is
 * dispatched under a `load-config` capability, and never otherwise (I9).
 *
 * The output lease decides ownership: `initialize()` acquires it or fails
 * `output-owned`, and this module tries nothing else. The lease is held by
 * the operating system for the life of the session (`api/output-lease.js`),
 * so a standalone owner writes no descriptor, no lock file and renews
 * nothing; a process that dies releases it.
 */

const STANDARD_ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'EvalError',
  'URIError',
  'AggregateError',
]);

/** The parts of a standalone configuration, named in a failure's context. */
export const CONFIG_PARTS = Object.freeze(['config', 'definition', 'host']);

/** The refusal of a `PmsError`: ids, and the field in the form it reports. */
function causeOf({ diagnostics: [{ code, rule, context }] }) {
  return {
    code,
    rule,
    reason: context.reason ?? null,
    field: context.field ?? null,
  };
}

/**
 * A configuration failure (§3.7 of AG-01.1: `stage: bootstrap`). Only closed
 * ids reach the envelope: the part that failed and, for a thrown value, its
 * standard error class, with the refused engine option when it is a name that
 * the compiler knows. The thrown message is project text and is not echoed.
 */
function configError(outcome, reason, part, thrown) {
  const option = refusedEngineOption(thrown);
  return new AgentError({
    outcome,
    code:
      outcome === 'invalid-input'
        ? AgentCodes.INVALID_REQUEST
        : AgentCodes.CONFIG_LOAD,
    reason,
    stage: 'bootstrap',
    context: {
      part,
      ...(option == null ? {} : { option }),
      ...(thrown === undefined
        ? {}
        : {
            errorClass: STANDARD_ERROR_NAMES.has(thrown?.name)
              ? thrown.name
              : 'Error',
            // The session's own refusal. What the config throws stays unread.
            ...(reason === 'config-invalid' && thrown instanceof PmsError
              ? { cause: causeOf(thrown) }
              : {}),
          }),
    },
  });
}

/** A regular file whose real path lies inside `boundary`, or `null`. */
function regularFileInside(file, boundary) {
  try {
    const real = fs.realpathSync.native(file);
    if (boundary != null && !isInside(boundary, real)) return null;
    return fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

let opens = 0;

/**
 * One `import()` of a file; returns the module namespace. Each explicit open
 * sees the file as it is now: the query gives an ES module a new instance, and
 * a CommonJS file, which Node caches by file name whatever the query (observed
 * on Node 22.22.0), leaves its own cache record first. Modules that the file
 * imports are not reloaded.
 */
async function importModule(file) {
  opens += 1;
  delete createRequire(file).cache[file];
  const url = pathToFileURL(file);
  url.searchParams.set('pms-open', `${process.pid}-${opens}`);
  return import(url.href);
}

/** The default export is the configuration when the module has one. */
const hasDefault = (namespace) => Object.hasOwn(namespace, 'default');

/**
 * What a config module exports, in the accepted forms:
 *
 * - a default export (`export default`, or a CommonJS `module.exports`): that
 *   value, which is a plain object or a function that returns one;
 * - named exports only: those exports, as the fields of a plain object. The
 *   module namespace is an exotic object and is never the configuration.
 */
const exportedConfig = (namespace) =>
  hasDefault(namespace) ? namespace.default : { ...namespace };

/**
 * A plain object (§3.10 step 2): its prototype is `Object.prototype` or
 * `null`, and it is neither an array nor a module namespace. A class
 * instance, a built-in such as a `Map` or a `Date`, and a function are not.
 * An array is an array whatever its prototype is, or says it is.
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  if (types.isModuleNamespaceObject(value)) return false;
  try {
    if (Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    // A proxy that is revoked, or whose trap throws.
    return false;
  }
}

/**
 * Step 2 of §3.10: loads the config file and its definition, and returns the
 * session configuration. Throws `invalid-input: config-not-found` or
 * `constraint-violation: config-threw | config-not-object | config-invalid`.
 */
export async function loadStandaloneConfig({ projectDir, config }) {
  const project = canonicalPath(projectDir);
  const configPath = regularFileInside(path.resolve(project, config), project);
  if (configPath == null)
    throw configError('invalid-input', 'config-not-found', 'config');
  let loaded;
  try {
    loaded = exportedConfig(await importModule(configPath));
    if (typeof loaded === 'function') loaded = await loaded();
  } catch (error) {
    throw configError('constraint-violation', 'config-threw', 'config', error);
  }
  if (!isPlainObject(loaded))
    throw configError('constraint-violation', 'config-not-object', 'config');

  return sessionConfigOf(loaded, path.dirname(configPath));
}

/** The session configuration of `loaded`, whose paths start at `rootDir`. */
async function sessionConfigOf(loaded, rootDir, { host = false } = {}) {
  try {
    let definition = loaded.definitionObject;
    let definitionPath = null;
    // No session has these fields, and every definition has the first one.
    if (
      definition == null &&
      loaded.definition == null &&
      (Object.hasOwn(loaded, 'systemId') || Object.hasOwn(loaded, 'tokens'))
    )
      throw configError('invalid-input', 'config-is-definition', 'config');
    if (definition == null && loaded.definition != null) {
      // Resolved from the config's directory. The file the config names may lie outside the project (a shared design system).
      definitionPath = regularFileInside(
        path.resolve(rootDir, loaded.definition),
        null,
      );
      if (definitionPath == null)
        throw configError('invalid-input', 'config-not-found', 'definition');
      try {
        // The definition's shape is the compiler's to judge.
        const namespace = await importModule(definitionPath);
        definition = hasDefault(namespace) ? namespace.default : namespace;
        // The hosts accept a function here.
        if (host && typeof definition === 'function')
          definition = await definition();
        definition =
          await createDefinitionLoader(definitionPath).fresh(definition);
      } catch (error) {
        // A package that is no plain data is refused as by the session.
        if (error instanceof PmsError) throw error;
        throw configError(
          'constraint-violation',
          'config-threw',
          'definition',
          error,
        );
      }
    }
    return {
      ...loaded,
      projectId: loaded.projectId ?? rootDir,
      rootDir,
      definition,
      // The files that a resource names are relative to the definition.
      ...(definitionPath == null ? {} : { definitionFile: definitionPath }),
      roots: (loaded.roots ?? []).map((root) => path.resolve(rootDir, root)),
      // An absent `outDir` keeps the Project Service default, which is the
      // one `discover` observes (§3.11).
      ...(loaded.outDir == null
        ? {}
        : { outDir: path.resolve(rootDir, loaded.outDir) }),
    };
  } catch (error) {
    if (error instanceof AgentError) throw error;
    // A config object whose fields cannot be read as a session configuration.
    throw configError(
      'constraint-violation',
      'config-invalid',
      'config',
      error,
    );
  }
}

/**
 * Step 2 of §3.10 without a config file: the project that the host
 * configuration names (#444). Each host adapter that the project has installed
 * reads its own configuration with its host's loader (`<adapter>/project`), so
 * this module knows no host option and resolves no host path. A host without a
 * configuration file in the project directory is not loaded.
 */
export async function loadHostConfig({ projectDir }) {
  const project = canonicalPath(projectDir);
  const configured = new Set(configFiles(project).map(({ role }) => role));
  const { resolve } = createRequire(path.join(project, 'package.json'));
  const unusable = (thrown) =>
    configError('constraint-violation', 'host-config-unusable', 'host', thrown);
  const found = [];
  for (const [host, { adapter }] of Object.entries(DISCOVER_HOSTS)) {
    if (!configured.has(host)) continue;
    let reader;
    try {
      reader = resolve(`${adapter}/project`);
    } catch {
      continue; // The project has this host for something else.
    }
    try {
      const { readProjects } = await importModule(reader);
      found.push(...(await readProjects(project)));
    } catch (error) {
      throw unusable(error);
    }
  }
  if (found.length !== 1)
    throw configError(
      'invalid-input',
      found.length === 0 ? 'host-config-absent' : 'host-config-ambiguous',
      'host',
    );
  const [{ definition, ...options }] = found;
  const rootDir = canonicalPath(options.rootDir);
  // The hosts refuse the first two as well.
  if (
    definition == null ||
    !Array.isArray(options.roots) ||
    options.roots.length === 0 ||
    !isInside(project, rootDir)
  )
    throw unusable();
  return sessionConfigOf(
    typeof definition === 'string'
      ? { ...options, definition }
      : { ...options, definitionObject: definition },
    rootDir,
    { host: true },
  );
}

/**
 * Steps 3 and 4 of §3.10: creates the session, lets the output lease decide
 * and binds the session in process.
 *
 * Returns `{ binding, sessionId, close }`. A failed `initialize()` is the
 * binding's recorded bootstrap failure (AG-01.1 §3.7): the session is already
 * closed, nothing was written, and the binding returns the cause. The caller
 * closes an owner it does not keep.
 */
export async function openStandalone({ sessionConfig, registry }) {
  let session;
  try {
    session = createProjectSession(sessionConfig);
  } catch (error) {
    throw configError(
      'constraint-violation',
      'config-invalid',
      'config',
      error,
    );
  }
  let binding;
  try {
    binding = await createAgentBinding({
      session,
      initialize: true,
      registry,
      owner: { kind: 'standalone', host: null },
    });
  } catch (error) {
    // The binding refused the session's identities before `initialize()`:
    // no lease was requested.
    await session.close();
    throw configError(
      'constraint-violation',
      'config-invalid',
      'config',
      error,
    );
  }
  let closed = false;
  return {
    binding,
    sessionId: session.sessionId,
    /** Disposes the binding, closes the session and releases the lease. */
    async close() {
      if (closed) return;
      closed = true;
      await Promise.all([binding.dispose(), session.close()]);
    },
  };
}
