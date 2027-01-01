/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Codes, PmsError, createProjectSession } from '@pandamstyle/compiler';
import {
  createDefinitionLoader,
  createHostBridge,
  sourceFormatRefusal,
  watchPackages,
} from '@pandamstyle/compiler/host';
import { createDefinitionModules } from './definition-modules.js';

const SOURCE_EXTENSIONS = new Set([
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
]);
const CSS_ROUTE = '__pandamstyle.css';
const CSS_ASSET_FILE = 'pandamstyle/styles.css';
const CLIENT_ID = 'virtual:pandamstyle/client';
const RESOLVED_CLIENT_ID = '\0pandamstyle:client';
const RUNTIME = '@pandamstyle/core';
const RESOLVED_DESIGN_ID = '\0pandamstyle:generated-design-system';
// Shared with `./project.js`, which this module does not load.
const PROJECT = Symbol.for('pandamstyle.project');
let definitionLoadId = 0;
// The environments of one `vite build --app` print together what they found,
// although each can have its own plugin instance and session.
const appFindings = new WeakMap();
const noFindings = () => ({ environments: new Set(), lines: new Set() });

const BUILD_GRANTS = ['consult', 'materialize-audit'];
const DEV_GRANTS = [
  ...BUILD_GRANTS,
  'simulate',
  'mutate-sources',
  'extend-design-system',
  'run-checks',
];
const AGENT_OPTIONS = ['grants', 'checks', 'onCheckEvidence'];
// Open events that name no source file: a save of the definition or of a file
// that it names, and whatever the watcher lost with an error of its own.
const DEFINITION_EVENT = Symbol('definition');
const WATCHER_EVENTS = Symbol('watcher');
const RESOURCE_EVENT = Symbol('resource');
// Directories that the compiler does not walk or that Vite does not watch.
const UNSCANNED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  'test-results',
]);
// A declared check reads the accepted publication of the current revision only.
const CHECK_SNAPSHOTS = { maxSnapshots: 2, maxPins: 1 };

// How long a difference on the disk can wait for its event. The watcher holds an
// `unlink` back for 100 ms by itself.
const EVENT_GRACE_MS = 1000;

