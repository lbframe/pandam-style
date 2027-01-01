/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Codes, createProjectSession, PmsError } from '@pandamstyle/compiler';
import {
  createDefinitionLoader,
  createHostBridge,
  watchPackages,
} from '@pandamstyle/compiler/host';
import {
  hostError,
  hostFailure,
  isSuperseded,
  publicCode,
  unsupported,
} from './host-error.js';

// Service handle routing, not a graph or semantic cache. Unsupported worker
// topology is rejected at configuration; all access uses public SDK methods.
const owners = new Map();
let stopRequested = false;
const fencedSignals = new Set();
const digest = (value) => createHash('sha256').update(value).digest('hex');
const same = (a, b) =>
  a != null &&
  b != null &&
  a.projectId === b.projectId &&
  a.sessionId === b.sessionId &&
  a.revisionId === b.revisionId;
const within = (parent, file) => {
  const relative = path.relative(parent, file);
  return (
    relative === '' ||
    (!relative.startsWith('..' + path.sep) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
};

/** A layout of the App Router: the adapter delivers the stylesheet there. */
export const isLayout = (owner, file) =>
  /^(src\/)?app\/(?:.*\/)?layout\.[jt]sx?$/.test(
    path.relative(owner.root, file).split(path.sep).join('/'),
  );

const stylesheetImport = (owner) =>
  `\nimport ${JSON.stringify(path.join(owner.transportDir, 'styles.css'))};\n`;

function event(owner, type, details = {}) {
  owner.options.onEvent?.(
    Object.freeze({
      type,
      pid: process.pid,
      root: owner.root,
      revision: owner.revision,
      ...details,
    }),
  );
}

function withdrawDevOwners() {
  stopRequested = true;
  for (const owner of owners.values()) {
    if (!owner.dev) continue;
    try {
      owner.registration?.withdraw();
    } catch {
      // Next's own handler still runs even if withdrawal faults.
    }
  }
}

export function armDevStopFence() {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    if (fencedSignals.has(signal) || process.listenerCount(signal) === 0)
      continue;
    fencedSignals.add(signal);
    // Next already handles this signal. The synchronous withdrawal runs
    // before its cleanup, which can wait for an open HTTP connection.
    process.prependListener(signal, withdrawDevOwners);
  }
}

function bridgeEvent(owner, details) {
  if (details.started === false || details.closed === false)
    process.stderr.write(
      JSON.stringify({ pandamstyle: 'agent-bridge', ...details }) + '\n',
    );
  event(owner, 'agent-bridge', details);
}

function enqueue(owner, operation) {
  const value = owner.tail.then(operation);
  owner.tail = value.catch(() => {});
  return value;
}

async function loadDefinition(owner) {
  if (typeof owner.options.definition !== 'string')
    return owner.options.definition;
  if (owner.dev) return owner.definitionLoader.update();
  const file = owner.definitionPath;
  const hash = digest(fs.readFileSync(file));
  const url = pathToFileURL(file);
  url.searchParams.set('pandamstyle', hash);
  const module = await import(url.href);
  let definition = module.default ?? module;
  if (typeof definition === 'function') definition = await definition();
  owner.definitionDigest = hash;
  // CE-10.3: the packages of a definition, as they are now.
  return owner.definitionLoader.fresh(definition);
}

// The definition when it is not the one of the last load. One build has the
// modules as they are, and Node keeps them for the next ones.
async function movedDefinition(owner, packageFiles) {
  if (owner.definitionPath == null) return undefined;
  if (owner.dev) return owner.definitionLoader.update(packageFiles);
  return digest(fs.readFileSync(owner.definitionPath)) !==
    owner.definitionDigest || owner.definitionLoader.moved(packageFiles)
    ? loadDefinition(owner)
    : undefined;
}

// The files that make the definition. A refused load has its own list: one of
// them has the correction.
const definitionInputs = (owner) => [
  ...new Set([
    ...(owner.definitionPath == null ? [] : [owner.definitionPath]),
    ...(owner.definitionLoader?.files() ?? []),
    ...owner.resourcePaths,
    ...owner.packageFiles,
  ]),
];

// The errors that only repeat the diagnostics of an invalid revision.
const invalidRevisions = new WeakSet();

// What a development owner did not serve. An attached agent reads it in
// `session.status`. The owner itself starts the compilation that settles a
// superseded one, and `check` gives the diagnostics of an invalid revision.
function refused(owner, reason, error) {
  if (!owner.dev || owner.closeRequested) return;
  if (isSuperseded(error) || invalidRevisions.has(error)) return;
  owner.failure = hostFailure(reason, error);
}

// webpack tells a compiler of a change some milliseconds after another one.
const MIXED_DELAY_MS = 1000;

// Every compiler has ended without an error, on different revisions, and none
// was told to start again: no compiler settles the current revision.
function isMixed(owner) {
  const records = [...owner.compilers.values()];
  return (
    records.every((item) => item.done && !item.errors && !item.awaited) &&
    records.some((item) => !same(item.revision, owner.revision))
  );
}

function observeMixed(owner) {
  clearTimeout(owner.mixedTimer);
  if (!isMixed(owner)) return;
  owner.mixedTimer = setTimeout(() => {
    if (owner.failure == null && isMixed(owner))
      refused(owner, 'mixed-host-revisions');
  }, MIXED_DELAY_MS);
  owner.mixedTimer.unref();
}

// webpack counts a save as seen by each compilation that started after it, but
// the watcher of the service can report the save later. The compilers that have
// ended then started on an older revision, or before the watcher refused a
// change, and nothing tells them to start again. Each one is started once for a
// revision and once for a refusal, so this cannot loop.
async function restartStale(owner) {
  if (!owner.dev || owner.closeRequested || owner.state !== 'committed') return;
  const records = [...owner.compilers.values()];
  if (!records.every((item) => item.done && !item.awaited)) return;
  const { revision } = await owner.project.current();
  const refusal = owner.watchFailure;
  for (const [compiler, record] of owner.compilers) {
    const moved =
      !same(record.revision, revision) && !same(record.restartedFor, revision);
    const lost = refusal != null && record.recoveredFrom !== refusal;
    if (!moved && !lost) continue;
    record.restartedFor = revision;
    record.recoveredFrom = refusal;
    compiler.watching?.invalidate();
  }
}

function settleLater(owner) {
  void enqueue(owner, () => restartStale(owner)).catch(() => {});
}

/** The compilation that starts reads the definition again. */
function restartForDefinition(owner) {
  void enqueue(owner, async () => {
    if (owner.closeRequested || owner.state !== 'committed') return;
    const { changed } = await owner.host.resourceFiles();
    if (!changed && !owner.definitionLoader?.moved(owner.packageFiles)) return;
    for (const compiler of owner.compilers.keys())
      compiler.watching?.invalidate();
  }).catch(() => {});
}

async function validate(owner) {
  const current = await owner.project.current();
  owner.revision = current.revision;
  if (same(owner.validatedRevision, current.revision)) return;
  const result = await owner.project.validate(current.revision);
  const protocol = await owner.project.agentResult(result.revision);
  event(owner, 'diagnostics', {
    result: protocol,
    counters: result.counters,
    fullFallback: result.fullFallback,
    fullFallbackReason: result.fullFallbackReason,
  });
  owner.generated = null;
  if (!result.ok) {
    const error = new PmsError(protocol.diagnostics);
    invalidRevisions.add(error);
    throw error;
  }
  owner.validatedRevision = current.revision;
}

function assertOpen(owner) {
  if (owner.closeRequested || owner.state === 'closed')
    throw unsupported(
      'PandamStyle Next owner is closed. Restart the Next command.',
    );
}

async function acquire(owner) {
  const definition = await loadDefinition(owner);
  assertOpen(owner);
  const projectOptions = { ...owner.options };
  delete projectOptions.agent;
  owner.project = createProjectSession({
    ...projectOptions,
    rootDir: owner.root,
    definition,
    ...(owner.definitionPath == null
      ? {}
      : { definitionFile: owner.definitionPath }),
    outDir: owner.outDir,
    designSystemFile: owner.designFile,
  });
  owner.host = createHostBridge(owner.project);
  const initial = await owner.project.initialize();
  assertOpen(owner);
  owner.revision = initial.revision;
  // Watcher journals are compiler-owned. Backend hooks flush before reads or
  // settlement; callbacks never compile or publish a separate semantic model.
  owner.watcher = await owner.project.watch({
    debounceMs: 30,
    onRevision: () => settleLater(owner),
    onError(error) {
      if (owner.dev) owner.watchFailure = hostFailure('refresh-failed', error);
      event(owner, 'watcher-error', { code: error.code ?? null });
      settleLater(owner);
    },
  });
}

async function startAgent(owner) {
  if (stopRequested) return { started: false, reason: 'host-stopping' };
  try {
    const { startOwnerBridge } = await import('@pandamstyle/compiler/agent');
    assertOpen(owner);
    if (stopRequested) return { started: false, reason: 'host-stopping' };
    owner.registration = startOwnerBridge({
      session: owner.project,
      host: 'next-webpack',
      grants: owner.options.agent.grants,
      hostFailure: () => owner.failure ?? owner.watchFailure,
      watchRoots: [
        owner.distDir,
        owner.outDir,
        ...(owner.definitionPath == null
          ? []
          : [path.dirname(owner.definitionPath)]),
      ],
    });
    const bridge = await owner.registration;
    if (bridge.started) owner.bridge = bridge;
    if (stopRequested) return { started: false, reason: 'host-stopping' };
    return bridge.started
      ? { started: true, name: bridge.name }
      : { started: false, reason: bridge.reason };
  } catch {
    return {
      started: false,
      reason: stopRequested ? 'host-stopping' : 'bridge-fault',
    };
  }
}

// Both acquisition and release run on the owner's queue. The watchClose hook
// sets closeRequested synchronously so an acquisition can unwind in place.
async function initialize(owner) {
  assertOpen(owner);
  if (owner.state === 'committed') return;
  owner.state = 'committing';
  owner.primaries = new Set(owner.compilers.keys());
  try {
    await acquire(owner);
    assertOpen(owner);
    if (owner.options.agent !== false) {
      const details = await startAgent(owner);
      assertOpen(owner);
      bridgeEvent(owner, details);
      assertOpen(owner);
    }
    event(owner, 'initialized', { sessionId: owner.project.sessionId });
    assertOpen(owner);
    owner.state = 'committed';
  } catch (error) {
    await close(owner).catch(() => {});
    throw error;
  }
}

// Either this flush or the window of the watcher submits a transaction first. A
// refused one is in `watchFailure` for both, and a full discovery answers for
// it, so a development compilation does not fail for the order.
async function flushWatcher(owner) {
  try {
    await owner.watcher.flush();
  } catch (error) {
    if (owner.watchFailure == null) throw error;
  }
}

// The service drops a transaction of its watcher that it cannot apply. If the
// full discovery fails too, the failure stays and the host goes on as before.
async function resynchronize(owner) {
  if (owner.watchFailure == null) return;
  try {
    const current = await owner.project.current();
    await owner.project.applyChanges({
      baseRevision: current.revision,
      mode: 'full-discovery',
      forceFullDiscovery: true,
      changed: [],
      added: [],
      removed: [],
      renamed: [],
    });
    // The next publication serves the files that were lost.
    owner.failure ??= owner.watchFailure;
    owner.watchFailure = null;
  } catch {
    // The recorded failure stays.
  }
}

async function refresh(owner) {
  await initialize(owner);
  try {
    await refreshInputs(owner);
    owner.refreshFailed = false;
  } catch (error) {
    owner.refreshFailed = !invalidRevisions.has(error);
    refused(owner, 'refresh-failed', error);
    throw error;
  }
}

async function refreshInputs(owner) {
  await flushWatcher(owner);
  await resynchronize(owner);
  const { changed, packageFiles } = await owner.host.resourceFiles();
  // A refused revision can have lost the file whose return corrects it, such as
  // the link to a package. So each of them stays until a revision passes.
  const follow = (files) =>
    (owner.packageFiles = [...new Set([...owner.packageFiles, ...files])]);
  let passed;
  let definition;
  try {
    definition = await movedDefinition(owner, follow(packageFiles));
    // A font or an image of the definition can change without it.
    if (definition !== undefined || changed) {
      const current = await owner.project.current();
      await owner.project.applyChanges({
        baseRevision: current.revision,
        mode: 'verified-explicit',
        changed: [],
        added: [],
        removed: [],
        renamed: [],
        ...(definition === undefined ? {} : { definition }),
      });
    }
    const watched = await owner.host.resourceFiles();
    owner.resourcePaths = watched.files;
    passed = watched.packageFiles;
    follow(passed);
  } catch (error) {
    if (definition !== undefined) owner.definitionLoader?.refused(error);
    throw error;
  } finally {
    if (owner.dev && owner.definitionPath != null) {
      // Next does not watch `node_modules`, or a directory that comes back.
      owner.packageWatcher ??= watchPackages(() => restartForDefinition(owner));
      owner.packageWatcher.follow(definitionInputs(owner));
    }
  }
  await validate(owner);
  owner.packageFiles = passed;
}

async function generated(owner) {
  if (same(owner.generated?.revision, owner.revision)) return owner.generated;
  owner.generated = await owner.host.readGeneratedArtifacts(owner.revision);
  return owner.generated;
}

function transport(target, content) {
  if (
    !fs.existsSync(target) ||
    digest(fs.readFileSync(target)) !== digest(content)
  )
    fs.writeFileSync(target, content);
}

// Every compiler has ended on this revision: none reads an older file.
function removeOldAssets(owner) {
  const directory = path.join(owner.hostDir, 'assets');
  if (!fs.existsSync(directory)) return;
  const names = (owner.generated?.assets ?? []).map(({ file }) =>
    path.posix.basename(file),
  );
  for (const name of fs.readdirSync(directory))
    if (!names.includes(name)) fs.rmSync(path.join(directory, name));
  if (names.length === 0) fs.rmdirSync(directory);
}

async function materialize(owner) {
  const set = await generated(owner);
  // Exact SDK byte copies give Next ordinary JS/CSS file dependencies. The
  // cache is outside Next distDir to separate transport from framework output
  // cleanup. This never writes the canonical five-file set.
  const directory = owner.hostDir;
  fs.mkdirSync(directory, { recursive: true });
  for (const [kind, file] of [
    ['design-module', 'design.js'],
    ['css', 'styles.css'],
  ]) {
    const member = set.files.find((item) => item.kind === kind);
    if (member == null)
      throw new Error(`Missing compiler-owned ${kind} transport.`);
    transport(path.join(directory, file), member.content);
  }
  // The stylesheet names its fonts and images relative to itself.
  for (const { file, content } of set.assets ?? []) {
    fs.mkdirSync(path.join(directory, 'assets'), { recursive: true });
    transport(path.join(directory, file), content);
  }
  owner.transportDir = directory;
  return set;
}

async function abort(owner) {
  if (owner.ticket != null) {
    const ticket = owner.ticket;
    owner.ticket = null;
    await owner.host.abortPrepared(ticket);
    event(owner, 'aborted', { ticket });
  }
}

async function publish(owner) {
  // Next may report several successful webpack compilations for the same
  // semantic revision (for example, a later route compilation after the
  // initial multi-compiler barrier). A committed generated set is immutable
  // for that revision, so do not prepare and commit it again.
  if (same(owner.publishedRevision, owner.revision)) return;
  await abort(owner);
  owner.ticket = await owner.host.preparePublication(owner.revision);
  event(owner, 'prepared', { ticket: owner.ticket });
  // Any accepted source change while a ticket is prepared revokes it through
  // the service, even when backend compilation has already finished.
  await flushWatcher(owner);
  const current = await owner.project.current();
  if (!same(current.revision, owner.revision)) {
    const ticket = owner.ticket;
    owner.ticket = null;
    await owner.host.commitPrepared(ticket); // authoritative stale rejection
    throw unsupported(
      'A source mutation superseded this Next compilation. Retry the build.',
    );
  }
  const ticket = owner.ticket;
  owner.ticket = null;
  const receipt = await owner.host.commitPrepared(ticket);
  // The idempotency key is the host source revision being published. The
  // artifact revision belongs to the compiler's generated-artifact session
  // and may use a different session id.
  owner.publishedRevision = owner.revision;
  await generated(owner);
  removeOldAssets(owner);
  event(owner, 'committed', { receipt });
}

async function close(owner) {
  if (owner.state === 'closed') return;
  owner.state = 'closing';
  clearTimeout(owner.mixedTimer);
  const errors = [];
  for (const release of [
    () => abort(owner),
    async () => {
      if (owner.bridge == null) return;
      let details = { closed: true };
      try {
        await owner.bridge.close();
      } catch {
        details = { closed: false, reason: 'bridge-close-fault' };
      }
      bridgeEvent(owner, details);
    },
    () => owner.watcher?.close(),
    () => owner.packageWatcher?.close(),
    () => owner.project?.close(),
  ]) {
    try {
      await release();
    } catch (error) {
      errors.push(error);
    }
  }
  owners.delete(owner.id);
  owner.state = 'closed';
  try {
    event(owner, 'closed');
  } catch (error) {
    errors.push(error);
  }
  if (errors.length > 0) throw errors[0];
}

export function createOwner(root, options, dev, distDir) {
  const outDir = path.resolve(root, options.outDir ?? '.pandamstyle');
  const hostDir = path.resolve(
    root,
    '.pandamstyle-next-host',
    digest(outDir + '\0' + distDir),
  );
  if (
    within(outDir, path.resolve(root, distDir)) ||
    within(path.resolve(root, distDir), outDir)
  ) {
    throw unsupported('PandamStyle outDir and Next distDir must not overlap.');
  }
  const roots = options.roots.map((file) => path.resolve(root, file));
  for (const file of roots) {
    if (
      !within(root, file) ||
      within(outDir, file) ||
      within(path.resolve(root, distDir), file) ||
      within(file, path.resolve(root, distDir)) ||
      within(file, hostDir) ||
      within(hostDir, file)
    ) {
      throw unsupported(
        'PandamStyle roots must stay inside the Next project and outside output directories.',
      );
    }
  }
  const id = digest(root + '\0' + outDir);
  if (owners.has(id))
    throw unsupported(
      'Another PandamStyle Next configuration owns this output.',
    );
  const designFile = options.designSystemFile ?? 'design.js';
  const definitionPath =
    typeof options.definition === 'string'
      ? path.resolve(root, options.definition)
      : null;
  const owner = {
    id,
    root,
    roots,
    outDir,
    distDir: path.resolve(root, distDir),
    hostDir,
    options,
    dev,
    designFile,
    designPath: path.resolve(outDir, designFile),
    // The files that the definition names, missing ones too.
    resourcePaths: [],
    packageFiles: [],
    // What loads the definition, and what watches the files that make it.
    definitionLoader:
      definitionPath == null ? null : createDefinitionLoader(definitionPath),
    packageWatcher: null,
    definitionPath,
    tail: Promise.resolve(),
    project: null,
    host: null,
    watcher: null,
    registration: null,
    bridge: null,
    ticket: null,
    revision: null,
    validatedRevision: null,
    publishedRevision: null,
    generated: null,
    failure: null,
    watchFailure: null,
    refreshFailed: false,
    mixedTimer: null,
    state: 'pending',
    closeRequested: false,
    primaries: null,
    compilers: new Map(),
  };
  owners.set(id, owner);
  return owner;
}

// webpack wraps what a loader threw.
function compilationRefused(owner, errors) {
  const causes = errors.map((item) => item?.error ?? item);
  if (
    owner.refreshFailed ||
    causes.some((error) => invalidRevisions.has(error) || isSuperseded(error))
  )
    return;
  const cause = causes.find((error) => publicCode(error) != null);
  refused(owner, 'host-compilation', cause);
}

// A compiled module needs the stylesheet when it calls `props`, holds styles or
// a theme, or holds a custom property of the stylesheet.
function needsStylesheet({ javascript, css }) {
  return (
    /["']@pandamstyle\/core["']|pandamstyle-(?:style|theme)-ref/.test(
      javascript,
    ) ||
    [...javascript.matchAll(/var\((--[\w-]+)/g)].some(([, name]) =>
      css.some(({ content }) => content.includes(`${name}:`)),
    )
  );
}

// The pages of Next. `global-error` and `global-not-found` replace the layouts
// of the project: their entries have never had the stylesheet.
const PAGE_ENTRY =
  /^(?:app\/(?!_global-error\/|_not-found\/)(?:.*\/)?page|pages\/(?!api(?:\/|$)|_document$).+)$/;

/** The pages of a server compilation that reach styles and no stylesheet. */
function pagesWithoutStylesheet(owner, compilation) {
  const stylesheets = [owner.hostDir, owner.outDir].map((directory) =>
    path.join(directory, 'styles.css'),
  );
  const designs = [path.join(owner.hostDir, 'design.js'), owner.designPath];
  const { moduleGraph } = compilation;
  return [...compilation.entries]
    .filter(([name, { dependencies, includeDependencies }]) => {
      if (!PAGE_ENTRY.test(name)) return false;
      const reached = new Set(
        [...dependencies, ...includeDependencies].map((dependency) =>
          moduleGraph.getModule(dependency),
        ),
      );
      let styled = false;
      // A set also gives the members that are added while it is read.
      for (const module of reached) {
        if (module == null) continue;
        if (stylesheets.includes(module.resource)) return false;
        styled ||=
          module.buildInfo?.pandamstyleStyled === true ||
          designs.includes(module.resource);
        for (const connection of moduleGraph.getOutgoingConnections(module))
          reached.add(connection.module);
      }
      return styled;
    })
    .map(([name]) => name)
    .sort();
}

// #518: such a page can be served without a rule. A warning and not an error: the
// graph also holds unused imports, and does not show each way to load a file.
function warnMissingStylesheet(owner, compilation, modules) {
  // A page that is not complete already has its own error.
  if (compilation.errors.length > 0) return;
  for (const module of modules) if (module.getNumberOfErrors() > 0) return;
  const pages = pagesWithoutStylesheet(owner, compilation);
  if (pages.length === 0) return;
  compilation.warnings.push(
    unsupported(
      `The PandamStyle stylesheet was not found on these pages: ${pages.join(', ')}. If they use PandamStyle styles, put them below an app layout (layout.js, .jsx, .ts or .tsx): the adapter adds it only there. If the project already loads it another way, ignore this warning.`,
      { reason: 'stylesheet-not-found', pages },
    ),
  );
}

export function wireCompiler(owner, compiler) {
  const record = {
    revision: null,
    done: false,
    errors: false,
    awaited: false,
    // The revision and the refusal that `restartStale` started it for.
    restartedFor: null,
    recoveredFrom: null,
  };
  owner.compilers.set(compiler, record);
  compiler.hooks.invalid.tap('PandamStyle', () => {
    record.awaited = true;
  });
  compiler.hooks.beforeCompile.tapPromise('PandamStyle', () =>
    enqueue(owner, async () => {
      record.done = false;
      record.validationError = null;
      // Reject through compilation.errors/loaders rather than aborting webpack's
      // watching lifecycle. A fatal beforeCompile rejection closes Next's
      // multi-compiler watcher and prevents invalid-source repair.
      try {
        await refresh(owner);
      } catch (error) {
        record.validationError = error;
      }
      record.revision = owner.revision;
      if (record.validationError == null) await materialize(owner);
      event(owner, 'compilation-start', { compiler: compiler.name });
    }),
  );
  compiler.hooks.thisCompilation.tap('PandamStyle', (compilation) => {
    if (record.validationError != null)
      compilation.errors.push(record.validationError);
    for (const file of owner.roots) compilation.contextDependencies.add(file);
    for (const file of definitionInputs(owner))
      compilation.fileDependencies.add(file);
    // The client compiler has no entry that holds a page with its layouts.
    if (compiler.name !== 'client')
      compilation.hooks.finishModules.tap('PandamStyle', (modules) =>
        warnMissingStylesheet(owner, compilation, modules),
      );
  });
  compiler.hooks.done.tapPromise('PandamStyle', (stats) =>
    enqueue(owner, async () => {
      if (owner.closeRequested || owner.state === 'closed') return;
      record.done = true;
      record.awaited = false;
      record.errors = stats.hasErrors();
      event(owner, 'compilation-done', {
        compiler: compiler.name,
        errors: record.errors,
      });
      if (record.errors) {
        compilationRefused(owner, stats.compilation.errors);
        await abort(owner);
        return;
      }
      if (!owner.dev) return;
      // Every configured webpack compiler must settle on this exact revision.
      // Root/definition dependencies cause even an otherwise unused target to
      // participate in source invalidation. No timer approximates a barrier.
      const settled = [...owner.compilers.values()].every(
        (item) =>
          item.done && !item.errors && same(item.revision, owner.revision),
      );
      observeMixed(owner);
      if (settled) {
        try {
          await publish(owner);
          owner.failure = null;
        } catch (error) {
          refused(owner, 'publication', error);
          // A publication failure is a recoverable dev compilation error. A
          // rejected done hook would close Next's multi-compiler watcher.
          record.errors = true;
          stats.compilation.errors.push(error);
          const code = error.code ?? error.diagnostics?.[0]?.code ?? null;
          event(owner, 'publication-error', {
            code,
            diagnostics: error.diagnostics ?? null,
            message: error.message,
          });
          if (['PMS_STALE_REVISION', 'PMS_STALE_PUBLICATION'].includes(code)) {
            for (const target of owner.compilers.keys())
              target.watching?.invalidate();
          }
        }
      }
    }),
  );
  // Not in `done`: webpack arms its watcher and closes its cache after it.
  compiler.hooks.afterDone.tap('PandamStyle', () => settleLater(owner));
  compiler.hooks.failed.tap('PandamStyle', () => {
    record.done = true;
    record.errors = true;
    void enqueue(owner, () => abort(owner)).catch(() => {});
  });
  compiler.hooks.watchClose.tap('PandamStyle', () => {
    owner.compilers.delete(compiler);
    const lastPrimary =
      owner.primaries == null
        ? owner.compilers.size === 0
        : owner.primaries.delete(compiler) && owner.primaries.size === 0;
    if (!lastPrimary || !owner.dev || owner.closeRequested) return;
    owner.closeRequested = true;
    void enqueue(owner, () => close(owner)).catch(() => {});
  });
}

export async function transportSource({
  id,
  kind,
  file,
  source,
  addDependency,
  addContextDependency,
  withSourceMap = false,
  inputMap,
}) {
  const owner = owners.get(id);
  if (owner == null)
    throw unsupported(
      'PandamStyle loader has no service owner. Worker/process transport is unavailable for this configuration.',
    );
  // A layout outside the roots: its text is not read and only gets the import.
  // Without a first valid revision there is no stylesheet yet, and the
  // compilation is refused already.
  if (kind === 'layout')
    return owner.transportDir == null
      ? { code: source, map: inputMap, cacheable: false }
      : { code: source + stylesheetImport(owner), map: inputMap };
  for (const root of owner.roots) addContextDependency(root);
  if (owner.definitionPath != null) addDependency(owner.definitionPath);
  return enqueue(owner, async () => {
    try {
      await refresh(owner);
    } finally {
      for (const input of definitionInputs(owner)) addDependency(input);
    }
    await materialize(owner);
    if (kind !== 'source') {
      const set = await generated(owner);
      const member = set.files.find(
        (item) => item.kind === (kind === 'css' ? 'css' : 'design-module'),
      );
      if (member == null)
        throw new Error('Missing compiler-owned canonical member.');
      if (
        file !==
        path.join(
          owner.transportDir,
          kind === 'css' ? 'styles.css' : 'design.js',
        )
      ) {
        for (const compiler of owner.compilers.keys())
          compiler.watching?.invalidate();
        throw hostError(
          Codes.STALE_REVISION,
          'next.source-revision',
          'The generated webpack resource belongs to another artifact set.',
          { reason: 'artifact-set-replaced', kind },
        );
      }
      event(owner, 'generated-transport', {
        kind,
        sha256: digest(member.content),
      });
      return withSourceMap
        ? {
            code: member.content,
            map:
              member.sourceMap == null
                ? null
                : {
                    ...JSON.parse(member.sourceMap),
                    sources: JSON.parse(member.sourceMap).sources.map((item) =>
                      path.resolve(owner.root, item),
                    ),
                  },
          }
        : member.content;
    }
    const relative = path.relative(owner.root, file).split(path.sep).join('/');
    let artifact = await owner.host.readArtifact(owner.revision, relative);
    if (artifact.sourceDigest !== digest(source)) {
      if (!owner.dev)
        throw hostError(
          Codes.COVERAGE_GAP,
          'next.source-provenance',
          `Next source differs from the validated artifact: ${relative}. Put PandamStyle before other source transforms.`,
          { reason: 'source-transformed', file: relative },
        );
      // A queued webpack module may still contain pre-edit text. It is not
      // evidence for a newer service revision and must never become an overlay.
      const diskSource = fs.readFileSync(file, 'utf8');
      if (digest(diskSource) !== digest(source)) {
        for (const compiler of owner.compilers.keys())
          compiler.watching?.invalidate();
        throw hostError(
          Codes.STALE_REVISION,
          'next.source-revision',
          `The webpack input is superseded on disk: ${relative}.`,
          { reason: 'source-superseded', file: relative },
        );
      }
      const changed = await owner.project.applyChanges({
        baseRevision: owner.revision,
        mode: 'verified-explicit',
        changed: [relative],
        added: [],
        removed: [],
        renamed: [],
        sourceOverlays: [{ file: relative, source }],
      });
      owner.revision = changed.revision;
      await validate(owner);
      artifact = await owner.host.readArtifact(owner.revision, relative);
      for (const compiler of owner.compilers.keys())
        compiler.watching?.invalidate();
    }
    for (const dependency of artifact.dependencies) {
      const absolute = path.resolve(owner.root, dependency);
      if (within(owner.root, absolute)) addDependency(absolute);
    }
    // The definition can import modules that nobody names to webpack. This file
    // has the digest of the whole definition, so a kept cache sees each change.
    addDependency(path.join(owner.transportDir, 'design.js'));
    event(owner, 'transform', {
      file: relative,
      sourceDigest: artifact.sourceDigest,
    });
    const cssImport = isLayout(owner, file) ? stylesheetImport(owner) : '';
    const styled = needsStylesheet(artifact);
    return withSourceMap
      ? {
          code: artifact.javascript + cssImport,
          styled,
          map:
            artifact.sourceMap == null
              ? null
              : {
                  ...JSON.parse(artifact.sourceMap),
                  sources: JSON.parse(artifact.sourceMap).sources.map((item) =>
                    path.resolve(owner.root, item),
                  ),
                },
        }
      : artifact.javascript + cssImport;
  });
}

export async function finishProduction(root) {
  const owner = [...owners.values()].find(
    (value) => value.root === path.resolve(root) && !value.dev,
  );
  if (owner == null)
    throw unsupported(
      'Next production completion has no matching in-process PandamStyle service owner.',
    );
  return enqueue(owner, async () => {
    try {
      assertOpen(owner);
      await owner.watcher.flush();
      const current = await owner.project.current();
      if (!same(current.revision, owner.revision))
        throw hostError(
          Codes.STALE_REVISION,
          'next.production-settlement',
          'A source changed during the Next production build.',
          { reason: 'source-changed' },
        );
      if (
        ![...owner.compilers.values()].every(
          (item) =>
            item.done && !item.errors && same(item.revision, owner.revision),
        )
      ) {
        throw hostError(
          Codes.INVALID_REVISION,
          'next.production-settlement',
          'The Next compilers did not settle on one service revision.',
          { reason: 'compilers-not-settled' },
        );
      }
      await publish(owner);
    } finally {
      await close(owner);
    }
  });
}