function agentGrants(option) {
  if (option === undefined) return ['consult'];
  if (option === false) return null;
  if (
    option == null ||
    typeof option !== 'object' ||
    Reflect.ownKeys(option).some((key) => !AGENT_OPTIONS.includes(key)) ||
    !Object.hasOwn(option, 'grants') ||
    !Array.isArray(option.grants) ||
    !option.grants.includes('consult') ||
    [...option.grants].some((grant) => !DEV_GRANTS.includes(grant)) ||
    (option.grants.includes('mutate-sources') &&
      !option.grants.includes('simulate')) ||
    (option.grants.includes('extend-design-system') &&
      !option.grants.includes('mutate-sources')) ||
    !['undefined', 'function'].includes(typeof option.onCheckEvidence)
  ) {
    throw unsupportedConfig(
      'agent must be false or contain grants with consult and optionally materialize-audit, simulate, mutate-sources with simulate, extend-design-system with both, or run-checks, and optionally checks and an onCheckEvidence function.',
      { option: 'agent' },
    );
  }
  return [...option.grants];
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function sameRevision(left, right) {
  return (
    left != null &&
    right != null &&
    left.projectId === right.projectId &&
    left.sessionId === right.sessionId &&
    left.revisionId === right.revisionId
  );
}

function within(parent, target) {
  const relative = path.relative(parent, target);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

function cleanId(value) {
  if (typeof value !== 'string' || value === '' || value.includes('\0')) {
    return null;
  }
  let clean = value.split('?')[0].split('#')[0];
  if (clean.startsWith('/@fs/')) clean = clean.slice('/@fs'.length);
  if (clean.startsWith('file://')) {
    try {
      clean = fileURLToPath(clean);
    } catch {
      return null;
    }
  }
  return clean;
}

function canonicalFile(value) {
  const absolute = path.resolve(value);
  try {
    return fs.realpathSync.native(absolute);
  } catch {
    return absolute;
  }
}

// Changes with every write, rename or replacement of a file. No byte is read.
function fileStamp(file) {
  const stat = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  return stat?.isFile()
    ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
    : null;
}

// A program that saves a file empties it first, and the watcher drops the event
// of a write that follows at once. So a read after an event waits for the text,
// as long as Vite waits for the one of a page.
async function written(file) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (fs.statSync(file, { throwIfNoEntry: false })?.size !== 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// Saves that follow each other at once end with one event, not one for each.
async function quiet(file) {
  for (let attempt = 0, last; attempt < 10; attempt += 1) {
    const stamp = fileStamp(file);
    if (stamp === last) return;
    last = stamp;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function firstDiagnosticCode(error) {
  return Array.isArray(error?.diagnostics)
    ? error.diagnostics.find((item) => typeof item?.code === 'string')?.code
    : error?.code;
}

/** The code of an expected failure, or `null` for a fault. */
const publicCode = (error) => {
  const code = firstDiagnosticCode(error);
  return typeof code === 'string' && code.startsWith('PMS_') ? code : null;
};

function adapterError(code, message, rule, context = {}, source = null) {
  const diagnostic = {
    code,
    severity: 'error',
    phase: 'vite',
    rule,
    message,
    source,
    location: null,
    context,
    autofix: null,
  };
  const error = new PmsError([diagnostic]);
  error.code = code;
  error.context = context;
  return error;
}

function diagnosticsError(result) {
  return new PmsError([...result.diagnostics]);
}

function unsupportedConfig(message, context = {}) {
  return adapterError(
    Codes.UNSUPPORTED_FEATURE,
    message,
    'vite.configuration',
    context,
  );
}

function isSourceId(file) {
  return SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase());
}

function isNodeModules(file) {
  return file.split(path.sep).includes('node_modules');
}

function asBaseUrl(base, file) {
  const normalized = typeof base === 'string' && base !== '' ? base : '/';
  return `${normalized.endsWith('/') ? normalized : `${normalized}/`}${file}`;
}

function findGeneratedFile(set, kind) {
  return set?.files?.find((entry) => entry.kind === kind) ?? null;
}

// An earlier server can have died while it replaced this file for extend.apply.
// Without `paths` nothing is put back: the owner can be at work on it now, and
// its replacement takes less time than the wait.
async function readDefinition(file, paths) {
  try {
    return await fsp.readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (paths == null) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return fsp.readFile(file);
    }
    const { restoreInterruptedSource } = await import(
      '@pandamstyle/compiler/agent'
    );
    await restoreInterruptedSource(paths);
    return fsp.readFile(file);
  }
}

/** Whether Vite builds a library: a package that other projects load. */
const isLibrary = (config) =>
  [config, ...Object.values(config?.environments ?? {})].some(
    (place) => place?.build?.lib,
  );

/**
 * #580: a page holds the stylesheet of a library beside the one of the project.
 * Two systems give one class name to one declaration, each with the weight that it
 * has in its own stylesheet, and the order of the rules is then lost in both. So the
 * class names of a library start with a prefix of its own, unless the project names one.
 */
function engineOptionsFor(engineOptions, definition, library) {
  if (
    !library ||
    typeof definition?.systemId !== 'string' ||
    (engineOptions != null && typeof engineOptions !== 'object') ||
    engineOptions?.classNamePrefix !== undefined
  )
    return engineOptions;
  return {
    ...engineOptions,
    classNamePrefix: `k${sha256(definition.systemId).slice(0, 6)}`,
  };
}

// When Node loaded each definition first in this process.
const nodeLoads = new Map();

async function importDefinition(option, root) {
  if (option != null && typeof option === 'object') return option;
  if (typeof option !== 'string' || option === '') {
    throw unsupportedConfig(
      'pandamstyle requires a design-system definition object or module path.',
      { option: 'definition' },
    );
  }
  const file = canonicalFile(path.resolve(root, option));
  const url = pathToFileURL(file);
  url.searchParams.set('pandamstyle-reload', String(++definitionLoadId));
  return exportedDefinition(await import(url.href), file);
}

async function exportedDefinition(loaded, file) {
  let definition = loaded?.default ?? loaded;
  if (typeof definition === 'function') definition = await definition();
  if (definition == null || typeof definition !== 'object') {
    throw unsupportedConfig(
      'The configured design-system module must export a definition object.',
      { file },
    );
  }
  return definition;
}

async function freshDefinition(definition, loader, server = null) {
  if (loader == null) return definition;
  try {
    return await loader.fresh(definition);
  } catch (error) {
    // Vite's own loader can read a definition that Node alone cannot.
    if (error instanceof PmsError || server == null) throw error;
    return definition;
  }
}

/** The one of `files` that `text` names first, with its line and column. */
function nearest(text, files) {
  const [first] = files
    .map((file) => ({ file, at: text.indexOf(file) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => a.at - b.at || b.file.length - a.file.length);
  if (first == null) return null;
  const { file, at } = first;
  const [, line, column] =
    /^:(\d+):(\d+)/.exec(text.slice(at + file.length)) ?? [];
  return line == null
    ? { file }
    : { file, line: Number(line), column: Number(column) };
}

function clientModuleSource(cssUrl) {
  return `
const cssUrl = ${JSON.stringify(cssUrl)};
function applyCss(revision) {
  const link = document.querySelector('link[data-pandamstyle]');
  if (!link || revision == null) return;
  const version = encodeURIComponent(revision.sessionId + '-' + revision.revisionId);
  link.href = cssUrl + (cssUrl.includes('?') ? '&' : '?') + 'pms=' + version;
}
if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.on('pandamstyle:css-update', (event) => applyCss(event?.revision));
}
`;
}

/** Create a Vite plugin backed only by the public compiler Project Service. */
export function pandamstyle(options = {}) {
  if (options.publicationMode === 'semantic-dev') {
    throw adapterError(
      Codes.UNSUPPORTED_FEATURE,
      'semantic-dev is available only for qualified Next Turbopack development.',
      'vite.host-contract',
    );
  }
  if (options.acceptedSnapshotRetention != null) {
    throw adapterError(
      Codes.UNSUPPORTED_FEATURE,
      'Vite uses current revision reads and does not enable accepted snapshot retention.',
      'vite.host-contract',
    );
  }
  const userOptions = { ...options };
  const grants = agentGrants(userOptions.agent);
  let declaredChecks = null;
  let config = null;
  let root = process.cwd();
  let compilerOutDir = null;
  const compilerScratchPaths = () =>
    compilerOutDir == null
      ? []
      : [
          'pms-staging',
          'pms-backup',
          'pms-state.json',
          'pms-state.pending.json',
          'pms-audit',
          'pms-source',
        ].map((suffix) =>
          path.join(
            path.dirname(compilerOutDir),
            `.${path.basename(compilerOutDir)}.${suffix}`,
          ),
        );
  const isCompilerOutput = (file) =>
    within(compilerOutDir, file) ||
    compilerScratchPaths().some((directory) => within(directory, file));
  let viteOutDir = null;
  let designModulePath = null;
  let definitionPath = null;
  let rootPaths = [];
  let cssUrl = `/${CSS_ROUTE}`;
  let cssRoutePath = `/${CSS_ROUTE}`;
  let owner = null;
  // Why the session of this server never opened, for each later request too.
  let startFailure = null;
  let revision = null;
  let server = null;
  let pendingTimer = null;
  let pendingFilesystemOperation = Promise.resolve();
  let pendingAdded = new Set();
  let pendingRemoved = new Set();
  let preparedTicket = null;
  let sharedBuildEnvironmentNames = [];
  const closedSharedBuildEnvironments = new Set();
  let sharedPluginBuild = false;
  let generatedArtifacts = null;
  let cssArtifact = null;
  // The last revision that the page was told of.
  let toldRevision = null;
  // The generated module that the last accepted revision has.
  let designContent = null;
  const cssArtifactCache = new Map();
  const cssRevisionIndex = new Map();
  let operationTail = Promise.resolve();
  let followedSaves = Promise.resolve();
  let buildError = null;
  const transformedArtifacts = new Map();
  // The files of the updates that an open page asked for while a source was
  // refused (#597). It had no answer, and does not ask again by itself.
  const missedFiles = new Set();
  // The files that repair.apply wrote, each with the owner's comparison.
  // So are the files that a full discovery took while the watcher still scanned.
  const appliedSources = new Map();
  // The definition as Vite loads it, in a server that has a file for it.
  let definitionModules = null;
  // The files that a page or a test asked for and that depend on it.
  const askedFiles = new Set();
  // The diagnostics of a definition that did not load, until one does.
  let definitionFault = null;
  // The bytes of the definition that extend.apply wrote.
  let appliedDefinition = null;
  // The stamp that a file had at its last event, or before it was read since.
  const savedStamps = new Map();
  // The fonts and images that the definition names, missing ones too.
  let resourceFiles = [];
  // CE-10.3: the packages of the definition, and the files that make them.
  let definitionLoader = null;
  let packageWatcher = null;
  // A file of a watch build, which changes when such a directory comes back.
  let directoryReturned = null;
  let packageFiles = [];

  function enqueue(operation) {
    const record = owner;
    const result = operationTail.then(() => {
      if (record !== owner || record?.state !== 'committed')
        throw sessionClosed();
      return operation();
    });
    operationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function emitCustom(event, data) {
    const clientHot = server?.environments?.client?.hot;
    if (clientHot == null) return;
    clientHot.send(event, data);
  }

  // A page keeps what it has until the definition loads, and loads again then.
  function emitReload() {
    const clientHot = server?.environments?.client?.hot;
    if (clientHot == null || definitionFault != null) return;
    clientHot.send({ type: 'full-reload' });
  }

  function revisionUrl(target, url = cssUrl) {
    if (target == null) return url;
    const query = encodeURIComponent(
      `${target.sessionId}-${target.revisionId}`,
    );
    return `${url}${url.includes('?') ? '&' : '?'}pms=${query}`;
  }

  function rememberCssArtifact(artifact) {
    const { revision: target } = artifact;
    const version = `${target.sessionId}-${target.revisionId}`;
    const identity = JSON.stringify([
      target.projectId,
      target.sessionId,
      target.revisionId,
      artifact.digest ?? sha256(artifact.content),
    ]);
    cssArtifactCache.set(identity, artifact);
    cssRevisionIndex.set(version, identity);
    while (cssRevisionIndex.size > 16) {
      const oldestVersion = cssRevisionIndex.keys().next().value;
      const oldestIdentity = cssRevisionIndex.get(oldestVersion);
      cssRevisionIndex.delete(oldestVersion);
      if (![...cssRevisionIndex.values()].includes(oldestIdentity)) {
        cssArtifactCache.delete(oldestIdentity);
      }
    }
  }

  // Each way to another revision comes here. With `server.hmr: false` nothing
  // tells a page of it, so what Vite holds of the one before goes.
  function revisionTaken(target) {
    revision = target;
    generatedArtifacts = null;
    if (followsSaves()) invalidateOutput();
  }

  async function currentState() {
    const value = await owner.session.current();
    if (value.revision == null) {
      throw adapterError(
        Codes.INVALID_REVISION,
        'The Project Service has no initialized revision.',
        'vite.project-initialization',
      );
    }
    return value;
  }

  // A test run holds no output, so it runs beside the server or the build that
  // owns it, and beside another one. Vitest gives each server that it starts an
  // environment of this name, before a plugin sees the configuration.
  const testsOnly = () => config.environments?.__vitest__ != null;

  const publish = (target) =>
    testsOnly() ? null : owner.session.compile(target);

  // A read of a refused revision fails, and that failure does not name the
  // cause. The session keeps its verdict, so the cause is the current one.
  async function readRevision(target, read) {
    try {
      return await read();
    } catch (error) {
      if (
        !error?.diagnostics?.some(
          (item) => item.context?.reason === 'revision-invalid',
        )
      )
        throw error;
      const result = await owner.session.validate(target);
      throw result.ok ? error : diagnosticsError(result);
    }
  }

  const readModule = (target, file) =>
    readRevision(target, () => owner.host.readArtifact(target, file));

  async function readGeneratedArtifacts(targetRevision) {
    if (sameRevision(generatedArtifacts?.revision, targetRevision)) {
      return generatedArtifacts;
    }
    const set = await readRevision(targetRevision, () =>
      owner.host.readGeneratedArtifacts(targetRevision),
    );
    if (!sameRevision(set.revision, targetRevision)) {
      throw adapterError(
        Codes.STALE_REVISION,
        'The canonical generated artifact set did not match the requested revision.',
        'vite.artifact-revision',
      );
    }
    generatedArtifacts = set;
    return set;
  }

  async function publishCssForRevision(targetRevision) {
    const artifacts = await readGeneratedArtifacts(targetRevision);
    const css = findGeneratedFile(artifacts, 'css');
    if (css == null) {
      throw adapterError(
        Codes.GENERATED_ARTIFACT_MISMATCH,
        'The compiler did not return the canonical styles.css member.',
        'vite.css-artifact',
      );
    }
    cssArtifact = Object.freeze({
      ...css,
      revision: artifacts.revision,
      assets: artifacts.assets ?? [],
    });
    rememberCssArtifact(cssArtifact);
    designContent = findGeneratedFile(artifacts, 'design-module')?.content;
    emitCustom('pandamstyle:css-update', {
      revision: artifacts.revision,
      href: revisionUrl(artifacts.revision),
    });
    toldRevision = artifacts.revision;
    return cssArtifact;
  }

  // A font or an image of a stylesheet that the page can still hold. Its URL is
  // relative to the stylesheet, and its name follows its bytes.
  function servedAsset(pathname) {
    const directory = cssRoutePath.slice(0, -CSS_ROUTE.length);
    if (!pathname.startsWith(directory)) return null;
    const file = pathname.slice(directory.length);
    for (const { assets } of cssArtifactCache.values())
      for (const asset of assets) if (asset.file === file) return asset;
    return null;
  }

  const followResourceFiles = async () =>
    followFiles(await owner.host.resourceFiles());

  function followFiles(watched) {
    const record = owner;
    resourceFiles = watched.files;
    if (resourceFiles.length > 0) server?.watcher.add([...resourceFiles]);
    packageFiles = watched.packageFiles;
    // Vite follows the directories of its root. Of a file outside, it does not
    // tell that its directory went away or came back.
    const followed = [
      ...packageFiles,
      ...resourceFiles.filter(
        (file) => isNodeModules(file) || !within(root, file),
      ),
    ];
    if (followed.length === 0 && packageWatcher == null) return;
    if (server != null) {
      packageWatcher ??= watchPackages(() => queuePackageEvent(record));
      packageWatcher.follow(followed);
      // An edit can come between the load and this watcher. A load that failed
      // changed no watcher, and has not looked at the packages.
      if (definitionFault == null && packagesMoved()) queuePackageEvent(record);
    }
  }

  // Vite sees no file of a directory that is missing, and no link that goes. A
  // watch of the directory above would see the output, and build for ever. So
  // this writes a file.
  function definitionWatchFiles() {
    const files = definitionLoader?.files() ?? [];
    const followed = [...files, ...packageFiles, ...resourceFiles];
    if (
      packageFiles.length > 0 ||
      files.some((file) => !fs.existsSync(path.dirname(file)))
    ) {
      if (directoryReturned == null) {
        const directory = fs.mkdtempSync(
          path.join(os.tmpdir(), 'pandamstyle-watch-'),
        );
        directoryReturned = path.join(directory, 'returned');
        fs.writeFileSync(directoryReturned, '');
      }
      const record = owner;
      packageWatcher ??= watchPackages(() => {
        const buildAgain = () => fs.appendFileSync(directoryReturned, '.');
        if (packagesMoved()) buildAgain();
        else
          void enqueue(async () => {
            if ((await record.host.resourceFiles()).changed) buildAgain();
          }).catch(() => {});
      });
    }
    packageWatcher?.follow(followed);
    return directoryReturned == null ? files : [...files, directoryReturned];
  }

  // A refused revision can have read less than the one before it. What it did not
  // reach can hold the correction, so it stays until a revision passes.
  async function validateAndFollow(target) {
    const before = packageFiles;
    const watched = await owner.host.resourceFiles();
    followFiles({
      files: watched.files,
      packageFiles: [...new Set([...before, ...watched.packageFiles])],
    });
    const result = await owner.session.validate(target);
    if (result.ok) followFiles(watched);
    return result;
  }

  const packagesMoved = () => definitionLoader?.moved(packageFiles) === true;

  // One build has the modules as they are. Node keeps them for the next ones.
  const isWatchBuild = () =>
    config.command === 'build' && config.build?.watch != null;

  // The loader of a server that closes gives no answer, and the close waits for
  // the queue.
  const importFromServer = (record) =>
    Promise.race([
      definitionModules
        .load()
        .then((loaded) => exportedDefinition(loaded, definitionPath)),
      record.closing.promise.then(() => {
        throw sessionClosed();
      }),
    ]);

  async function loadCurrentDefinition() {
    if (definitionModules == null)
      return freshDefinition(
        await importDefinition(userOptions.definition, root),
        definitionLoader,
      );
    const record = owner;
    try {
      const definition = await freshDefinition(
        await importFromServer(record),
        definitionLoader,
        server,
      );
      definitionFault = null;
      return definition;
    } catch (error) {
      if (record.closeRequested) throw error;
      throw definitionFails(error);
    } finally {
      followForTests();
    }
  }

  // The session keeps the last definition that it had. A page or a test that
  // went on with it would hide that the edit does not work, so each of them has
  // the cause until a definition loads.
  function definitionFails(error) {
    // Vitest takes the words of Vite for its own failure, and hides this one.
    const text = String(error?.message ?? error)
      .replaceAll(`${root}${path.sep}`, '')
      .replace(
        /^Failed to load url (.+?) \(resolved id: .*$/s,
        'the import of $1 finds no file.',
      );
    const files = [...definitionFiles()].filter((name) => fs.existsSync(name));
    const { line, column } = error?.loc ?? {};
    const place = [
      line == null ? error?.id : `${error.id}:${line}:${column}`,
      error?.stack,
    ]
      .filter((value) => typeof value === 'string')
      .map((value) => nearest(value, files))
      .find((found) => found != null) ?? { file: definitionPath };
    const source = sourceName(place.file);
    const location = { ...place, file: source };
    definitionFault = Array.isArray(error?.diagnostics)
      ? error.diagnostics.map((item) => ({
          ...item,
          source: item.source ?? source,
          location: item.location ?? location,
        }))
      : adapterError(
          Codes.INVALID_DEFINITION,
          `The design-system definition does not load: ${text}`,
          'vite.definition-load',
          { file: source },
          source,
        ).diagnostics.map((item) => ({ ...item, location }));
    invalidateOutput();
    const failure = new PmsError(definitionFault);
    server?.environments?.client?.hot?.send({
      type: 'error',
      err: { message: failure.message, stack: '', id: place.file },
    });
    return failure;
  }

  // What corrects a refusal can be what an earlier load had, such as a package
  // that comes back. So while one stands, no event is one of a known state.
  async function isRefused() {
    if (definitionFault != null) return true;
    const { revision: current } = await currentState();
    return !(await owner.session.validate(current)).ok;
  }

  function definitionLoads() {
    if (definitionFault != null) throw new PmsError([...definitionFault]);
  }

  // The definition, and what Vite loaded for it in this server.
  const definitionFiles = () =>
    definitionModules?.files() ??
    new Set(definitionPath == null ? [] : [definitionPath]);

  // The client of Vite asks for the module of an update with its time, once. Vite
  // knows a module by its address below the base, decoded and with its query
  // (#612). The graph takes the time of the update away.
  async function followUpdateRequest({ pathname, search }) {
    const { client } = server.environments;
    const url = path.posix.relative(
      decodeURI(config.base),
      decodeURI(pathname),
    );
    const module = await client.moduleGraph.getModuleByUrl(
      `/${url}${decodeURI(search)}`,
    );
    if (transformedArtifacts.has(module?.file)) missedFiles.add(module.file);
  }

  async function processMutation(transaction) {
    const { revision: beforeRevision } = await currentState();
    sourcesTaken([
      ...(transaction.changed ?? []),
      ...(transaction.added ?? []),
      ...(transaction.removed ?? []),
      ...(transaction.renamed ?? []).flatMap(({ from, to }) => [from, to]),
    ]);
    const accepted = await owner.session.applyChanges({
      baseRevision: beforeRevision,
      mode: 'watcher',
      changed: transaction.changed ?? [],
      added: transaction.added ?? [],
      removed: transaction.removed ?? [],
      renamed: transaction.renamed ?? [],
      ...(transaction.sourceOverlays == null
        ? {}
        : { sourceOverlays: transaction.sourceOverlays }),
      ...definitionChange(transaction.definition),
    });
    revisionTaken(accepted.revision);
    if (transaction.definition !== undefined)
      owner.definition = transaction.definition;
    eventsTaken([
      ...(transaction.changed ?? []),
      ...(transaction.added ?? []),
      ...(transaction.removed ?? []),
      ...(transaction.renamed ?? []).flatMap(({ from, to }) => [from, to]),
      ...(transaction.definition === undefined ? [] : [DEFINITION_EVENT]),
      RESOURCE_EVENT,
    ]);
    const result = await validateAndFollow(accepted.revision);
    if (!result.ok) {
      invalidateFiles([...transformedArtifacts.keys()]);
      refreshSucceeded();
      return { result, ok: false, revision: result.revision };
    }

    const receipt = await publish(result.revision);
    const previousDesign = designContent;
    const changedModules = [];
    for (const [file, previous] of transformedArtifacts) {
      try {
        const artifact = await owner.host.readArtifact(
          result.revision,
          path.relative(root, file).split(path.sep).join('/'),
        );
        if (
          artifact.javascript !== previous.javascript ||
          JSON.stringify(artifact.dependencies) !==
            JSON.stringify(previous.dependencies)
        )
          changedModules.push(file);
        transformedArtifacts.set(file, {
          javascript: artifact.javascript,
          dependencies: artifact.dependencies,
        });
      } catch (error) {
        if (
          error?.diagnostics?.some((item) => item.context?.covered === false)
        ) {
          transformedArtifacts.delete(file);
          changedModules.push(file);
        } else throw error;
      }
    }
    await publishCssForRevision(result.revision);
    // A change of the design system that was refused passes with a source too.
    const designMoved = designContent !== previousDesign;
    if (designMoved) invalidateGeneratedDesignSystem();
    // An edit made while a source was refused is in `changedModules` only now.
    const untold = [...changedModules, ...missedFiles];
    missedFiles.clear();
    refreshSucceeded();
    return {
      result,
      ok: true,
      revision: result.revision,
      receipt,
      changedModules,
      untold,
      designMoved,
    };
  }

  // The write of a repair reaches the watcher too. Its revision exists already,
  // unless the file changed again since.
  async function alreadyApplied(file) {
    const holds = appliedSources.get(file);
    if (holds == null) return false;
    if (await holds(file)) return true;
    appliedSources.delete(file);
    return false;
  }

  // The definition is loaded again, as after a save. The bytes are read before
  // the load: a save that comes in between keeps its watcher event.
  async function editedDefinition() {
    definitionTaken();
    appliedDefinition = await fsp.readFile(definitionPath);
    return loadCurrentDefinition();
  }

  async function definitionAlreadyApplied() {
    if (appliedDefinition == null) return false;
    const bytes = await fsp.readFile(definitionPath).catch(() => null);
    if (bytes?.equals(appliedDefinition)) return true;
    appliedDefinition = null;
    return false;
  }

  // The host step of repair.apply and extend.apply. The queue is held from the write to the
  // publication, so a watcher event of that write waits, then finds it done.
  async function applySources(write) {
    await settlePendingFilesystemChanges();
    return enqueue(async () => {
      const { files, holds } = await write();
      if (files.length === 0) return null;
      const isDefinition = (file) =>
        path.resolve(root, file) === definitionPath;
      const extended = files.some(isDefinition);
      let outcome;
      try {
        outcome = await processMutation({
          // The definition is a source too only when a source root holds it.
          changed: files.filter(
            (file) =>
              !isDefinition(file) ||
              rootPaths.some((entry) => within(entry, definitionPath)),
          ),
          added: [],
          removed: [],
          renamed: [],
          ...(extended ? { definition: await editedDefinition() } : {}),
        });
      } catch (error) {
        // A fault can quote a source, so the log names it and no more. The
        // watcher event of the write is not skipped: it takes the file again.
        repairNotice({ published: false, reason: 'host-fault' });
        throw error;
      }
      for (const file of files)
        if (!isDefinition(file)) appliedSources.set(file, holds);
      if (outcome.ok) {
        if (extended) invalidateGeneratedDesignSystem();
        invalidateFiles(outcome.changedModules);
        emitReload();
      }
      return {
        revision: outcome.revision,
        ok: outcome.ok,
        publication: outcome.ok ? 'published' : 'not-published',
        generationId: outcome.receipt?.generationId ?? null,
      };
    });
  }

  async function validateCurrent() {
    const current = await currentState();
    const result = await owner.session.validate(current.revision);
    revision = result.revision;
    if (!result.ok) {
      throw diagnosticsError(result);
    }
    return result;
  }

  // What a build that passes has to say, once for all its environments. An
  // environment that comes back builds again, in watch mode, and says it again.
  function reportFindings(environment, { diagnostics }) {
    const { environments, lines } =
      appFindings.get(environment) ?? owner.findings;
    if (environments.has(environment)) {
      environments.clear();
      lines.clear();
    }
    environments.add(environment);
    const isNew = (line) => !lines.has(line) && lines.add(line);
    for (const item of diagnostics) {
      if (item.severity !== 'warning') continue;
      const line = new PmsError([item]).message;
      if (isNew(line)) config.logger.warn(line);
    }
    const notes = diagnostics.filter(({ severity }) => severity === 'info');
    if (notes.length === 0) return;
    const line = `PandamStyle: ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}. Run \`pandamstyle-agent check --owner standalone\` to read ${notes.length === 1 ? 'it' : 'them'}.`;
    if (isNew(line)) config.logger.info(line);
  }

  // A watch build starts again: the session reads every source again, since the
  // stylesheet also holds sources that no module of the build imports. The
  // caller holds the queue.
  async function takeSavedChanges() {
    buildError = null;
    if (preparedTicket != null) {
      // The build before this one failed after it had prepared its files.
      const ticket = preparedTicket;
      preparedTicket = null;
      await owner.host.abortPrepared(ticket);
    }
    const { revision: current } = await currentState();
    const definition = await definitionLoader?.update(packageFiles);
    try {
      const accepted = await owner.session.applyChanges({
        baseRevision: current,
        mode: 'full-discovery',
        changed: [],
        added: [],
        removed: [],
        renamed: [],
        forceFullDiscovery: true,
        ...definitionChange(definition),
      });
      revisionTaken(accepted.revision);
    } catch (error) {
      if (definition !== undefined) definitionLoader.refused(error);
      throw error;
    }
  }

  async function sourceArtifact(code, file, fileRelative) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await currentState();
      let artifact;
      try {
        artifact = await readModule(current.revision, fileRelative);
      } catch (error) {
        if (
          attempt === 0 &&
          [Codes.STALE_REVISION, Codes.SUPERSEDED_REVISION].includes(
            firstDiagnosticCode(error),
          )
        ) {
          continue;
        }
        throw error;
      }
      const incomingDigest = sha256(code);
      if (artifact.sourceDigest === incomingDigest) {
        revision = artifact.revision;
        return artifact;
      }
      const stamp =
        owner.firstScan != null && isScanned(file) ? fileStamp(file) : null;
      if (config.command !== 'serve') {
        throw adapterError(
          Codes.COVERAGE_GAP,
          'Vite supplied source that differs from the compiler input during a production build. Put PandamStyle before source-transform plugins so every output module can share one exact service revision.',
          'vite.source-provenance',
          {
            file: fileRelative,
            filesystemSourceDigest: artifact.sourceDigest,
            viteSourceDigest: incomingDigest,
          },
          fileRelative,
        );
      }
      const mutation = await owner.session.applyChanges({
        baseRevision: current.revision,
        mode: 'watcher',
        changed: [fileRelative],
        added: [],
        removed: [],
        renamed: [],
        sourceOverlays: [{ file: fileRelative, source: code }],
      });
      revisionTaken(mutation.revision);
      if (
        stamp != null &&
        sha256(await fsp.readFile(file, 'utf8').catch(() => '')) ===
          incomingDigest
      ) {
        owner.firstScan?.files.set(file, stamp);
        recoveredSource(file, stamp);
      }
      const result = await owner.session.validate(mutation.revision);
      if (!result.ok) {
        throw diagnosticsError(result);
      }
      await publish(result.revision);
      await publishCssForRevision(result.revision);
      emitReload();
    }
    throw adapterError(
      Codes.STALE_REVISION,
      'The Vite module remained stale while its exact Project Service revision was being read.',
      'vite.source-revision',
      { file: fileRelative },
      fileRelative,
    );
  }

  async function applyPendingFilesystemChanges() {
    if (pendingTimer != null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (pendingAdded.size === 0 && pendingRemoved.size === 0) return null;
    const added = [...pendingAdded];
    const removed = [...pendingRemoved];
    pendingAdded = new Set();
    pendingRemoved = new Set();
    eventsReceived([...added, ...removed]);
    const outcome = await enqueue(async () => {
      for (const file of added) await written(path.resolve(root, file));
      // A recovery at the start puts a file back that the session then reads,
      // and its event comes later. An agent holds that revision by then.
      const { revision: held } = await currentState();
      for (const file of [...added]) {
        if (
          (await alreadyApplied(file)) ||
          (owner.hostFailure == null &&
            (await sessionHolds(held, path.resolve(root, file))))
        ) {
          added.splice(added.indexOf(file), 1);
          eventsTaken([file]);
        }
      }
      for (const file of [...removed]) {
        if (await alreadyApplied(file)) {
          removed.splice(removed.indexOf(file), 1);
          eventsTaken([file]);
        }
      }
      if (added.length === 0 && removed.length === 0) return null;
      const current = await currentState();
      const addedByDigest = new Map();
      const removedByDigest = new Map();
      for (const file of added) {
        const absolute = path.resolve(root, file);
        const source = await fsp.readFile(absolute, 'utf8').catch(() => null);
        if (source == null) continue;
        const digest = sha256(source);
        const matches = addedByDigest.get(digest) ?? [];
        matches.push(file);
        addedByDigest.set(digest, matches);
      }
      for (const file of removed) {
        try {
          const artifact = await owner.host.readArtifact(
            current.revision,
            file,
          );
          const matches = removedByDigest.get(artifact.sourceDigest) ?? [];
          matches.push(file);
          removedByDigest.set(artifact.sourceDigest, matches);
        } catch {
          // Unreadable or invalid old revisions stay explicit add/remove events.
        }
      }
      const renamed = [];
      const pairedAdded = new Set();
      const pairedRemoved = new Set();
      for (const [digest, oldFiles] of removedByDigest) {
        const newFiles = addedByDigest.get(digest) ?? [];
        if (oldFiles.length !== 1 || newFiles.length !== 1) continue;
        renamed.push({ from: oldFiles[0], to: newFiles[0] });
        pairedRemoved.add(oldFiles[0]);
        pairedAdded.add(newFiles[0]);
      }
      return processMutation({
        changed: [],
        added: added.filter((file) => !pairedAdded.has(file)),
        removed: removed.filter((file) => !pairedRemoved.has(file)),
        renamed,
      });
    });
    if (outcome?.ok) {
      invalidateFiles(outcome.changedModules);
      emitReload();
    }
    return outcome;
  }

  async function settlePendingFilesystemChanges() {
    const started = performance.now();
    let waitingForChanges =
      pendingTimer != null || pendingAdded.size > 0 || pendingRemoved.size > 0;
    while (waitingForChanges) {
      if (performance.now() - started > 5000) {
        throw adapterError(
          Codes.STALE_REVISION,
          'The Vite watcher journal did not settle before the dependent module update.',
          'vite.watcher-settle',
        );
      }
      if (pendingTimer != null) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      } else {
        await pendingFilesystemOperation;
      }
      waitingForChanges =
        pendingTimer != null ||
        pendingAdded.size > 0 ||
        pendingRemoved.size > 0;
    }
    await pendingFilesystemOperation;
  }

  function queueFilesystemEvent(kind, inputPath) {
    const record = owner;
    if (record?.state === 'committing') {
      void record.commit.then(
        () => {
          if (owner === record) queueFilesystemEvent(kind, inputPath);
        },
        () => {},
      );
      return;
    }
    if (record?.state !== 'committed') return;
    const file = canonicalFile(path.resolve(inputPath));
    if (
      !within(root, file) ||
      isCompilerOutput(file) ||
      within(viteOutDir, file) ||
      isNodeModules(file) ||
      !isSourceId(file) ||
      (definitionPath != null && file === definitionPath)
    ) {
      return;
    }
    if (followsSaves()) invalidateOutput();
    const relative = path.relative(root, file).split(path.sep).join('/');
    if (kind === 'add') {
      pendingRemoved.delete(relative);
      pendingAdded.add(relative);
    } else {
      pendingAdded.delete(relative);
      pendingRemoved.add(relative);
    }
    if (pendingTimer != null) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      pendingFilesystemOperation = applyPendingFilesystemChanges().catch(
        (error) => refreshFailed(record, 'refresh-failed', error),
      );
    }, 300);
  }

  // The stamps of the files ask for a load in doubt too: a package that was
  // written just before the server started. A page has nothing to load then.
  const sameDefinition = async (definition) =>
    isDeepStrictEqual(definition, owner.definition) &&
    (packageFiles.length === 0 || !(await owner.host.resourceFiles()).changed);

  async function applyDefinitionChange(load = loadCurrentDefinition) {
    definitionTaken();
    const refused = await isRefused();
    const definition = await load();
    if (!refused && (await sameDefinition(definition))) {
      eventsTaken([DEFINITION_EVENT]);
      refreshSucceeded();
    } else await applyDesignSystemChange({ definition });
  }

  // A save of the definition, or of a module that it imports. Such a module can
  // be a source too: one revision then takes both. Gives whether the definition
  // is what it was, so that only the module itself is left to follow.
  async function handleDefinitionUpdate(file) {
    const changed =
      file !== definitionPath && isProjectSource(file) && fs.existsSync(file)
        ? [sourceName(file)]
        : [];
    eventsReceived([DEFINITION_EVENT, ...changed]);
    await written(file);
    await settlePendingFilesystemChanges();
    return enqueue(async () => {
      if (file === definitionPath && (await definitionAlreadyApplied())) {
        eventsTaken([DEFINITION_EVENT]);
        return false;
      }
      definitionTaken();
      const failed = definitionFault != null;
      const refused = await isRefused();
      let definition;
      try {
        definition = await loadCurrentDefinition();
      } catch (error) {
        if (changed.length > 0) await applyDesignSystemChange({ changed });
        throw error;
      }
      if (!refused && (await sameDefinition(definition))) {
        eventsTaken([DEFINITION_EVENT]);
        refreshSucceeded();
        return true;
      }
      const { ok } = await applyDesignSystemChange({ definition, changed });
      // The page shows that the definition did not load, which is over.
      if (failed && !ok) emitReload();
      return false;
    });
  }

  // Vite tells its plugins of no file that comes or goes. Such a file changes
  // the definition when that one imports it, or when it could not load.
  function followDefinitionFile(record, inputPath) {
    const file = canonicalFile(path.resolve(inputPath));
    if (
      record !== owner ||
      isCompilerOutput(file) ||
      !(definitionFault != null || definitionFiles().has(file))
    )
      return;
    followUpdate(record, () => {
      // The first scan can tell a file that was always there as a new one.
      const isKnown =
        definitionFault == null &&
        record.firstScan != null &&
        record.firstScan.definition === definitionStamp();
      return isKnown ? undefined : handleDefinitionUpdate(file);
    });
  }

  async function applyDesignSystemChange(change) {
    const outcome = await processMutation({
      changed: [],
      added: [],
      removed: [],
      renamed: [],
      ...change,
    });
    if (outcome.ok) {
      // A design-system revision changes the compiler-owned runtime module and
      // possibly a small set of transformed sources. Invalidating the whole
      // Vite graph turns a semantic value edit back into project-wide work.
      invalidateGeneratedDesignSystem();
      invalidateFiles(outcome.changedModules);
      emitReload();
    }
    return outcome;
  }

  // The compiler reads a file again when its stamp differs. An event of a write
  // that a revision holds already changes nothing.
  function queueResourceEvent(record, inputPath) {
    const file = path.resolve(inputPath);
    if (
      !resourceFiles.includes(file) &&
      !resourceFiles.includes(canonicalFile(file))
    )
      return;
    followUpdate(record, async () => {
      eventsReceived([RESOURCE_EVENT]);
      await written(file);
      await enqueue(async () => {
        if ((await owner.host.resourceFiles()).changed)
          await applyDesignSystemChange({});
        else eventsTaken([RESOURCE_EVENT]);
      });
    });
  }

  function queuePackageEvent(record) {
    void afterCommit(record, () => {
      eventsReceived([DEFINITION_EVENT, RESOURCE_EVENT]);
      return enqueue(async () => {
        if (packagesMoved() || (await isRefused()))
          await applyDefinitionChange();
        else if ((await owner.host.resourceFiles()).changed)
          await applyDesignSystemChange({});
        eventsTaken([DEFINITION_EVENT, RESOURCE_EVENT]);
      });
    }).catch((error) => refreshFailed(record, 'refresh-failed', error));
  }

  // Every file is read again. The caller holds the queue.
  async function discoverSources(record) {
    const current = await currentState();
    const accepted = await record.session.applyChanges({
      baseRevision: current.revision,
      mode: 'full-discovery',
      changed: [],
      added: [],
      removed: [],
      renamed: [],
      forceFullDiscovery: true,
    });
    revisionTaken(accepted.revision);
    const result = await validateAndFollow(accepted.revision);
    // Every file was read again, whatever the verdict on them. Only a
    // save of the definition loads the definition.
    for (const event of record.openEvents)
      if (typeof event === 'string' || event === RESOURCE_EVENT)
        record.openEvents.delete(event);
    if (!result.ok) {
      eventsTaken([WATCHER_EVENTS]);
      refreshSucceeded();
      return false;
    }
    await publish(result.revision);
    await publishCssForRevision(result.revision);
    eventsTaken([WATCHER_EVENTS]);
    refreshSucceeded();
    invalidateGeneratedDesignSystem();
    invalidateFiles([...transformedArtifacts.keys()]);
    emitReload();
    return true;
  }

  // The watcher reads the project in silence when the server starts. A change
  // before it has reached a file or its directory gives no event, and `ready`
  // can come before that. Until every path is watched, `firstScan` holds what
  // the session has read, to compare with the disk.
  function sourcesOnDisk() {
    const files = new Map();
    const directories = new Set();
    const take = (file) => {
      if (!isSourceId(file) || file === definitionPath) return;
      const stamp = fileStamp(file);
      if (stamp != null) files.set(file, stamp);
    };
    const visit = (directory) => {
      if (isCompilerOutput(directory) || within(viteOutDir, directory)) return;
      let entries;
      try {
        entries = fs.readdirSync(directory, { withFileTypes: true });
      } catch {
        return;
      }
      directories.add(directory);
      for (const entry of entries) {
        const target = path.join(directory, entry.name);
        if (entry.isFile()) take(target);
        else if (entry.isDirectory() && !UNSCANNED_DIRECTORIES.has(entry.name))
          visit(target);
      }
    };
    for (const sourceRoot of rootPaths) {
      const stat = fs.statSync(sourceRoot, { throwIfNoEntry: false });
      if (stat?.isDirectory()) visit(sourceRoot);
      else if (stat != null) take(sourceRoot);
    }
    return {
      files,
      directories,
      definition: definitionStamp(),
    };
  }

  const isScanned = (file) =>
    file !== definitionPath &&
    !isCompilerOutput(file) &&
    !within(viteOutDir, file) &&
    rootPaths.some(
      (sourceRoot) =>
        within(sourceRoot, file) &&
        !path
          .relative(sourceRoot, file)
          .split(path.sep)
          .some((part) => UNSCANNED_DIRECTORIES.has(part)),
    );

  function sourcesTaken(files) {
    const known = owner.firstScan?.files;
    if (known == null) return;
    for (const relative of files) {
      const file = path.resolve(root, relative);
      if (!isScanned(file)) continue;
      const stamp = fileStamp(file);
      if (stamp == null) known.delete(file);
      else known.set(file, stamp);
    }
  }

  const definitionChangedSince = (time, except = null) =>
    [...definitionFiles()].some(
      (file) =>
        file !== except &&
        fs.statSync(file, { throwIfNoEntry: false })?.ctimeMs > time,
    );

  const definitionStamp = () =>
    [...definitionFiles()]
      .sort()
      .map((file) => `${file} ${fileStamp(file)}`)
      .join('\n');

  function definitionTaken() {
    if (owner.firstScan != null) owner.firstScan.definition = definitionStamp();
  }

  // A late event of a change that the session has already is then dropped.
  function recoveredSource(file, stamp) {
    appliedSources.set(
      path.relative(root, file).split(path.sep).join('/'),
      async () => fileStamp(file) === stamp,
    );
  }

  const sourceName = (file) =>
    path.relative(root, file).split(path.sep).join('/');

  // The other half of a move can still be on its way.
  const eventsPending = () => pendingAdded.size > 0 || pendingRemoved.size > 0;

  // An open event takes its own file.
  function changesWithoutEvent(record) {
    const known = record.firstScan;
    const present = sourcesOnDisk();
    const files = [
      ...[...present.files.keys()].filter(
        (file) => known.files.get(file) !== present.files.get(file),
      ),
      ...[...known.files.keys()].filter((file) => !present.files.has(file)),
    ].filter((file) => !record.openEvents.has(sourceName(file)));
    const definition =
      present.definition !== known.definition &&
      !record.openEvents.has(DEFINITION_EVENT);
    return { present, files, definition };
  }

  // The times of a file can change without its bytes, and the first validation
  // reads a file that came just before it.
  async function sessionHolds(current, file) {
    const bytes = await fsp.readFile(file, 'utf8').catch(() => null);
    try {
      const { sourceDigest } = await owner.host.readArtifact(
        current,
        sourceName(file),
      );
      return bytes != null && sha256(bytes) === sourceDigest;
    } catch (error) {
      return (
        bytes == null &&
        error?.diagnostics?.some((item) => item.context?.covered === false)
      );
    }
  }

  // The session can hold the bytes of a revision that the page was not told of.
  async function isPublished(file) {
    const { revision: current } = await currentState();
    return (
      sameRevision(toldRevision, current) && (await sessionHolds(current, file))
    );
  }

  // The caller holds the queue. Gives whether the session took anything.
  async function takeChangesWithoutEvent(record) {
    if (record.firstScan == null || eventsPending()) return false;
    const {
      present,
      files: different,
      definition,
    } = changesWithoutEvent(record);
    const { revision: current } = await currentState();
    const files = [];
    for (const file of different) {
      const stamp = present.files.get(file) ?? null;
      if (!(await sessionHolds(current, file))) files.push(file);
      recoveredSource(file, stamp);
      if (stamp == null) record.firstScan.files.delete(file);
      else record.firstScan.files.set(file, stamp);
    }
    if (files.length === 0 && !definition) return false;
    try {
      if (files.length > 0) {
        eventsReceived(files.map(sourceName));
        if (!(await discoverSources(record)))
          invalidateFiles([...transformedArtifacts.keys()]);
      }
      if (definition) {
        eventsReceived([DEFINITION_EVENT]);
        await applyDefinitionChange(editedDefinition);
      }
    } catch (error) {
      refreshFailed(record, 'refresh-failed', error);
      return false;
    }
    return true;
  }

  // A request looks at its own file only. The sources are compared when that
  // file differs, so once for a change and not once for a request.
  async function takeRequested(record, file) {
    const known = record.firstScan?.files;
    if (
      known == null ||
      !isScanned(file) ||
      record.openEvents.has(sourceName(file)) ||
      (known.get(file) ?? null) === fileStamp(file)
    )
      return false;
    return takeChangesWithoutEvent(record);
  }

  // The watcher names a path from the root as Vite spells it.
  const watcherPath = (file) =>
    file === definitionPath || !within(root, file)
      ? file
      : path.resolve(config.root, path.relative(root, file));

  const someParent = (file, holds) =>
    holds(file) ||
    (path.dirname(file) !== file && someParent(path.dirname(file), holds));

  // The closers of the watcher are its only record of what it watches:
  // `getWatched()` lists a directory before it is read. On macOS one watcher
  // holds a whole tree.
  function isWatched(source) {
    const { _closers: closers, options } = server.watcher;
    const file = watcherPath(source);
    return options.useFsEvents
      ? someParent(file, (parent) => closers.has(parent))
      : closers.has(file);
  }

  // A path that is gone, or that the project told Vite to ignore, never is.
  const awaitsWatcher = (source) =>
    !isWatched(source) &&
    fs.existsSync(source) &&
    !someParent(watcherPath(source), (file) => server.watcher._isIgnored(file));

  const scannedPaths = ({ files, directories }) => [
    ...directories,
    ...files.keys(),
    ...definitionFiles(),
  ];

  // Asks the watcher, not the disk, until its scan has ended. Then compares
  // the disk once, and again only while a difference or a new path is open.
  function followFirstScan(record, waiting) {
    let wait = 20;
    let seen = null;
    const next = (delay = wait) => {
      record.scanTimer = setTimeout(
        () => void step().catch(() => next()),
        delay,
      );
      record.scanTimer.unref();
      wait = Math.min(wait * 1.5, 100);
    };
    const step = async () => {
      if (record !== owner || record.closeRequested) return;
      while (waiting.length > 0) {
        if (awaitsWatcher(waiting.at(-1))) return next();
        waiting.pop();
      }
      const { present, files, definition } = changesWithoutEvent(record);
      if (files.length > 0 || definition) {
        // An event on its way keeps its own path, with the rename pairing: only
        // a difference that stays is taken.
        const difference = JSON.stringify([
          files.map((file) => [file, present.files.get(file)]),
          present.definition,
        ]);
        if (seen !== difference || eventsPending()) {
          seen = difference;
          return next(EVENT_GRACE_MS);
        }
        await enqueue(() => takeChangesWithoutEvent(record));
        return next();
      }
      waiting = scannedPaths(present).filter(awaitsWatcher);
      if (waiting.length === 0) {
        record.firstScan = null;
        return;
      }
      // The watcher can have listed a directory before a file came, and have
      // started to watch it after. A path added here gives no event of its own,
      // so the session has it first.
      server.watcher.add(waiting.map(watcherPath));
      next();
    };
    next();
  }

  function invalidateFiles(files) {
    const modules = new Set();
    for (const environment of Object.values(server?.environments ?? {})) {
      for (const file of files ?? []) {
        for (const module of environment.moduleGraph.getModulesByFile?.(file) ??
          []) {
          environment.moduleGraph.invalidateModule(module);
          if (environment === server.environments.client) modules.add(module);
        }
      }
    }
    return [...modules];
  }

  /** The generated module and the stylesheet, with what a page or a test read. */
  function invalidateOutput() {
    invalidateGeneratedDesignSystem();
    invalidateFiles([...transformedArtifacts.keys(), publishedCss()]);
  }

  function invalidateGeneratedDesignSystem() {
    for (const environment of Object.values(server?.environments ?? {})) {
      const { moduleGraph } = environment;
      // Vite serves the file itself for an address that it resolves alone, such
      // as a subpath import, and does not watch the output.
      for (const module of [
        moduleGraph.getModuleById?.(RESOLVED_DESIGN_ID),
        ...(moduleGraph.getModulesByFile?.(designModulePath) ?? []),
      ])
        if (module != null) moduleGraph.invalidateModule(module);
    }
  }

  function sessionClosed() {
    return adapterError(
      Codes.SESSION_CLOSED,
      'The PandamStyle Vite project is closing or closed.',
      'vite.session-lifecycle',
    );
  }

  const engineOptionsOf = (definition, place = config) =>
    engineOptionsFor(userOptions.engineOptions, definition, isLibrary(place));

  /** What a transaction says of a new definition: a library has its prefix too. */
  const definitionChange = (definition) => {
    if (definition === undefined) return {};
    if (!isLibrary(config)) return { definition };
    return {
      definition,
      config: { engineOptions: engineOptionsOf(definition) ?? {} },
    };
  };

  /** What the options say of a session, for this host and `readProjects`. */
  const sessionConfig = (rootDir) => ({
    projectId: userOptions.projectId ?? rootDir,
    rootDir,
    definition: userOptions.definition,
    roots: userOptions.roots,
    outDir: userOptions.outDir ?? '.pandamstyle',
    designSystemFile: userOptions.designSystemFile ?? 'design.pandamstyle.js',
    useCSSLayers: userOptions.useCSSLayers,
    engineOptions: userOptions.engineOptions,
    auditPolicy: userOptions.auditPolicy,
    targets: userOptions.targets,
  });

  function newSession(definition) {
    return createProjectSession({
      ...sessionConfig(root),
      definition,
      engineOptions: engineOptionsOf(definition),
      ...(testsOnly() ? { publication: 'none' } : {}),
      ...(definitionPath == null ? {} : { definitionFile: definitionPath }),
      ...(servesChecks() ? { acceptedSnapshotRetention: CHECK_SNAPSHOTS } : {}),
    });
  }

  // Builds never start a check: only a development server does.
  function servesChecks() {
    return declaredChecks != null && bridgeGrants().includes('run-checks');
  }

  function watchRoots() {
    return [
      ...new Set(
        [
          config.envDir,
          config.publicDir,
          config.cacheDir,
          viteOutDir,
          ...owner.outputRoots,
          ...Object.values(config.environments ?? {}).map(
            (environment) => environment.build?.outDir,
          ),
          definitionPath && path.dirname(definitionPath),
          ...(config.configFileDependencies ?? []).map((file) =>
            path.dirname(path.resolve(root, file)),
          ),
        ]
          .filter(Boolean)
          .map((directory) => path.resolve(root, directory)),
      ),
    ];
  }

  // The file events that no revision holds yet. A failed refresh leaves its own
  // here until the file is taken, by a later event or by a full resync.
  function eventsReceived(files) {
    for (const file of files) owner?.openEvents.add(file);
  }

  function eventsTaken(files) {
    for (const file of files) owner?.openEvents.delete(file);
  }

  function refreshSucceeded() {
    if (owner?.openEvents.size === 0) owner.hostFailure = null;
  }

  // A refresh that failed outside a request has no caller to throw to. An
  // attached agent reads the record in `session.status`. It stays until a
  // refresh succeeds with no file event left open.
  function refreshFailed(record, reason, error) {
    if (record == null || record !== owner || record.closeRequested) return;
    // Only a full resync answers for the events that the watcher lost.
    if (record.openEvents.has(WATCHER_EVENTS)) reason = 'resync-failed';
    const { code } = (record.hostFailure = Object.freeze({
      code: Codes.WATCHER_UNAVAILABLE,
      rule: 'vite.watcher-refresh',
      reason,
      causeCode: publicCode(error),
    }));
    config.logger.error(
      JSON.stringify({
        pandamstyle: 'watcher',
        code,
        reason,
        causeCode: record.hostFailure.causeCode,
      }),
    );
  }

  function repairNotice(detail) {
    config.logger.warn(
      JSON.stringify({ pandamstyle: 'agent-repair', ...detail }),
    );
  }

  // Builds keep to reading: only a development server applies a repair.
  const bridgeGrants = () =>
    config.command === 'serve'
      ? grants
      : grants.filter((grant) => BUILD_GRANTS.includes(grant));

  function bridgeWarning(reason, phase = 'start') {
    config.logger.warn(
      JSON.stringify({
        pandamstyle: 'agent-bridge',
        ...(phase === 'start' ? { started: false } : { closed: false }),
        reason,
      }),
    );
  }

  // Node loaded the definition before there was a server, and it keeps each
  // module that the definition imports as long as the process lives. So one that
  // changed since comes from the loader of the server.
  async function definitionAtStart(record, bytes) {
    if (isWatchBuild()) return (await definitionLoader.update()) ?? null;
    await definitionModules?.ask();
    if (
      bytes.equals(record.definitionBytes) &&
      !definitionChangedSince(nodeLoads.get(definitionPath), definitionPath)
    )
      return null;
    try {
      return await loadCurrentDefinition();
    } catch (error) {
      // The server starts with the definition of Node, and says what is wrong.
      if (definitionFault == null) throw error;
      refreshFailed(record, 'refresh-failed', error);
      return null;
    }
  }

  async function release(record) {
    record.state = 'closing';
    clearTimeout(record.scanTimer);
    record.firstScan = null;
    try {
      if (record.bridge != null) {
        try {
          await record.bridge.close();
        } catch {
          bridgeWarning('bridge-close-fault', 'close');
        }
      }
    } finally {
      if (pendingTimer != null) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      await operationTail;
      await definitionModules?.close().catch(() => {});
      if (preparedTicket != null) {
        try {
          await record.host.abortPrepared(preparedTicket);
        } catch {
          // close() still releases the service's ticket and resources.
        }
        preparedTicket = null;
      }
      try {
        try {
          record.closeWatcher?.();
        } finally {
          await record.session.close();
        }
      } finally {
        generatedArtifacts = null;
        cssArtifact = null;
        toldRevision = null;
        designContent = null;
        cssArtifactCache.clear();
        cssRevisionIndex.clear();
        transformedArtifacts.clear();
        missedFiles.clear();
        appliedSources.clear();
        appliedDefinition = null;
        savedStamps.clear();
        definitionModules = null;
        definitionFault = null;
        askedFiles.clear();
        packageWatcher?.close();
        packageWatcher = null;
        if (directoryReturned != null)
          fs.rmSync(path.dirname(directoryReturned), {
            recursive: true,
            force: true,
          });
        directoryReturned = null;
        packageFiles = [];
        pendingAdded.clear();
        pendingRemoved.clear();
        revision = null;
        server = null;
        buildError = null;
        closedSharedBuildEnvironments.clear();
        record.state = 'closed';
        if (owner === record) owner = null;
      }
    }
  }

  function closeProject() {
    const record = owner;
    if (record == null) return;
    if (record.closePromise != null) return record.closePromise;
    record.closeRequested = true;
    record.closing.resolve();
    record.closePromise = (async () => {
      if (record.state === 'committing') await record.commit.catch(() => {});
      if (record.state !== 'closed') await release(record);
    })();
    return record.closePromise;
  }

  function commitOwner(record) {
    if (record.state === 'committed') return;
    if (record.state === 'committing') return record.commit;
    if (record.state !== 'pending') throw sessionClosed();
    const checkClose = () => {
      if (record.closeRequested) throw sessionClosed();
    };
    record.state = 'committing';
    record.commit = (async () => {
      let waiting = [];
      try {
        // Without a watcher of Vite's own kind there is no scan to follow.
        const started = Date.now();
        const scan =
          config.command === 'serve' && server?.watcher._closers != null
            ? sourcesOnDisk()
            : null;
        if (definitionPath != null) {
          const bytes = await fsp.readFile(definitionPath);
          checkClose();
          const loaded = await definitionAtStart(record, bytes);
          checkClose();
          if (loaded != null) {
            await record.session.close();
            checkClose();
            record.session = newSession(loaded);
            record.definition = loaded;
            record.definitionBytes = bytes;
            record.host = createHostBridge(record.session);
          }
        }
        if (scan != null) {
          // Vite knows by now which modules the definition is made of. An edit
          // during the load can be in none of them.
          scan.definition = definitionChangedSince(started)
            ? null
            : definitionStamp();
          waiting = scannedPaths(scan);
          if (scan.definition === null || !waiting.every(isWatched))
            record.firstScan = scan;
        }
        revision = (await record.session.initialize()).revision;
        checkClose();
        // An agent is sent to the owner of the output.
        if (grants != null && !testsOnly()) {
          try {
            const { startOwnerBridge } = await import(
              '@pandamstyle/compiler/agent'
            );
            if (!record.closeRequested) {
              const bridge = await startOwnerBridge({
                session: record.session,
                host: 'vite',
                grants: bridgeGrants(),
                watchRoots: watchRoots(),
                hostFailure: () => record.hostFailure,
                ...(bridgeGrants().includes('mutate-sources')
                  ? { applySources }
                  : {}),
                ...(definitionPath != null &&
                bridgeGrants().includes('extend-design-system')
                  ? { definitionFile: definitionPath }
                  : {}),
                ...(servesChecks()
                  ? {
                      checks: declaredChecks,
                      onCheckEvidence: userOptions.agent.onCheckEvidence,
                    }
                  : {}),
              });
              if (bridge.started) {
                record.bridge = bridge;
                if (bridge.sourceRecovery != null)
                  repairNotice({ recovered: bridge.sourceRecovery });
              } else bridgeWarning(bridge.reason);
            }
          } catch {
            bridgeWarning('bridge-fault');
          }
        }
        checkClose();
        record.state = 'committed';
        if (record.firstScan != null) followFirstScan(record, waiting);
      } catch (error) {
        startFailure = error;
        await release(record).catch(() => {});
        throw error;
      }
    })();
    void record.commit.catch(() => {});
    return record.commit;
  }

  async function readyForRequest() {
    const record = owner;
    if (record == null) throw startFailure ?? sessionClosed();
    if (record.closeRequested) throw sessionClosed();
    // A test run holds nothing that a start that fails could leave behind.
    if (config.command === 'serve' && !record.startupOpen && !testsOnly()) {
      const error = adapterError(
        Codes.UNSUPPORTED_FEATURE,
        'The PandamStyle Vite server is still starting.',
        'vite.host-starting',
        { reason: 'host-starting' },
      );
      error.stage = 'vite.host-starting';
      error.details = { reason: 'host-starting' };
      throw error;
    }
    await commitOwner(record);
    if (record !== owner || record.closeRequested) throw sessionClosed();
    if (config.command === 'serve') {
      record.devStart ??= enqueue(async () => {
        await followResourceFiles();
        const validation = await validateCurrent();
        await publish(validation.revision);
        await publishCssForRevision(validation.revision);
      }).catch((error) => {
        // The correction of a refused start starts again.
        record.devStart = null;
        throw error;
      });
      await record.devStart;
    }
  }

  function waitForClientStart(record) {
    if (!record.postConfigure || record.startCheck != null) return;
    const container = server.environments.client.pluginContainer;
    record.startCheck = Promise.resolve().then(() => container.buildStart());
    void record.startCheck.then(
      () => {
        if (owner === record && !record.closeRequested)
          record.startupOpen = true;
      },
      () => {},
    );
  }

  function sharedBuildEnvironmentIsFinal(name) {
    if (!sharedPluginBuild || sharedBuildEnvironmentNames.length < 2)
      return true;
    return name === sharedBuildEnvironmentNames.at(-1);
  }

  function sharedBuildEnvironmentClosed(name) {
    if (!sharedPluginBuild || sharedBuildEnvironmentNames.length < 2)
      return true;
    if (typeof name === 'string') closedSharedBuildEnvironments.add(name);
    return (
      buildError != null ||
      sharedBuildEnvironmentNames.every((environmentName) =>
        closedSharedBuildEnvironments.has(environmentName),
      )
    );
  }

  async function afterCommit(record, action) {
    if (record?.state === 'committing') await record.commit.catch(() => {});
    if (
      record === owner &&
      record?.state === 'committed' &&
      !record.closeRequested
    )
      return action();
  }

  const isProjectSource = (file) =>
    within(root, file) &&
    !isCompilerOutput(file) &&
    !within(viteOutDir, file) &&
    !isNodeModules(file) &&
    isSourceId(file);

  // With `server.hmr: false`, as under Vitest, Vite tells its plugins of no
  // save. The plugin then follows the watcher itself, and a request that comes
  // after a save waits for it. So nothing served before may stay in the cache.
  const followsSaves = () => server?.config.server.hmr === false;

  function followSave(record, inputPath) {
    const file = canonicalFile(path.resolve(inputPath));
    if (
      record !== owner ||
      !(definitionFiles().has(file) || isProjectSource(file))
    )
      return;
    server.environments.ssr.moduleGraph.onFileChange(file);
    const read = async () => {
      await written(file);
      return fsp.readFile(file, 'utf8');
    };
    followUpdate(record, () => handleUpdate({ file, modules: [], read }));
  }

  // What an event of the watcher starts. A request that comes after the event
  // waits for it in a test run.
  function followUpdate(record, update) {
    if (followsSaves()) invalidateOutput();
    const done = afterCommit(record, update).catch((error) =>
      refreshFailed(record, 'refresh-failed', error),
    );
    followedSaves = followedSaves.then(() => done);
  }

  const publishedCss = () => path.join(compilerOutDir, 'styles.css');

  // The stylesheet that a test imports, from the session and never from the
  // disk, which has the one of another process or none. Its fonts and images
  // are in it: Vite would look for them on the disk.
  async function testedCss(id) {
    const { revision: current } = await currentState();
    const set = await readGeneratedArtifacts(current);
    const { content } = findGeneratedFile(set, 'css');
    if (/[?&]raw(?:&|$)/.test(id))
      return `export default ${JSON.stringify(content)};`;
    return (set.assets ?? []).reduce(
      (css, { file, mime, content: bytes }) =>
        css.replaceAll(
          `./${file}`,
          `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`,
        ),
      content,
    );
  }

  async function savesFollowed() {
    if (!followsSaves()) return;
    await settlePendingFilesystemChanges();
    // A late save gets its event while this waits for the one before it.
    for (let last = null; last !== followedSaves; await last)
      last = followedSaves;
  }

  // Vitest runs a test again when a file that Vite knows below it changes. Each
  // compiled module depends on the definition, also when it imports nothing of
  // it. Node loaded the definition first, so Vite does not know its imports.
  const filesToFollow = () =>
    followsSaves() && definitionPath != null
      ? [...definitionFiles(), ...resourceFiles]
      : [];

  // Vite learns the files of a module once it has served it. This tells it of a
  // module that it could not serve, and of a file that the definition has since.
  function followForTests(asked = askedFiles) {
    const files = filesToFollow();
    if (files.length === 0) return;
    for (const { moduleGraph } of Object.values(server.environments)) {
      const users = [...asked, publishedCss()].flatMap((file) => [
        ...(moduleGraph.getModulesByFile(file) ?? []),
      ]);
      const design = moduleGraph.getModuleById(RESOLVED_DESIGN_ID);
      if (design != null) users.push(design);
      if (users.length === 0) continue;
      for (const file of files) {
        const known = moduleGraph.getModulesByFile(file);
        for (const module of known?.size
          ? known
          : [moduleGraph.createFileOnlyEntry(file)])
          for (const user of users) {
            module.importers.add(user);
            user.importedModules.add(module);
          }
      }
    }
  }

  // A refused start follows its files too: one of them has the correction.
  async function readyAndFollowed(context) {
    try {
      await savesFollowed();
      await readyForRequest();
      definitionLoads();
    } finally {
      for (const file of filesToFollow()) context.addWatchFile(file);
      followForTests([]);
    }
  }

  // The watcher gives no event for a save that follows another one of the same
  // file within 50 ms, so what came first would stay. Its raw events have both.
  // A save whose stamp no event has seen gets an event of its own.
  function followLateSaves(record, watcher) {
    const told = new Map();
    const asked = new Set();
    const onChange = (file) => {
      told.set(file, performance.now());
      savedStamps.set(canonicalFile(file), fileStamp(file));
    };
    const isFollowed = (file) =>
      definitionFiles().has(file) ||
      isProjectSource(file) ||
      resourceFiles.some((name) => canonicalFile(name) === file);
    const onRaw = (_event, name, { watchedPath = '' } = {}) => {
      for (const file of [watchedPath, path.join(watchedPath, `${name}`)]) {
        // A longer time costs a comparison, and a shorter one loses a save.
        if (!(performance.now() - told.get(file) < 200) || asked.has(file))
          continue;
        asked.add(file);
        followUpdate(record, async () => {
          await written(file);
          await quiet(file);
          asked.delete(file);
          const stamp = fileStamp(file);
          const known = canonicalFile(file);
          // The end of a file has an event of its own.
          if (
            stamp != null &&
            stamp !== savedStamps.get(known) &&
            isFollowed(known)
          )
            watcher.emit('change', file);
        });
      }
    };
    watcher.on('change', onChange);
    watcher.on('raw', onRaw);
    return () => {
      watcher.off('change', onChange);
      watcher.off('raw', onRaw);
    };
  }

  function followWatcher(record, watcher) {
    watcher.unwatch([compilerOutDir, ...compilerScratchPaths()]);
    if (definitionPath != null) watcher.add(definitionPath);
    const onResource = (file) => queueResourceEvent(record, file);
    const onAdd = (file) => {
      onResource(file);
      queueFilesystemEvent('add', file);
      followDefinitionFile(record, file);
    };
    const onUnlink = (file) => {
      onResource(file);
      queueFilesystemEvent('unlink', file);
      followDefinitionFile(record, file);
    };
    const onChange = (file) => {
      onResource(file);
      if (followsSaves()) followSave(record, file);
    };
    const onWatcherError = () => {
      record.openEvents.add(WATCHER_EVENTS);
      void afterCommit(record, () =>
        enqueue(async () => {
          // An earlier resync may have ended since this error.
          record.openEvents.add(WATCHER_EVENTS);
          await discoverSources(record);
        }),
      ).catch((error) => refreshFailed(record, 'resync-failed', error));
    };
    watcher.on('add', onAdd);
    watcher.on('unlink', onUnlink);
    watcher.on('change', onChange);
    watcher.on('error', onWatcherError);
    const closeLateSaves = followLateSaves(record, watcher);
    const closeOthers = record.closeWatcher;
    record.closeWatcher = () => {
      closeOthers?.();
      closeLateSaves();
      watcher.off('add', onAdd);
      watcher.off('unlink', onUnlink);
      watcher.off('change', onChange);
      watcher.off('error', onWatcherError);
    };
  }

  async function handleUpdate(ctx) {
    const file = canonicalFile(path.resolve(ctx.file));
    if (definitionFiles().has(file)) {
      if (!(await handleDefinitionUpdate(file))) return [];
      if (file === definitionPath) return undefined;
    }
    if (!isProjectSource(file)) return undefined;
    const fileRelative = path.relative(root, file).split(path.sep).join('/');
    eventsReceived([fileRelative]);
    await settlePendingFilesystemChanges();
    savedStamps.set(file, fileStamp(file));
    const source = await ctx.read();
    const filesystemSource = await fsp.readFile(file, 'utf8').catch(() => null);
    const sourceOverlays =
      filesystemSource === source
        ? undefined
        : [{ file: fileRelative, source }];
    const outcome = await enqueue(async () =>
      sourceOverlays === undefined &&
      ((await alreadyApplied(fileRelative)) || (await isPublished(file)))
        ? null
        : processMutation({
            changed: [fileRelative],
            added: [],
            removed: [],
            renamed: [],
            sourceOverlays,
          }),
    );
    // What took these bytes told the page: repair.apply, or another event.
    if (outcome == null) {
      eventsTaken([fileRelative]);
      return [];
    }
    if (!outcome.ok) {
      // No current artifact exists for a rejected semantic revision. Clear
      // cached transforms so a subsequent host read must cross that barrier.
      return [];
    }
    const modules = new Set([
      ...ctx.modules,
      ...invalidateFiles(outcome.changedModules),
    ]);
    if (outcome.designMoved) {
      emitReload();
      return [];
    }
    if (modules.size === 0 && outcome.changedModules.length > 0) emitReload();
    // Vite tells its environments of the modules of its own graph alone.
    for (const untold of outcome.untold)
      for (const module of server.moduleGraph.getModulesByFile(untold) ?? [])
        modules.add(module);
    return [...modules];
  }

  return {
    name: 'pandamstyle',
    enforce: 'pre',
    [PROJECT]: async (rootDir, viteConfig) => {
      const project = sessionConfig(rootDir);
      if (!isLibrary(viteConfig)) return project;
      // The session of the reader loads the definition again, and says its faults.
      const definition = await importDefinition(
        userOptions.definition,
        rootDir,
      ).catch(() => null);
      return {
        ...project,
        engineOptions: engineOptionsOf(definition, viteConfig),
      };
    },

    buildApp: {
      order: 'pre',
      async handler({ environments }) {
        const findings = noFindings();
        for (const environment of Object.values(environments))
          appFindings.set(environment, findings);
      },
    },

    // Vite would meet the runtime at the first page only, because the module
    // that imports it is generated. It would then prepare it, and could load
    // that page again. The browser can read the runtime as it is.
    config(userConfig) {
      return userConfig.optimizeDeps?.include?.includes(RUNTIME)
        ? undefined
        : { optimizeDeps: { exclude: [RUNTIME] } };
    },

    async configResolved(resolvedConfig) {
      if (
        owner != null &&
        config?.command === 'build' &&
        sharedPluginBuild &&
        resolvedConfig.command === 'build' &&
        resolvedConfig.builder?.sharedPlugins === true &&
        canonicalFile(path.resolve(resolvedConfig.root)) === root
      ) {
        if (owner.state !== 'pending') throw sessionClosed();
        try {
          const output = resolvedConfig.build?.rolldownOptions?.output;
          if (Array.isArray(output) && output.length > 1) {
            throw unsupportedConfig(
              'PandamStyle supports one Vite/Rollup output per build.',
              { outputCount: output.length },
            );
          }
          if (resolvedConfig.build?.write === false) {
            throw unsupportedConfig(
              'PandamStyle publication requires Vite to write its output. build.write: false is unsupported.',
              { buildWrite: false },
            );
          }
          const environmentOutDir = canonicalFile(
            path.resolve(root, resolvedConfig.build?.outDir ?? 'dist'),
          );
          if (
            within(compilerOutDir, environmentOutDir) ||
            within(environmentOutDir, compilerOutDir)
          ) {
            throw unsupportedConfig(
              'The PandamStyle output directory and Vite build.outDir must not overlap.',
              { compilerOutDir, viteOutDir: environmentOutDir },
            );
          }
          owner.outputRoots.add(environmentOutDir);
          return;
        } catch (error) {
          await closeProject().catch(() => {});
          throw error;
        }
      }
      if (owner != null && owner.state !== 'pending') throw sessionClosed();
      if (owner != null) await closeProject();
      config = resolvedConfig;
      startFailure = null;
      sharedPluginBuild =
        resolvedConfig.command === 'build' &&
        resolvedConfig.builder?.sharedPlugins === true;
      sharedBuildEnvironmentNames = sharedPluginBuild
        ? Object.keys(resolvedConfig.environments ?? {})
        : [];
      root = canonicalFile(path.resolve(resolvedConfig.root));
      if (!Array.isArray(userOptions.roots) || userOptions.roots.length === 0) {
        throw unsupportedConfig(
          'pandamstyle requires at least one explicit source root.',
          { option: 'roots' },
        );
      }
      if (
        typeof userOptions.definition !== 'string' &&
        (userOptions.definition == null ||
          typeof userOptions.definition !== 'object')
      ) {
        throw unsupportedConfig(
          'pandamstyle requires a design-system definition object or module path.',
          { option: 'definition' },
        );
      }

      const output = resolvedConfig.build?.rolldownOptions?.output;
      if (Array.isArray(output) && output.length > 1) {
        throw unsupportedConfig(
          'PandamStyle supports one Vite/Rollup output per build.',
          { outputCount: output.length },
        );
      }
      if (
        resolvedConfig.command === 'build' &&
        resolvedConfig.build?.write === false
      ) {
        throw unsupportedConfig(
          'PandamStyle publication requires Vite to write its output. build.write: false is unsupported.',
          { buildWrite: false },
        );
      }

      compilerOutDir = canonicalFile(
        path.resolve(root, userOptions.outDir ?? '.pandamstyle'),
      );
      viteOutDir = canonicalFile(
        path.resolve(root, resolvedConfig.build?.outDir ?? 'dist'),
      );
      if (
        within(compilerOutDir, viteOutDir) ||
        within(viteOutDir, compilerOutDir)
      ) {
        throw unsupportedConfig(
          'The PandamStyle output directory and Vite build.outDir must not overlap.',
          { compilerOutDir, viteOutDir },
        );
      }
      rootPaths = userOptions.roots.map((entry) =>
        canonicalFile(path.resolve(root, entry)),
      );
      for (const sourceRoot of rootPaths) {
        if (!within(root, sourceRoot) || within(compilerOutDir, sourceRoot)) {
          throw unsupportedConfig(
            'Every PandamStyle source root must stay inside Vite root and outside the generated output directory.',
            { sourceRoot, root, compilerOutDir },
          );
        }
      }

      const designSystemFile =
        userOptions.designSystemFile ?? 'design.pandamstyle.js';
      designModulePath = canonicalFile(
        path.resolve(compilerOutDir, designSystemFile),
      );
      definitionPath =
        typeof userOptions.definition === 'string'
          ? canonicalFile(path.resolve(root, userOptions.definition))
          : null;
      const base = resolvedConfig.base ?? '/';
      cssUrl = asBaseUrl(base, CSS_ROUTE);
      cssRoutePath = new URL(cssUrl, 'http://pandamstyle.invalid').pathname;

      if (grants != null && userOptions.agent?.checks !== undefined) {
        const { declareApplicationChecks } = await import(
          '@pandamstyle/compiler/agent'
        );
        try {
          declaredChecks = declareApplicationChecks(userOptions.agent.checks);
        } catch (error) {
          throw unsupportedConfig(error.message, { option: 'agent.checks' });
        }
      }

      const definitionBytes =
        definitionPath == null
          ? null
          : await readDefinition(
              definitionPath,
              testsOnly() ? null : { rootDir: root, outDir: compilerOutDir },
            );
      definitionLoader =
        definitionPath == null ? null : createDefinitionLoader(definitionPath);
      if (!nodeLoads.has(definitionPath))
        nodeLoads.set(definitionPath, Date.now());
      const definition =
        definitionLoader != null && isWatchBuild()
          ? await definitionLoader.update()
          : await freshDefinition(
              await importDefinition(userOptions.definition, root),
              definitionLoader,
            );
      const session = newSession(definition);
      owner = {
        session,
        definition,
        host: createHostBridge(session),
        definitionBytes,
        outputRoots: new Set(),
        state: 'pending',
        commit: null,
        bridge: null,
        closeRequested: false,
        closing: Promise.withResolvers(),
        closePromise: null,
        closeWatcher: null,
        openEvents: new Set(),
        hostFailure: null,
        firstScan: null,
        scanTimer: null,
        postConfigure: false,
        clientStarted: false,
        startCheck: null,
        startupOpen: false,
        devStart: null,
        findings: noFindings(),
      };
    },

    async buildStart() {
      if (config.command === 'serve') {
        if (this.environment?.name !== 'client') return;
        if (!owner?.startupOpen) {
          if (owner != null) {
            owner.clientStarted = true;
            waitForClientStart(owner);
          }
          return;
        }
      }
      const rebuilds = this.meta.watchMode && owner?.state === 'committed';
      const watchDefinition = () => {
        if (config.command === 'build' && this.meta.watchMode)
          for (const file of definitionWatchFiles()) this.addWatchFile(file);
      };
      // First, so that a build that fails here still starts again.
      if (config.command === 'build' && this.meta.watchMode)
        for (const file of sourcesOnDisk().files.keys())
          this.addWatchFile(file);
      watchDefinition();
      await readyForRequest();
      if (config.command !== 'build') return;
      try {
        if (rebuilds) await enqueue(takeSavedChanges);
      } finally {
        // A refused edit can name others, and one of them has the correction.
        watchDefinition();
      }
      if (this.meta.watchMode) {
        await validateAndFollow((await currentState()).revision);
        watchDefinition();
        // An edit can come between the load and the watchers.
        if (packagesMoved() && directoryReturned != null)
          fs.appendFileSync(directoryReturned, '.');
        for (const file of [...resourceFiles, ...packageFiles])
          this.addWatchFile(file);
      }
      reportFindings(this.environment, await validateCurrent());
    },

    resolveId(source, importer, options) {
      if (definitionModules?.owns(this.environment))
        return definitionModules.resolve(this, source, importer, options);
      if (source === CLIENT_ID && config?.command === 'serve') {
        return RESOLVED_CLIENT_ID;
      }
      const cleanSource = cleanId(source);
      const cleanImporter = cleanId(importer);
      if (cleanSource == null || designModulePath == null) return null;
      let candidate = null;
      // Vite takes an address from its root from the disk, which has the output
      // of another process.
      if (
        testsOnly() &&
        cleanSource.startsWith('/') &&
        !within(root, cleanSource)
      )
        candidate = path.join(root, cleanSource);
      else if (path.isAbsolute(cleanSource))
        candidate = path.resolve(cleanSource);
      else if (
        cleanImporter != null &&
        (cleanSource.startsWith('.') || cleanSource.startsWith('/'))
      ) {
        candidate = path.resolve(path.dirname(cleanImporter), cleanSource);
      }
      if (candidate != null && canonicalFile(candidate) === designModulePath) {
        return RESOLVED_DESIGN_ID;
      }
      // The output of a test run can be absent.
      if (
        candidate != null &&
        testsOnly() &&
        canonicalFile(candidate) === publishedCss()
      )
        return publishedCss() + (/\?.*$/.exec(source)?.[0] ?? '');
      return null;
    },

    async load(id) {
      if (definitionModules?.owns(this.environment)) return null;
      if (id === RESOLVED_CLIENT_ID) {
        if (config?.command !== 'serve') return 'export {};';
        await readyForRequest();
        return clientModuleSource(cssUrl);
      }
      if (cleanId(id) === publishedCss()) {
        // The address alone, which Vite gives without the file.
        if (/[?&]url\b/.test(id)) return null;
        if (testsOnly()) {
          await readyAndFollowed(this);
          return testedCss(id);
        }
        await savesFollowed();
      }
      if (id !== RESOLVED_DESIGN_ID) {
        // Vite reads the file after this, so no save is on its way then.
        const clean = followsSaves() ? cleanId(id) : null;
        if (clean == null) return null;
        if (isProjectSource(canonicalFile(path.resolve(clean))))
          await savesFollowed();
        return null;
      }
      await readyAndFollowed(this);
      const current = await currentState();
      const set = await readGeneratedArtifacts(current.revision);
      const designModule = findGeneratedFile(set, 'design-module');
      if (designModule == null) {
        throw adapterError(
          Codes.GENERATED_ARTIFACT_MISMATCH,
          'The compiler did not return the canonical design-system module.',
          'vite.design-module-artifact',
        );
      }
      return designModule.content;
    },

    async transform(code, id) {
      if (definitionModules?.owns(this.environment)) return null;
      const clean = cleanId(id);
      if (clean == null) return null;
      const file = canonicalFile(path.resolve(clean));
      if (
        !within(root, file) ||
        isCompilerOutput(file) ||
        within(viteOutDir, file) ||
        isNodeModules(file) ||
        (definitionPath != null && file === definitionPath)
      ) {
        return null;
      }
      const refusal = sourceFormatRefusal({
        root,
        roots: rootPaths,
        file,
        source: code,
        designModule: designModulePath,
      });
      if (refusal != null) throw refusal;
      if (!isSourceId(file)) return null;
      const covered = rootPaths.some((entry) => within(entry, file));
      // Vitest loads a reporter before the server has started.
      if (testsOnly() && !owner?.startupOpen && !covered) return null;
      askedFiles.add(file);
      await savesFollowed();
      try {
        await readyForRequest();
      } catch (error) {
        followForTests([file]);
        throw error;
      }
      const fileRelative = path.relative(root, file).split(path.sep).join('/');
      return enqueue(async () => {
        let artifact;
        try {
          // The session can hold a refused revision from before.
          if (covered) definitionLoads();
          artifact = await sourceArtifact(code, file, fileRelative).catch(
            async (error) => {
              if (!(await takeRequested(owner, file))) throw error;
              return sourceArtifact(code, file, fileRelative);
            },
          );
          definitionLoads();
        } catch (error) {
          if (
            !covered &&
            error?.diagnostics?.some((item) => item.context?.covered === false)
          ) {
            askedFiles.delete(file);
            return null;
          }
          followForTests([file]);
          throw error;
        }
        transformedArtifacts.set(file, {
          javascript: artifact.javascript,
          dependencies: artifact.dependencies,
        });
        for (const dependency of artifact.dependencies)
          this.addWatchFile?.(path.resolve(root, dependency));
        for (const definitionFile of filesToFollow())
          this.addWatchFile(definitionFile);
        if (!sameRevision(artifact.revision, revision)) {
          throw adapterError(
            Codes.STALE_REVISION,
            'The compiler artifact revision changed before Vite received the transform result.',
            'vite.transform-revision',
            { file: fileRelative },
            fileRelative,
          );
        }
        return {
          code: artifact.javascript,
          map:
            artifact.sourceMap == null
              ? null
              : {
                  ...JSON.parse(artifact.sourceMap),
                  sources: JSON.parse(artifact.sourceMap).sources.map(
                    (source) => path.resolve(root, source),
                  ),
                },
          meta: {
            pandamstyle: {
              revision: artifact.revision,
              sourceDigest: artifact.sourceDigest,
            },
          },
        };
      });
    },

    configureServer(devServer) {
      const record = owner;
      server = devServer;
      if (definitionPath != null)
        definitionModules = createDefinitionModules(devServer, definitionPath, {
          tests: testsOnly(),
        });
      followWatcher(record, devServer.watcher);
      const middleware = (request, response, next) => {
        if (!['GET', 'HEAD'].includes(request.method)) return next();
        const requestUrl = new URL(
          request.url ?? '/',
          'http://pandamstyle.invalid',
        );
        if (requestUrl.searchParams.has('t'))
          response.once('finish', () => {
            if (response.statusCode >= 500)
              followUpdateRequest(requestUrl).catch(() => {});
          });
        const asset = servedAsset(requestUrl.pathname);
        if (asset != null) {
          response.statusCode = 200;
          response.setHeader('Content-Type', asset.mime);
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('X-Content-Type-Options', 'nosniff');
          response.end(asset.content);
          return;
        }
        const wantsMap = requestUrl.pathname === cssRoutePath + '.map';
        if (requestUrl.pathname !== cssRoutePath && !wantsMap) return next();
        if (
          owner === record &&
          record.startupOpen &&
          !record.closeRequested &&
          (record.state === 'pending' || record.state === 'committing')
        ) {
          void readyForRequest().then(
            () => middleware(request, response, next),
            next,
          );
          return;
        }
        const version = requestUrl.searchParams.get('pms');
        const identity = version == null ? null : cssRevisionIndex.get(version);
        const artifact =
          identity == null
            ? version == null
              ? cssArtifact
              : null
            : (cssArtifactCache.get(identity) ?? null);
        if (artifact == null) {
          response.statusCode = version == null ? 503 : 409;
          response.setHeader('Cache-Control', 'no-store');
          response.end('PandamStyle CSS revision is unavailable.');
          return;
        }
        response.statusCode = 200;
        response.setHeader(
          'Content-Type',
          wantsMap
            ? 'application/json; charset=utf-8'
            : 'text/css; charset=utf-8',
        );
        if (!wantsMap)
          response.setHeader('SourceMap', cssUrl + '.map' + requestUrl.search);
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader(
          'X-PandamStyle-Revision',
          `${artifact.revision.sessionId}-${artifact.revision.revisionId}`,
        );
        response.end(
          wantsMap
            ? JSON.stringify({
                ...JSON.parse(artifact.sourceMap),
                sources: JSON.parse(artifact.sourceMap).sources.map((source) =>
                  path.resolve(root, source),
                ),
              })
            : artifact.content,
        );
      };
      devServer.middlewares.use(middleware);

      return () => {
        record.postConfigure = true;
        if (record.clientStarted) waitForClientStart(record);
        else if (!devServer.config.server.middlewareMode)
          record.startupOpen = true;
      };
    },

    // Each project of a Vitest workspace has a server without a watcher. The
    // one of Vitest itself sees the saves. The output has a compiled copy of
    // each source, so of each test too, and Vitest looks into that directory.
    configureVitest({ project, vitest }) {
      const { dir, exclude, root: projectRoot } = project.config;
      const output = path
        .relative(dir || projectRoot, watcherPath(compilerOutDir))
        .split(path.sep)
        .join('/');
      exclude.push(`${output.replace(/[$^*+?()[\]{}!|@]/g, '\\$&')}/**`);
      const { watcher } = vitest.vite;
      if (owner != null && watcher !== server?.watcher)
        followWatcher(owner, watcher);
    },

    async handleHotUpdate(ctx) {
      const record = owner;
      try {
        return await afterCommit(record, () => handleUpdate(ctx));
      } catch (error) {
        // Vite shows the error to the page only.
        refreshFailed(record, 'refresh-failed', error);
        throw error;
      }
    },

    transformIndexHtml: {
      order: 'pre',
      async handler() {
        if (config.command === 'serve') {
          await readyForRequest();
          return {
            tags: [
              {
                tag: 'link',
                attrs: {
                  rel: 'stylesheet',
                  // A refused revision has no stylesheet: the last accepted
                  // one stays. Vite puts its base before this URL.
                  href: revisionUrl(cssArtifact?.revision, `/${CSS_ROUTE}`),
                  'data-pandamstyle': true,
                },
                injectTo: 'head-prepend',
              },
              {
                tag: 'script',
                attrs: { type: 'module' },
                children: `import ${JSON.stringify(CLIENT_ID)};`,
                injectTo: 'head-prepend',
              },
            ],
          };
        }
        return {
          tags: [
            {
              tag: 'link',
              attrs: {
                rel: 'stylesheet',
                href: asBaseUrl(config.base ?? '/', CSS_ASSET_FILE),
              },
              injectTo: 'head-prepend',
            },
          ],
        };
      },
    },

    async generateBundle(_outputOptions, bundle) {
      if (config.command !== 'build') return;
      const current = await currentState();
      const validation = await owner.session.validate(current.revision);
      if (!validation.ok) {
        throw diagnosticsError(validation);
      }
      revision = validation.revision;
      const set = await readGeneratedArtifacts(validation.revision);
      const css = findGeneratedFile(set, 'css');
      if (css == null) {
        throw adapterError(
          Codes.GENERATED_ARTIFACT_MISMATCH,
          'The compiler did not return the canonical styles.css member for this build.',
          'vite.css-artifact',
        );
      }
      if (bundle[CSS_ASSET_FILE] != null) {
        throw adapterError(
          Codes.UNSUPPORTED_FEATURE,
          `The Vite output already contains ${CSS_ASSET_FILE}.`,
          'vite.css-output-collision',
          { file: CSS_ASSET_FILE },
        );
      }
      this.emitFile({
        type: 'asset',
        fileName: CSS_ASSET_FILE,
        source: css.content,
      });
      // The stylesheet names its files relative to itself.
      for (const { file, content } of set.assets ?? [])
        this.emitFile({
          type: 'asset',
          fileName: path.posix.join(path.posix.dirname(CSS_ASSET_FILE), file),
          source: content,
        });
      if (config.build?.sourcemap && css.sourceMap != null) {
        this.emitFile({
          type: 'asset',
          fileName: CSS_ASSET_FILE + '.map',
          source: css.sourceMap,
        });
      }
      if (
        preparedTicket == null &&
        sharedBuildEnvironmentIsFinal(this.environment?.name)
      ) {
        preparedTicket = await owner.host.preparePublication(
          validation.revision,
        );
      }
    },

    buildEnd(error) {
      if (error != null) buildError = error;
    },

    writeBundle: {
      order: 'post',
      async handler() {
        if (config.command !== 'build' || preparedTicket == null) return;
        if (buildError != null) {
          await owner.host.abortPrepared(preparedTicket);
          preparedTicket = null;
          return;
        }
        if (!sharedBuildEnvironmentIsFinal(this.environment?.name)) return;
        const ticket = preparedTicket;
        preparedTicket = null;
        await owner.host.commitPrepared(ticket);
      },
    },

    async closeBundle() {
      // The session lives as long as the watch.
      if (config?.command === 'build' && this.meta.watchMode) return;
      if (
        config?.command === 'build' &&
        !sharedBuildEnvironmentClosed(this.environment?.name)
      ) {
        return;
      }
      await closeProject();
    },

    async closeWatcher() {
      if (sharedBuildEnvironmentClosed(this.environment?.name))
        await closeProject();
    },

    async closeServer() {
      await closeProject();
    },

    async closePreviewServer() {
      await closeProject();
    },
  };
}

export default pandamstyle;
