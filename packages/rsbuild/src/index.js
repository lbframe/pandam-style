/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Codes, PmsError, createProjectSession } from '@pandamstyle/compiler';
import {
  createDefinitionLoader,
  createHostBridge,
  sourceFormatRefusal,
  watchPackages,
} from '@pandamstyle/compiler/host';

const NAME = 'pandamstyle-rsbuild';
// Shared with `./project.js`, which this module does not load.
const PROJECT = Symbol.for('pandamstyle.project');
const SOURCE = /\.(?:[cm]?js|jsx|ts|tsx)$/;
const OTHER_FORMAT = /\.(?:vue|svelte|astro|mdx|[cm]ts)$/i;
const WATCH_GLOB = /[*?{}[\]()!+|]/;
const digest = (text) => createHash('sha256').update(text).digest('hex');
const member = (set, kind) => set.files.find((file) => file.kind === kind);
const sameRevision = (a, b) =>
  a &&
  b &&
  a.projectId === b.projectId &&
  a.sessionId === b.sessionId &&
  a.revisionId === b.revisionId;

function canonical(file) {
  const absolute = path.resolve(file);
  try {
    return fs.realpathSync.native(absolute);
  } catch {
    return absolute;
  }
}

// CE-01.2 (AC3): the canonical stylesheet must reach the page with the
// declarations the compiler emitted. Rsbuild's `.css` rule runs
// `builtin:lightningcss-loader` (and PostCSS when configured), and its CSS
// minimizer runs Lightning CSS, both with the application's browserslist,
// which can drop or add prefixes: that would let a host redefine targets.
//   - The stylesheet gets its own `oneOf` branch, a copy of the rule's main
//     branch without those loaders, so extraction and CSS loading stay
//     Rsbuild's.
//   - A CSS asset that carries it is marked `minimized` before the minimizer
//     stage, so Lightning CSS does not rewrite it. The asset stays where it
//     was (frameworks such as TanStack Start link CSS per JS chunk); other
//     CSS in that asset keeps its loader transforms but is not minified.
// This holds whatever `output.overrideBrowserslist` says.
const TARGET_TRANSFORM_LOADER =
  /(?:^builtin:lightningcss-loader$|[\\/]postcss-loader[\\/])/;

function loaderOf(use) {
  return typeof use === 'string' ? use : (use?.loader ?? '');
}

/** A `oneOf` branch for the stylesheet: the main `.css` branch, minus loaders. */
function excludeFromTargetLoaders(config, cssFile) {
  for (const rule of config.module?.rules ?? []) {
    if (
      rule == null ||
      !Array.isArray(rule.oneOf) ||
      !(rule.test instanceof RegExp) ||
      !rule.test.test('styles.css')
    )
      continue;
    const main = rule.oneOf.find(
      (branch) =>
        branch.resourceQuery == null &&
        branch.with == null &&
        Array.isArray(branch.use) &&
        branch.use.some((use) => TARGET_TRANSFORM_LOADER.test(loaderOf(use))),
    );
    if (main == null) continue;
    // Right before the main branch: the `?url`, `?inline`, `?raw` and
    // `with { type }` branches that precede it keep matching first.
    rule.oneOf.splice(rule.oneOf.indexOf(main), 0, {
      ...main,
      resource: (file) => canonical(file) === cssFile,
      use: main.use.filter(
        (use) => !TARGET_TRANSFORM_LOADER.test(loaderOf(use)),
      ),
    });
  }
}

/** Marks every CSS asset of a chunk holding the stylesheet as minimized. */
function markStylesheetAssetsMinimized(compilation, cssFile) {
  for (const chunk of compilation.chunks) {
    const holds = compilation.chunkGraph
      .getChunkModules(chunk)
      .some((module) => {
        const name =
          typeof module?.nameForCondition === 'function'
            ? module.nameForCondition()
            : module?.resource;
        return (
          typeof name === 'string' && canonical(name.split('?')[0]) === cssFile
        );
      });
    if (!holds) continue;
    for (const file of chunk.files) {
      if (!file.endsWith('.css') || compilation.getAsset(file) == null)
        continue;
      compilation.updateAsset(
        file,
        (source) => source,
        (info) => ({
          ...info,
          minimized: true,
        }),
      );
    }
  }
}

function inside(root, file) {
  const relative = path.relative(root, file);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

function generatedWatchPaths(output) {
  const prefix = path.join(path.dirname(output), `.${path.basename(output)}`);
  const state = `${prefix}.pms-state.json`;
  const pending = `${prefix}.pms-state.pending.json`;
  return [
    output,
    `${prefix}.pms-staging`,
    `${prefix}.pms-backup`,
    `${prefix}.pms-audit`,
    `${prefix}.pms-source`,
    state,
    `${state}.tmp`,
    pending,
    `${pending}.tmp`,
  ];
}

function ignoreGeneratedWatchPaths(config, root, generatedPaths, isGenerated) {
  const existing = config.watchOptions?.ignored;
  config.watchOptions ??= {};
  if (typeof existing === 'function' || existing instanceof RegExp) {
    config.watchOptions.ignored = (entry) => {
      const absolute = path.resolve(root, entry);
      const resolved = canonical(absolute);
      if (isGenerated(absolute) || isGenerated(resolved)) return true;
      if (typeof existing === 'function') return existing(entry);
      existing.lastIndex = 0;
      return existing.test(resolved.split(path.sep).join('/'));
    };
    return;
  }
  const patterns =
    existing == null ? [] : Array.isArray(existing) ? existing : [existing];
  // Watchpack interprets strings as globs. Keep caller globs intact and
  // encode metacharacters in the compiler's literal filesystem paths.
  const literals = generatedPaths.map((entry) =>
    entry
      .split(path.sep)
      .join('/')
      .replace(/[*?[\]{}]/g, (char) => `\\x${char.charCodeAt(0).toString(16)}`),
  );
  config.watchOptions.ignored = [...patterns, ...literals];
}

function fail(code, message, context = {}) {
  return new PmsError([
    {
      code,
      severity: 'error',
      phase: 'rsbuild',
      rule: 'rsbuild.host-contract',
      message,
      context,
      source: null,
      location: null,
      autofix: null,
    },
  ]);
}

const STALE = ['PMS_STALE_REVISION', 'PMS_STALE_PUBLICATION'];

/** The code of a failure, without the text or the path of a system error. */
function publicCode(error) {
  const code = error?.diagnostics?.[0]?.code ?? error?.code;
  return typeof code === 'string' && /^PMS_[A-Z_]+$/.test(code) ? code : null;
}

const BUILD_GRANTS = ['consult', 'materialize-audit'];
const DEV_GRANTS = [
  ...BUILD_GRANTS,
  'simulate',
  'mutate-sources',
  'extend-design-system',
  'run-checks',
];
const AGENT_OPTIONS = ['grants', 'checks', 'onCheckEvidence'];
// A declared check reads the accepted publication of the current revision only.
const CHECK_SNAPSHOTS = { maxSnapshots: 2, maxPins: 1 };
// How long an applied edit waits for the compilation of its own write.
const APPLY_SETTLE_MS = 30_000;

function agentGrants(agent) {
  if (agent === false) return null;
  if (agent === undefined) return ['consult'];
  const grants = agent?.grants;
  if (
    typeof agent !== 'object' ||
    agent === null ||
    Reflect.ownKeys(agent).some((key) => !AGENT_OPTIONS.includes(key)) ||
    !Array.isArray(grants) ||
    !grants.includes('consult') ||
    [...grants].some((grant) => !DEV_GRANTS.includes(grant)) ||
    (grants.includes('mutate-sources') && !grants.includes('simulate')) ||
    (grants.includes('extend-design-system') &&
      !grants.includes('mutate-sources')) ||
    !['undefined', 'function'].includes(typeof agent.onCheckEvidence)
  ) {
    throw fail(
      Codes.UNSUPPORTED_FEATURE,
      'Rsbuild agent must be false or specify grants containing consult and optionally materialize-audit, simulate, mutate-sources with simulate, extend-design-system with both, or run-checks, and optionally checks and an onCheckEvidence function.',
    );
  }
  return [...new Set(grants)];
}

function agentWatchRoots(api, root, definitionFile, distPaths) {
  const { configFile, configFileDependencies } = api.context;
  const { dev, server } = api.getNormalizedConfig();
  const directories = [
    ...distPaths,
    ...server.publicDir.map(({ name }) => path.resolve(root, name)),
    ...[definitionFile, configFile, ...configFileDependencies]
      .filter(Boolean)
      .map((file) => path.dirname(path.resolve(root, file))),
  ];
  // Rsbuild also puts loaded env files into dev.watchFiles as restart paths.
  for (const { paths, options } of [dev.watchFiles ?? []].flat()) {
    for (const entry of [paths].flat()) {
      const glob = entry.search(WATCH_GLOB);
      if (glob !== -1) {
        const prefix = entry.slice(0, glob);
        directories.push(
          path.resolve(root, prefix.slice(0, prefix.lastIndexOf('/') + 1)),
        );
        continue;
      }
      const absolute = path.resolve(options?.cwd ?? process.cwd(), entry);
      const directory = fs
        .statSync(absolute, { throwIfNoEntry: false })
        ?.isDirectory();
      directories.push(directory ? absolute : path.dirname(absolute));
    }
  }
  return directories;
}

/**
 * One public Project Service; all other state is host transport/lifecycle.
 *
 * @param {import('../types/index.d.ts').PandamStyleRsbuildOptions} [options]
 */
export function pandamstyle(options = {}) {
  if (options.publicationMode === 'semantic-dev') {
    throw fail(
      Codes.UNSUPPORTED_FEATURE,
      'semantic-dev is available only for qualified Next Turbopack development.',
    );
  }
  if (options.acceptedSnapshotRetention != null) {
    throw fail(
      Codes.UNSUPPORTED_FEATURE,
      'Rsbuild uses current revision reads and does not enable accepted snapshot retention.',
    );
  }
  const input = { ...options };
  const grants = agentGrants(input.agent);
  const { checks, onCheckEvidence } = input.agent || {};
  delete input.agent;
  const projectInput = { ...input };
  delete projectInput.passthroughUncovered;
  /** What the options say of a session, for this host and `readProjects`. */
  const sessionConfig = (rootDir) => ({
    ...projectInput,
    rootDir,
    outDir: input.outDir ?? '.pandamstyle',
    designSystemFile: input.designSystemFile ?? 'design.pandamstyle.js',
  });
  return {
    name: NAME,
    [PROJECT]: sessionConfig,
    // Pre-loaders run right to left. Register after the framework so the
    // PandamStyle pre-loader sees original source before framework wrappers.
    enforce: 'post',
    async setup(api) {
      const root = canonical(api.context.rootPath);
      const output = canonical(
        path.resolve(root, input.outDir ?? '.pandamstyle'),
      );
      const generatedPaths = generatedWatchPaths(output);
      const isGenerated = (file) =>
        generatedPaths.some((entry) => inside(entry, file));
      const designFile = path.join(
        output,
        input.designSystemFile ?? 'design.pandamstyle.js',
      );
      const cssFile = path.join(output, 'styles.css');
      // The fonts and images of the design system, beside the stylesheet.
      const assetDirectory = path.join(output, 'assets');
      const isAsset = (file) =>
        path.dirname(canonical(file)) === assetDirectory;
      const definitionFile =
        typeof input.definition === 'string'
          ? canonical(path.resolve(root, input.definition))
          : null;
      const roots = (input.roots ?? []).map((file) =>
        canonical(path.resolve(root, file)),
      );
      const passthroughUncovered = input.passthroughUncovered === true;
      if (
        !roots.length ||
        roots.some((file) => !inside(root, file) || inside(output, file))
      ) {
        throw fail(
          Codes.UNSUPPORTED_FEATURE,
          'Explicit source roots must stay inside Rsbuild root and outside generated output.',
        );
      }
      let definitionBytes = null;
      // The files that make the definition: its modules (#564), and the ones of
      // its packages (CE-10.3).
      const definitionLoader =
        definitionFile === null ? null : createDefinitionLoader(definitionFile);
      // One build has the modules as they are. Node keeps them for the next ones.
      let followsEdits = api.context.action === 'dev';
      // Why no revision has the definition as it is on the disk.
      let definitionRefusal = null;
      let packageFiles = [];
      let packageWatcher = null;
      const packagesMoved = () =>
        definitionLoader?.moved(packageFiles) === true;
      // An earlier server can have died while it replaced this file for
      // extend.apply.
      async function readDefinition() {
        try {
          return await fsp.readFile(definitionFile, 'utf8');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          const { restoreInterruptedSource } = await import(
            '@pandamstyle/compiler/agent'
          );
          await restoreInterruptedSource({ rootDir: root, outDir: output });
          return fsp.readFile(definitionFile, 'utf8');
        }
      }
      async function loadDefinition(bytes) {
        if (definitionFile === null) return input.definition;
        bytes ??= await readDefinition();
        const url = pathToFileURL(definitionFile);
        url.searchParams.set('pms', digest(bytes));
        const loaded = await import(url.href);
        let value = loaded.default ?? loaded;
        if (typeof value === 'function') value = await value();
        definitionBytes = bytes;
        return definitionLoader.fresh(value);
      }
      // The definition when it is not the one of the last load.
      async function movedDefinition() {
        if (definitionFile === null) return undefined;
        if (followsEdits) return definitionLoader.update(packageFiles);
        const bytes = await fsp.readFile(definitionFile, 'utf8');
        return bytes !== definitionBytes || packagesMoved()
          ? loadDefinition(bytes)
          : undefined;
      }
      // An interrupted replacement is put back before the first load.
      if (followsEdits && definitionFile !== null) await readDefinition();
      const definition =
        followsEdits && definitionFile !== null
          ? await movedDefinition()
          : await loadDefinition();
      if (!definition || typeof definition !== 'object') {
        throw fail(
          Codes.UNSUPPORTED_FEATURE,
          'A design-system definition is required.',
        );
      }
      let declaredChecks = null;
      if (checks !== undefined) {
        const { declareApplicationChecks } = await import(
          '@pandamstyle/compiler/agent'
        );
        try {
          declaredChecks = declareApplicationChecks(checks);
        } catch (error) {
          throw fail(Codes.UNSUPPORTED_FEATURE, error.message);
        }
      }
      // Builds never start a check: only a development server does.
      const servesChecks =
        declaredChecks != null &&
        api.context.action === 'dev' &&
        grants.includes('run-checks');
      const createSession = (definition) =>
        createProjectSession({
          ...sessionConfig(root),
          definition,
          outDir: output,
          ...(definitionFile === null ? {} : { definitionFile }),
          ...(servesChecks
            ? { acceptedSnapshotRetention: CHECK_SNAPSHOTS }
            : {}),
        });
      let project = createSession(definition);
      let host = createHostBridge(project);
      let revision = null;
      let round = null;
      let lastSet = null;
      let compilers = [];
      const distPaths = new Set();
      let devEnvironments = null;
      const watchers = [];
      const pendingFiles = new Set();
      let pendingDiscovery = false;
      let watchTimer = null;
      // A notice of the plugin waits for the timer, for every compiler.
      let announced = false;
      // The digest of each file when a revision took its change, null for a
      // deletion. Rspack can report the same change again, to one compiler too.
      const takenFiles = new Map();
      let reloadTimer = null;
      const compilationRounds = new WeakMap();
      const compilationFiles = new WeakMap();
      const environmentRounds = new Map();
      // The files of the rounds that are newer than the last compilation of an
      // environment. Its own watcher may not have told it of them.
      const missedFiles = new Map();
      let state = 'pending';
      let commitPromise = null;
      let ownerBridge = null;
      let closeRequested = false;
      const isClosing = () =>
        closeRequested || state === 'closing' || state === 'closed';
      const assertOpen = () => {
        if (isClosing())
          throw fail(Codes.SESSION_CLOSED, 'The Rsbuild project is closed.');
      };
      let queue = Promise.resolve();
      let closePromise = null;
      // The source digest of each module that a compiler holds, by environment:
      // what its last finished module graph has, whether that round was
      // published or not. A bundler reuses a module without asking again.
      // These are exact observations for settlement authentication, not a
      // coverage graph, semantic cache or reuse decision.
      const heldInputs = new Map();
      const transformedInputs = new Map();
      const observedFiles = new Set();
      // The repair.apply requests that wait for the compilation of their write.
      const applying = new Set();
      const watchedObservedFiles = new Set();
      const sourceFileRootsByDirectory = new Map();
      const sourceDirectoryWatchers = new Map();
      let watchObservedFile = null;
      // The files that the definition names, missing ones too.
      let resourcePaths = [];
      const watchedResourceDirectories = new Set();
      let watchResourceFiles = null;
      // A refused revision can have lost the file whose return corrects it, such
      // as the link to a package. So each of them stays until a revision passes.
      const followResourceFiles = async ({ passed = false } = {}) => {
        const watched = await host.resourceFiles();
        resourcePaths = watched.files;
        packageFiles = [
          ...new Set([
            ...(passed ? [] : packageFiles),
            ...watched.packageFiles,
          ]),
        ];
        watchResourceFiles?.();
        packageWatcher?.follow(packageFiles);
      };
      // Rspack watches them, missing ones too. In `node_modules` it can miss
      // another version, which has the same time, and also a package that a
      // rename replaced, with a new time. A refused load has its own list: one
      // of them has the correction.
      const definitionParts = () => [
        ...(definitionLoader?.files() ?? []),
        ...packageFiles,
      ];
      const emit = (kind, detail = {}) => {
        try {
          input.onEvent?.(Object.freeze({ kind, revision, ...detail }));
        } catch {
          /* observation callbacks have no authority */
        }
      };
      // What the development host refused, for `session.status`. A publication
      // answers for a refused compilation. Only a sent reload answers for a
      // reload that was not.
      let compilationFailure = null;
      let reloadFailure = null;
      // A supersession that a newer compilation can still settle. It becomes a
      // failure only when that compilation dies.
      let supersession = null;
      // A newer compilation that the watcher announced or that has started.
      let awaited = false;
      const failureRecord = (reason, causeCode) =>
        Object.freeze({
          code: Codes.WATCHER_UNAVAILABLE,
          rule: 'rsbuild.compilation',
          reason,
          causeCode,
        });
      const isSuperseded = (failure) =>
        failure?.reason === 'superseded-host-compilation' ||
        STALE.includes(failure?.causeCode);
      const compilationRefused = (reason, causeCode = null) => {
        if (api.context.action !== 'dev' || isClosing()) return;
        const failure = failureRecord(reason, causeCode);
        if (awaited && isSuperseded(failure)) supersession = failure;
        // A newer state says nothing about the one that failed before it.
        else if (isSuperseded(failure)) compilationFailure ??= failure;
        else compilationFailure = failure;
      };
      const compilationEnded = () => {
        supersession = null;
        awaited = pendingFiles.size > 0 || pendingDiscovery;
      };
      const compilationDied = (error) => {
        awaited = false;
        compilationFailure ??= supersession;
        supersession = null;
        if (compilationFailure === null)
          compilationRefused('host-compilation', publicCode(error));
      };
      // The last compilation that it started has an older revision than the one
      // of the host. One that runs settles again when it ends.
      const isLate = (compiler) =>
        round !== null &&
        !compiler.watching?.running &&
        !sameRevision(
          environmentRounds.get(compiler.name)?.revision,
          round.revision,
        );
      // Without the files that it missed, Rspack uses its old modules again.
      const takeMissed = ({ name, inputFileSystem }) => {
        const changed = new Set();
        const removed = new Set();
        for (const file of missedFiles.get(name) ?? []) {
          inputFileSystem?.purge?.(file);
          (fs.existsSync(file) ? changed : removed).add(file);
        }
        return { changed, removed };
      };
      const startCompiler = (compiler) => {
        const { watching } = compiler;
        // Rspack starts one compiler that is asked while it runs again, before
        // `done`. One of several it ends first: Rsbuild then prints the error of
        // a compilation that a newer one replaces (#627). So this asks as Rspack
        // does for one compiler, and `compile` takes the missed files. `blocked`
        // stays from an earlier wait, and `isBlocked()` has the present.
        if (compilers.length > 1 && watching?.running) {
          compiler.hooks.invalid.call(null, Date.now());
          watching.blocked = false;
          watching.invalid = true;
          return;
        }
        if (!missedFiles.get(compiler.name)?.size) {
          watching?.invalidate();
          return;
        }
        const { changed, removed } = takeMissed(compiler);
        watching?.invalidateWithChangesAndRemovals(changed, removed);
      };
      // Rspack can tell one compiler alone of a change. After a mixed refusal,
      // only the late one starts again, when no notice came for a moment. It
      // takes the current revision, and only a new change opens another one: so
      // it is not late a second time, and this ends.
      //
      // Rspack watches too, and has most often begun before this timer. Another
      // compilation of the same bytes has another hash, for which the client of
      // Rsbuild loads the page again (#604). So a notice starts the compilers
      // only for a change that no revision has. One of a revision that is being
      // compiled waits for its end, and starts them when that is a failure.
      const startCompilers = () => {
        clearTimeout(watchTimer);
        watchTimer = setTimeout(() => {
          void enqueue(async () => {
            const isTold = announced;
            announced = false;
            let every = isTold && (await hasNews());
            if (isTold && !every && !round.isEnded) {
              announced = compilers.some(({ watching }) => watching?.running);
              every = !announced;
            }
            if (!every && !announced) awaited = false;
            for (const item of compilers)
              if (every || isLate(item)) startCompiler(item);
          }).catch(() => {});
        }, 50);
      };
      const enqueue = (operation) => {
        const result = queue.then(() => {
          assertOpen();
          return operation();
        });
        queue = result.catch(() => {});
        return result;
      };
      // Rspack keeps only the text of what a transform or an asset hook throws:
      // the round keeps the code.
      const inRound = (item, operation) =>
        enqueue(operation).catch((error) => {
          const target =
            compilationRounds.get(item) ??
            environmentRounds.get(item.environment?.name);
          if (target)
            target.refusal ??= {
              reason: 'host-compilation',
              causeCode: publicCode(error),
            };
          // The session did not take what changed since the refusal.
          throw definitionRefusal ?? error;
        });
      const fileDigest = (file) => fsp.readFile(file).then(digest, () => null);
      // Whether an announced file is not the one of the last revision. Only these
      // ones stay pending. It runs in the queue.
      const hasPending = async () => {
        for (const file of [...pendingFiles]) {
          // Before the read: a notice that comes during it puts the file back.
          pendingFiles.delete(file);
          if (
            !takenFiles.has(file) ||
            takenFiles.get(file) !== (await fileDigest(file))
          )
            pendingFiles.add(file);
        }
        return pendingDiscovery || pendingFiles.size > 0;
      };
      /** Whether the disk has a change that the last revision does not have. */
      const hasNews = async () =>
        round === null ||
        definitionRefusal !== null ||
        (await hasPending()) ||
        packagesMoved() ||
        // What cannot be read is left to the next revision.
        host.resourceFiles().then(
          ({ changed }) => changed,
          () => true,
        );
      // The client of Rsbuild loads its page when a compilation without an error
      // has another hash than the page, and Rspack gives a new hash to each one,
      // also for the same bytes. It does so before the plugin is told, and no
      // option stops it alone. So the plugin asks for a load only when that
      // client does not: when the server alone was compiled again.
      let pageHash = null;
      // The pages that connected since the last load of all of them, and how many
      // it took away. With a server, a page that still loads can have the
      // document of the last edit and the scripts of this one. Nothing else
      // loads it again, so the plugin does, and one load can be too many.
      let connectedPages = 0;
      let leavingPages = 0;
      let isFollowingPages = false;
      const pagesLeave = () => {
        leavingPages = connectedPages;
        connectedPages = 0;
      };
      /** Whether this compilation makes the client of Rsbuild load each page. */
      const clientLoads = (stats, environments) => {
        const web = Object.values(environments ?? {}).find(
          ({ config }) => config.output.target === 'web',
        );
        if (!web || web.config.dev.hmr || !devEnvironments) return false;
        if (!isFollowingPages) {
          isFollowingPages = true;
          devEnvironments[web.name].hot.onConnect(() => {
            connectedPages += 1;
          });
        }
        const results = stats?.stats ?? (stats ? [stats] : []);
        const hash = results.find(
          ({ compilation }) => compilation.compiler.name === web.name,
        )?.hash;
        if (
          hash === undefined ||
          hash === pageHash ||
          results.some((item) => item.hasErrors())
        )
          return false;
        pageHash = hash;
        const areLoading = connectedPages < leavingPages;
        pagesLeave();
        return compilers.length === 1 || !areLoading;
      };
      const relative = (file) =>
        path.relative(root, file).split(path.sep).join('/');
      const isLocal = (file) =>
        inside(root, file) &&
        !inside(output, file) &&
        !file.split(path.sep).includes('node_modules') &&
        SOURCE.test(file);
      const covered = (file) =>
        isLocal(file) && roots.some((entry) => inside(entry, file));
      const isRootDirectory = (file) =>
        roots.some((entry) => inside(file, entry));
      const watchesBuild = () => followsEdits && api.context.action !== 'dev';
      const addSourceRootDependency = (compilation, sourceRoot) => {
        let directory = false;
        try {
          directory = fs.statSync(sourceRoot).isDirectory();
        } catch {
          // A missing exact root is still watched through its parent directory.
        }
        if (directory) compilation.contextDependencies.add(sourceRoot);
        else {
          compilation.fileDependencies.add(sourceRoot);
          compilation.contextDependencies.add(path.dirname(sourceRoot));
        }
      };
      const addTransformRootDependency = (context, sourceRoot) => {
        let directory = false;
        try {
          directory = fs.statSync(sourceRoot).isDirectory();
        } catch {
          // A missing exact root is still watched through its parent directory.
        }
        if (directory) context.addContextDependency(sourceRoot);
        else {
          context.addDependency(sourceRoot);
          context.addContextDependency(path.dirname(sourceRoot));
        }
      };

      // The class of a resource follows the bytes of its file, as its URL does.
      const definitionInputs = () => [
        ...(definitionFile ? [definitionFile] : []),
        ...resourcePaths,
        ...definitionParts(),
      ];
      const addDefinitionDependencies = (context) => {
        for (const file of definitionInputs()) context.addDependency(file);
      };

      async function abort() {
        if (round?.ticket) await host.abortPrepared(round.ticket);
        if (round) round.ticket = null;
      }
      // The host step of repair.apply and extend.apply. The file is pending before the queue is
      // free, so the first compilation after the write takes its revision. A
      // later watcher event then finds the bytes that this revision has.
      async function applySources(write) {
        await commitPromise;
        const request = { files: [], round: null, settle: null };
        const outcome = new Promise((resolve) => {
          request.settle = (publication, generationId = null) => {
            applying.delete(request);
            clearTimeout(request.timer);
            resolve({
              revision: request.round?.revision ?? null,
              ok: request.round?.validation.ok ?? null,
              publication,
              generationId,
            });
          };
        });
        await enqueue(async () => {
          request.files = (await write()).files;
          if (request.files.length === 0) return;
          applying.add(request);
          request.timer = setTimeout(
            () => request.settle('not-observed'),
            APPLY_SETTLE_MS,
          );
          // The next compilation compares the bytes of the definition itself,
          // which is a source too only when a source root holds it.
          for (const file of request.files) {
            const absolute = path.resolve(root, file);
            if (absolute !== definitionFile || covered(absolute))
              pendingFiles.add(absolute);
          }
          for (const item of compilers) startCompiler(item);
        });
        return request.files.length === 0 ? null : outcome;
      }
      // Gives each request the round of its write. A later round ends the ones
      // that still wait: their own compilation will not publish any more.
      function applyStarted() {
        for (const request of [...applying]) {
          if (request.round === round) continue;
          if (request.round) {
            request.settle('not-observed');
            continue;
          }
          request.round = round;
          if (!round.validation.ok) request.settle('not-published');
        }
      }
      function applySettled(target, publication, generationId) {
        for (const request of [...applying])
          if (request.round && request.round === target)
            request.settle(publication, generationId);
      }
      function bridgeWarning(detail) {
        api.logger.warn(
          JSON.stringify({ pandamstyle: 'agent-bridge', ...detail }),
        );
      }
      async function release() {
        state = 'closing';
        try {
          try {
            await ownerBridge?.close();
          } catch {
            bridgeWarning({ closed: false, reason: 'bridge-close-fault' });
          }
        } finally {
          ownerBridge = null;
          clearTimeout(watchTimer);
          clearTimeout(reloadTimer);
          for (const request of [...applying]) request.settle('not-observed');
          try {
            for (const watcher of watchers.splice(0)) watcher.close();
            packageWatcher?.close();
            await queue;
            await abort();
          } finally {
            try {
              await project.close();
            } finally {
              state = 'closed';
              heldInputs.clear();
              transformedInputs.clear();
              devEnvironments = null;
              observedFiles.clear();
              watchedObservedFiles.clear();
              watchedResourceDirectories.clear();
              sourceFileRootsByDirectory.clear();
              sourceDirectoryWatchers.clear();
              emit('closed');
              lastSet = null;
              round = null;
            }
          }
        }
      }
      function close() {
        closeRequested = true;
        // A start that still waits for the session ends too.
        sessionEnded?.(
          fail(Codes.SESSION_CLOSED, 'The Rsbuild project is closed.'),
        );
        return (closePromise ??= (async () => {
          // A failed/interrupted commit releases its own resources. Waiting
          // here keeps the lease alive until a bridge start in flight settles.
          await commitPromise?.catch(() => {});
          if (state !== 'closed') await release();
        })());
      }
      async function startAgentBridge() {
        if (!grants) return;
        let result;
        try {
          const watchRoots = agentWatchRoots(
            api,
            root,
            definitionFile,
            distPaths,
          );
          const { startOwnerBridge } = await import(
            '@pandamstyle/compiler/agent'
          );
          if (isClosing()) return;
          result = await startOwnerBridge({
            session: project,
            host: 'rsbuild',
            grants:
              api.context.action === 'dev'
                ? grants
                : grants.filter((grant) => BUILD_GRANTS.includes(grant)),
            watchRoots,
            hostFailure: () => compilationFailure ?? reloadFailure,
            ...(api.context.action === 'dev' &&
            grants.includes('mutate-sources')
              ? { applySources }
              : {}),
            ...(api.context.action === 'dev' &&
            definitionFile &&
            grants.includes('extend-design-system')
              ? { definitionFile }
              : {}),
            ...(servesChecks
              ? { checks: declaredChecks, onCheckEvidence }
              : {}),
          });
        } catch {
          bridgeWarning({ started: false, reason: 'bridge-fault' });
          return;
        }
        if (result.started) {
          ownerBridge = result;
          if (result.sourceRecovery != null)
            api.logger.warn(
              JSON.stringify({
                pandamstyle: 'agent-repair',
                recovered: result.sourceRecovery,
              }),
            );
        } else bridgeWarning({ started: false, reason: result.reason });
      }
      // The first compilation opens the session. Rsbuild only logs its error, so
      // the start of a server waits for the session, and ends with that error.
      let sessionEnded;
      let sessionOpened;
      api.onAfterCreateCompiler(() => {
        sessionOpened = new Promise((resolve) => (sessionEnded = resolve));
      });
      api.onAfterStartDevServer(async () => {
        // Nothing to wait for with `runCompile: false`.
        const error = await sessionOpened;
        if (error) throw error;
      });
      async function commit(watches) {
        assertOpen();
        if (commitPromise) return commitPromise;
        state = 'committing';
        commitPromise = (async () => {
          try {
            followsEdits ||= watches;
            const currentDefinition = await movedDefinition();
            assertOpen();
            if (currentDefinition !== undefined) {
              await project.close();
              assertOpen();
              project = createSession(currentDefinition);
              host = createHostBridge(project);
            }
            revision = (await project.initialize()).revision;
            assertOpen();
            const validation = await project.validate(revision);
            assertOpen();
            if (validation.ok) {
              lastSet = await host.readGeneratedArtifacts(revision);
              assertOpen();
            }
            openWatchers();
            await followResourceFiles();
            assertOpen();
            sessionEnded();
            await startAgentBridge();
            assertOpen();
            state = 'committed';
          } catch (error) {
            await release();
            sessionEnded(error);
            throw error;
          }
        })();
        return commitPromise;
      }

      async function begin() {
        await commitPromise;
        assertOpen();
        if (state !== 'committed')
          throw fail(
            Codes.UNSUPPORTED_FEATURE,
            'The Rsbuild project has not started.',
          );
        return enqueue(async () => {
          const started = performance.now();
          const current = await project.current();
          const changed = new Set(pendingFiles);
          pendingFiles.clear();
          // A watch build has no watcher of its own. Of a file that no module of
          // the last build has, as after a refusal, Rspack names the directory.
          const discover =
            pendingDiscovery ||
            (watchesBuild() &&
              compilers.some(({ modifiedFiles = [], removedFiles = [] }) =>
                [...modifiedFiles, ...removedFiles].some(isRootDirectory),
              ));
          pendingDiscovery = false;
          const removed = new Set();
          const isNew = async (file) =>
            covered(file) &&
            (!takenFiles.has(file) ||
              takenFiles.get(file) !== (await fileDigest(file)));
          for (const compiler of compilers) {
            for (const file of compiler.modifiedFiles ?? []) {
              const normalized = canonical(file);
              if (await isNew(normalized)) changed.add(normalized);
            }
            for (const file of compiler.removedFiles ?? []) {
              const normalized = canonical(file);
              if (await isNew(normalized)) removed.add(normalized);
            }
          }
          const refuseDefinition = (error) => {
            definitionRefusal = error;
            // The correction takes the files that changed until then.
            for (const file of [...changed, ...removed]) pendingFiles.add(file);
            pendingDiscovery ||= discover;
            throw error;
          };
          const nextDefinition =
            await movedDefinition().catch(refuseDefinition);
          definitionRefusal = null;
          // Before they are compared: an edit from here on is not a taken one.
          const taken = [];
          for (const file of new Set([...changed, ...removed]))
            taken.push([file, await fileDigest(file)]);
          const added = [];
          const actualChanged = [];
          for (const file of changed) {
            if (!fs.existsSync(file)) {
              removed.add(file);
              continue;
            }
            // The service decides whether a source artifact exists. The host
            // supplies add/change evidence without maintaining a second graph.
            try {
              const artifact = await host.readArtifact(
                current.revision,
                relative(file),
              );
              if (artifact.sourceDigest !== digest(await fsp.readFile(file)))
                actualChanged.push(relative(file));
            } catch {
              (observedFiles.has(file) ? actualChanged : added).push(
                relative(file),
              );
            }
          }
          // No revision holds the bytes that a font or an image has now.
          const resourcesChanged = (await host.resourceFiles()).changed;
          let accepted = null;
          if (
            actualChanged.length ||
            added.length ||
            removed.size ||
            nextDefinition !== undefined ||
            resourcesChanged ||
            discover ||
            !round
          ) {
            await abort();
            accepted = await project
              .applyChanges({
                baseRevision: current.revision,
                mode:
                  round && !discover ? 'verified-explicit' : 'full-discovery',
                forceFullDiscovery: !round || discover,
                changed: actualChanged,
                added,
                removed: [...removed].map(relative),
                renamed: [],
                ...(nextDefinition === undefined
                  ? {}
                  : { definition: nextDefinition }),
              })
              .catch((error) => {
                if (nextDefinition === undefined) throw error;
                definitionLoader?.refused(error);
                return refuseDefinition(error);
              });
            revision = accepted.revision;
            // A discovery takes more files than the ones that were reported.
            if (discover) takenFiles.clear();
            await followResourceFiles();
            for (const file of removed) {
              observedFiles.delete(file);
            }
          } else revision = current.revision;
          for (const [file, sourceDigest] of taken)
            takenFiles.set(file, sourceDigest);
          if (sameRevision(round?.revision, revision)) {
            applyStarted();
            return;
          }
          await abort();
          // Each module of the application depends on the definition.
          const missed = [...changed, ...removed];
          if (nextDefinition !== undefined || resourcesChanged)
            missed.push(...definitionInputs());
          for (const { name } of compilers)
            missedFiles.set(
              name,
              new Set([...(missedFiles.get(name) ?? []), ...missed]),
            );
          const validation = await project.validate(revision);
          if (validation.ok) await followResourceFiles({ passed: true });
          const diagnostics = await project.agentResult(revision);
          const set = validation.ok
            ? await host.readGeneratedArtifacts(revision)
            : null;
          round = {
            revision,
            set,
            validation,
            diagnostics,
            ticket: null,
            started,
            changed: [...changed].map(relative),
            removed: [...removed].map(relative),
            definitionBytes,
            definitionChanged: nextDefinition !== undefined,
            reloadSent: false,
            // The client of Rsbuild loads the pages of this revision.
            isLoaded: false,
            // Published, or refused by the compiler.
            isEnded: false,
            refusal: null,
          };
          applyStarted();
          emit('revision', {
            diagnostics,
            counters: validation.counters ?? accepted?.counters ?? {},
            hostMs: performance.now() - started,
            fullFallback: validation.fullFallback === true,
            fullFallbackReason:
              validation.fullFallbackReason ??
              accepted?.fullFallbackReason ??
              null,
            invalidatedModules: round.changed,
            removed: round.removed,
          });
        });
      }

      async function authenticate(target, activeFiles) {
        if (!target?.validation.ok)
          throw new PmsError(target?.diagnostics?.diagnostics ?? []);
        const current = await project.current();
        if (!sameRevision(target.revision, current.revision)) {
          throw fail(
            Codes.STALE_REVISION,
            'The compilation revision was superseded.',
          );
        }
        // Authenticate persisted inputs too: a bundler may reuse a module.
        for (const [file, exactDigest] of activeFiles) {
          if (target.removed.includes(relative(file))) continue;
          const artifact = await host.readArtifact(
            target.revision,
            relative(file),
          );
          if (
            artifact.sourceDigest !== exactDigest ||
            digest(await fsp.readFile(file)) !== exactDigest
          ) {
            throw fail(
              Codes.STALE_REVISION,
              'A loaded source changed during compilation or a reused module is stale.',
              { file: relative(file) },
            );
          }
        }
        if (
          definitionRefusal !== null ||
          (definitionFile &&
            !followsEdits &&
            (await fsp.readFile(definitionFile, 'utf8')) !==
              target.definitionBytes)
        ) {
          throw fail(
            Codes.STALE_REVISION,
            'The design system changed during compilation.',
          );
        }
        if ((await host.resourceFiles()).changed || packagesMoved())
          throw fail(
            Codes.STALE_REVISION,
            'A module, a font, an image or a package of the design system changed during compilation.',
          );
      }

      async function settle({ stats, isFirstCompile, environments }) {
        // Before the queue, in the order of the compilations.
        const isLoaded =
          api.context.action === 'dev' && clientLoads(stats, environments);
        return enqueue(async () => {
          const results = stats?.stats ?? (stats ? [stats] : []);
          const snapshots = results.map((item) =>
            compilationRounds.get(item.compilation),
          );
          const target = snapshots[0];
          if (
            !target ||
            snapshots.some(
              (item) => !sameRevision(item?.revision, target.revision),
            )
          ) {
            await abort();
            applySettled(target, 'not-published');
            compilationEnded();
            compilationRefused('mixed-host-revisions');
            emit('rejected', { reason: 'mixed-host-revisions' });
            if (followsEdits) startCompilers();
            return;
          }
          if (target !== round) {
            compilationRefused('superseded-host-compilation');
            emit('rejected', { reason: 'superseded-host-compilation' });
            return;
          }
          if (!round)
            throw fail(
              Codes.INVALID_REVISION,
              'Missing logical compilation revision.',
            );
          if (!stats || stats.hasErrors()) {
            await abort();
            applySettled(target, 'not-published');

            compilationEnded();
            // `check` gives the diagnostics of an invalid revision.
            if (target.validation.ok)
              compilationRefused(
                target.refusal?.reason ?? 'host-compilation',
                target.refusal?.causeCode,
              );
            else {
              target.isEnded = true;
              // An invalid revision answers for the ones that it superseded.
              if (isSuperseded(compilationFailure)) compilationFailure = null;
            }
            emit('rejected', {
              reason: 'rspack-compilation',
              diagnostics: round.diagnostics,
            });
            return;
          }
          try {
            const activeFiles = [];
            for (const item of results) {
              const files = compilationFiles.get(item.compilation);
              if (!files)
                throw fail(
                  Codes.INVALID_REVISION,
                  'Missing finished host module observations.',
                );
              activeFiles.push(...files);
            }
            for (const [file, sourceDigest] of activeFiles) {
              if (sourceDigest == null)
                throw fail(
                  Codes.COVERAGE_GAP,
                  'A loaded host module has no authenticated source observation.',
                  { file: relative(file) },
                );
            }
            await authenticate(target, activeFiles);
            if (!round.ticket)
              throw fail(
                Codes.INVALID_REVISION,
                'No prepared publication for aggregate settlement.',
              );
            const ticket = round.ticket;
            const receipt = await host.commitPrepared(ticket);
            round.ticket = null;
            round.isEnded = true;
            round.isLoaded ||= isLoaded;
            compilationFailure = null;
            compilationEnded();
            applySettled(target, 'published', receipt.generationId);
            lastSet = round.set;
            const css = member(round.set, 'css');
            emit('settled', {
              generation: receipt.generationId,
              cssDigest: digest(css.content),
              hostMs: performance.now() - round.started,
              outcome: api.context.action === 'dev' ? 'full-reload' : 'build',
              invalidatedModules: round.changed,
              counters: round.validation.counters ?? {},
            });
            if (api.context.action === 'dev' && isFirstCompile)
              round.reloadSent = true;
            if (api.context.action === 'dev' && !round.reloadSent) {
              // Coalesce notifications and let done expose assets. A new
              // source edit can precede its watch event, so reauthenticate
              // exact bytes before sending a reload of this compilation.
              clearTimeout(reloadTimer);
              reloadTimer = setTimeout(() => {
                void enqueue(async () => {
                  if (isClosing() || target !== round || (await hasPending()))
                    return;
                  if (target.reloadSent) return;
                  if (!devEnvironments) return;
                  await authenticate(target, activeFiles);
                  if (!target.isLoaded) {
                    for (const environment of Object.values(devEnvironments))
                      environment.hot.send('full-reload');
                    pagesLeave();
                  }
                  target.reloadSent = true;
                  reloadFailure = null;
                  emit('reload', {
                    revision: target.revision,
                    generation: receipt.generationId,
                    cssDigest: digest(css.content),
                    outcome: 'full-reload',
                    hostMs: performance.now() - target.started,
                  });
                }).catch((error) => {
                  if (isClosing()) return;
                  const causeCode = publicCode(error);
                  // The awaited compilation sends its own reload.
                  if (!awaited || !STALE.includes(causeCode))
                    reloadFailure = failureRecord(
                      'reload-transport',
                      causeCode,
                    );
                  emit('rejected', {
                    revision: target.revision,
                    reason: 'reload-transport',
                    message: error.message,
                  });
                });
              }, 100);
            }
          } catch (error) {
            await abort();
            applySettled(target, 'not-published');
            compilationEnded();
            compilationRefused('publication', publicCode(error));
            emit('rejected', { reason: 'publication', message: error.message });
            if (!followsEdits) throw error;
            // An error here would end the watch, and the build has written `dist`.
            if (watchesBuild()) api.logger.error(error);
          }
        }).finally(() => {
          if (announced) startCompilers();
        });
      }

      api.onBeforeStartDevServer(({ server }) => {
        // Compile hooks expose contexts; the server exposes EnvironmentAPI.
        devEnvironments = server.environments;
      });
      api.modifyRsbuildConfig((config) => {
        if (api.context.action === 'dev') {
          // This adapter's admitted transport is full reload. Native hot
          // updates must not race it across rejected source revisions.
          config.dev ??= {};
          config.dev.hmr = false;
          config.dev.liveReload = true;
        }
      });
      api.modifyEnvironmentConfig((config) => {
        if ((config.output?.target ?? 'web') === 'web') {
          config.source ??= {};
          config.source.preEntry = [...(config.source.preEntry ?? []), cssFile];
        }
      });
      api.modifyRspackConfig(async (config, { rspack, environment }) => {
        excludeFromTargetLoaders(config, cssFile);
        if (api.context.action === 'dev') {
          // A rejected compilation must not replace the last valid browser
          // bundle with error stubs that can destroy its reload client.
          config.optimization ??= {};
          config.optimization.emitOnErrors = false;
        }
        // Also for a watch build: its own publication would start it again, and
        // Rsbuild empties the output until its first build has ended.
        ignoreGeneratedWatchPaths(config, root, generatedPaths, isGenerated);
        // A file of its own at any size: `data:` is no source of the design
        // system, and a content policy would have to name it.
        config.module ??= {};
        config.module.rules = [
          ...(config.module.rules ?? []),
          { test: isAsset, type: 'asset/resource' },
        ];
        const destination = canonical(config.output.path);
        distPaths.add(environment.distPath);
        distPaths.add(destination);
        if (inside(output, destination) || inside(destination, output)) {
          await close();
          throw fail(
            Codes.UNSUPPORTED_FEATURE,
            'Compiler output and Rsbuild output must not overlap.',
          );
        }
        // The compiler owns the content; the plugin owns in-memory delivery.
        const modules = { [designFile]: 'export {};', [cssFile]: '' };
        const virtual = new rspack.experiments.VirtualModulesPlugin(modules);
        let transportedDesign = modules[designFile];
        let transportedCss = modules[cssFile];
        const transportedAssets = new Set();
        config.plugins ??= [];
        config.plugins.push(virtual, {
          apply(compiler) {
            compiler.hooks.beforeRun.tapPromise(NAME, () => commit(false));
            compiler.hooks.watchRun.tapPromise(NAME, () => commit(true));
            // The round opens before this. Rspack builds a module again only for
            // the name of a file with another modification time. The archives of
            // npm have one fixed time, so their other version gives it no name.
            compiler.hooks.compile.tap(NAME, () => {
              const { changed, removed } = takeMissed(compiler);
              const { modifiedFiles = [], removedFiles = [] } = compiler;
              compiler.modifiedFiles = new Set([...modifiedFiles, ...changed]);
              compiler.removedFiles = new Set([...removedFiles, ...removed]);
            });
            compiler.hooks.thisCompilation.tap(NAME, (compilation) => {
              awaited = true;
              compilationRounds.set(compilation, round);
              environmentRounds.set(environment.name, round);
              missedFiles.delete(environment.name);
              transformedInputs.set(environment.name, new Map());
              compilation.hooks.finishModules.tap(NAME, (modules) => {
                const transformed = transformedInputs.get(environment.name);
                const held = heldInputs.get(environment.name);
                const files = new Map();
                for (const module of modules) {
                  if (module.resource) {
                    const file = canonical(module.resource.split('?')[0]);
                    if (covered(file) || observedFiles.has(file))
                      files.set(
                        file,
                        transformed.get(file) ?? held?.get(file) ?? null,
                      );
                  }
                }
                compilationFiles.set(compilation, files);
                heldInputs.set(environment.name, files);
              });
              for (const sourceRoot of roots)
                addSourceRootDependency(compilation, sourceRoot);
              for (const file of definitionInputs())
                compilation.fileDependencies.add(file);
              // The page shows it, over the last version that was accepted.
              if (definitionRefusal !== null)
                compilation.errors.push(definitionRefusal);
              const set = round?.set ?? lastSet;
              if (set) {
                // The transform below gives the bytes: a virtual module is text.
                for (const { file } of set.assets ?? []) {
                  if (transportedAssets.has(file)) continue;
                  virtual.writeModule(path.join(output, file), '');
                  transportedAssets.add(file);
                }
                const design = member(set, 'design-module').content;
                const css = member(set, 'css').content;
                if (design !== transportedDesign) {
                  virtual.writeModule(designFile, design);
                  transportedDesign = design;
                }
                if (css !== transportedCss) {
                  virtual.writeModule(cssFile, css);
                  transportedCss = css;
                }
              }
            });
            // The output of the last accepted build stays.
            compiler.hooks.shouldEmit.tap(NAME, (compilation) =>
              watchesBuild() && compilation.errors.length > 0
                ? false
                : undefined,
            );
            compiler.hooks.failed.tap(NAME, (error) => {
              // Another plugin can fail before the session opens.
              sessionEnded();
              compilationDied(error);
              void enqueue(abort).catch(() => {});
              if (announced) startCompilers();
            });
            compiler.hooks.shutdown.tapPromise(NAME, close);
          },
        });
      });
      api.onBeforeCreateCompiler(async ({ bundlerConfigs }) => {
        if (
          bundlerConfigs.length > 2 ||
          bundlerConfigs.some((config) => config.experiments?.rsc)
        ) {
          await close();
          throw fail(
            Codes.UNSUPPORTED_FEATURE,
            'Phase 11 supports one compiler or one web/server pair; RSC and larger topologies are unsupported.',
          );
        }
        // A page that the bundler keeps on the disk does not pass here again, so
        // nothing says which design system its classes come from.
        if (
          bundlerConfigs.some(
            ({ cache }) =>
              cache != null &&
              typeof cache !== 'boolean' &&
              cache.type !== 'memory',
          )
        ) {
          await close();
          throw fail(
            Codes.UNSUPPORTED_FEATURE,
            'A build cache on the disk is unsupported: a page that it keeps can have the classes of an earlier design system. Remove performance.buildCache, and each cache option of Rspack in tools.rspack that is not the memory cache.',
            { option: 'performance.buildCache' },
          );
        }
        if (bundlerConfigs.length === 2) {
          const targets = bundlerConfigs.map((config) => String(config.target));
          if (
            targets.filter((target) => target.includes('web')).length !== 1 ||
            targets.filter((target) => target.includes('node')).length !== 1
          ) {
            await close();
            throw fail(
              Codes.UNSUPPORTED_FEATURE,
              'Multiple outputs require one web and one node environment.',
            );
          }
        }
      });
      api.onAfterCreateCompiler(({ compiler }) => {
        compilers = compiler.compilers ?? [compiler];
      });
      function openWatchers() {
        if (api.context.action === 'dev') {
          // File notifications are host evidence only. Advancing the service
          // here would race a prepared compilation; begin() alone applies it.
          const notify = (file) => {
            if (isClosing() || isGenerated(file)) return;
            const owned = covered(file) || observedFiles.has(file);
            if (
              !owned &&
              file !== definitionFile &&
              !resourcePaths.includes(file) &&
              !definitionParts().includes(file) &&
              !pendingDiscovery
            )
              return;
            if (owned) pendingFiles.add(file);
            awaited = true;
            announced = true;
            startCompilers();
          };
          const watchSourceRoot = (sourceRoot) => {
            const directory = fs.statSync(sourceRoot).isDirectory();
            if (!directory) {
              // Keep exact-root edits incremental, and notice new local source
              // files beside a root. The latter can repair a previously
              // unresolved import without editing the importer a second time;
              // only the Project Service decides which new modules enter the
              // covered graph.
              const parent = path.dirname(sourceRoot);
              let fileRoots = sourceFileRootsByDirectory.get(parent);
              if (fileRoots == null) {
                fileRoots = new Set();
                sourceFileRootsByDirectory.set(parent, fileRoots);
              }
              fileRoots.add(sourceRoot);
              if (!sourceDirectoryWatchers.has(parent)) {
                const watcher = fs.watch(parent, (event, file) => {
                  if (file == null) {
                    pendingDiscovery = true;
                    notify(fileRoots.values().next().value);
                    return;
                  }
                  const target = canonical(path.join(parent, String(file)));
                  if (fileRoots.has(target)) {
                    notify(target);
                    return;
                  }
                  if (isGenerated(target) || !isLocal(target)) return;
                  if (event === 'rename') pendingDiscovery = true;
                  notify(target);
                });
                sourceDirectoryWatchers.set(parent, watcher);
                watchers.push(watcher);
              }
              return;
            }
            // Recursive fs.watch may keep the replaced file's inode on Node
            // 22. Watch directory entries instead; this map owns notification
            // resources only. The Service still owns source discovery.
            const directories = new Map();
            const refreshDirectories = (base) => {
              if (isGenerated(base) || !fs.existsSync(base)) return;
              if (!directories.has(base)) {
                const watcher = fs.watch(base, (event, file) => {
                  if (!file || isClosing()) return;
                  const target = path.join(base, String(file));
                  // Publication renames directories under the source root.
                  // Filter before refresh can mark source discovery pending.
                  if (isGenerated(target)) return;
                  if (event === 'rename') {
                    const wasDirectory = directories.has(target);
                    let isDirectory = false;
                    try {
                      isDirectory = fs.statSync(target).isDirectory();
                    } catch (error) {
                      if (error.code !== 'ENOENT') throw error;
                    }
                    if (wasDirectory || isDirectory) {
                      pendingDiscovery = true;
                      refreshDirectories(sourceRoot);
                    }
                  }
                  notify(canonical(target));
                });
                directories.set(base, watcher);
                watchers.push(watcher);
              }
              for (const entry of fs.readdirSync(base, {
                withFileTypes: true,
              })) {
                if (entry.isDirectory() && entry.name !== 'node_modules') {
                  refreshDirectories(path.join(base, entry.name));
                }
              }
              for (const [watched, watcher] of directories) {
                if (!fs.existsSync(watched)) {
                  watcher.close();
                  directories.delete(watched);
                  watchers.splice(watchers.indexOf(watcher), 1);
                }
              }
            };
            refreshDirectories(sourceRoot);
          };
          watchObservedFile = (file) => {
            if (
              isGenerated(file) ||
              watchedObservedFiles.has(file) ||
              !fs.existsSync(file)
            )
              return;
            watchedObservedFiles.add(file);
            watchers.push(
              fs.watch(path.dirname(file), (_event, name) => {
                if (String(name) === path.basename(file)) notify(file);
              }),
            );
          };
          const onResource = (directory) => (_event, name) => {
            const file = path.join(directory, String(name));
            if (resourcePaths.includes(file)) notify(file);
          };
          watchResourceFiles = () => {
            for (const directory of new Set(resourcePaths.map(path.dirname))) {
              if (
                watchedResourceDirectories.has(directory) ||
                !fs.existsSync(directory)
              )
                continue;
              watchedResourceDirectories.add(directory);
              watchers.push(fs.watch(directory, onResource(directory)));
            }
          };
          for (const sourceRoot of roots) watchSourceRoot(sourceRoot);
          packageWatcher = watchPackages(() => {
            if (packagesMoved()) notify(definitionFile);
          });
          if (definitionFile)
            watchers.push(
              fs.watch(path.dirname(definitionFile), (_event, file) => {
                if (String(file) === path.basename(definitionFile))
                  notify(definitionFile);
              }),
            );
        }
      }
      const follow = async () => {
        try {
          await begin();
          // Each compilation of a round tells its own cause.
          round.refusal = null;
        } catch (error) {
          const causeCode = publicCode(error);
          compilationRefused('refresh-failed', causeCode);
          if (error !== definitionRefusal || round === null) throw error;
          round.refusal = { reason: 'refresh-failed', causeCode };
        }
      };
      // An error here would end the watch of a build without a word.
      api.onBeforeBuild({
        order: 'post',
        handler: () => (followsEdits ? follow() : begin()),
      });
      api.onBeforeDevCompile({ order: 'post', handler: follow });
      api.transform(
        { test: (file) => canonical(file) === cssFile, order: 'pre' },
        (context) =>
          enqueue(() => {
            const target = environmentRounds.get(context.environment.name);
            for (const sourceRoot of roots)
              addTransformRootDependency(context, sourceRoot);
            addDefinitionDependencies(context);
            if (!target?.set)
              return lastSet ? member(lastSet, 'css').content : '';
            const css = member(target.set, 'css');
            return {
              code: css.content,
              map:
                css.sourceMap == null
                  ? null
                  : {
                      ...JSON.parse(css.sourceMap),
                      sources: JSON.parse(css.sourceMap).sources.map((source) =>
                        path.resolve(root, source),
                      ),
                    },
            };
          }),
      );
      api.transform({ test: isAsset, order: 'pre', raw: true }, (context) =>
        enqueue(() => {
          const target = environmentRounds.get(context.environment.name);
          const name = path.basename(context.resourcePath);
          const asset = ((target?.set ?? lastSet)?.assets ?? []).find(
            ({ file }) => path.posix.basename(file) === name,
          );
          if (asset == null)
            throw fail(
              Codes.STALE_REVISION,
              'The stylesheet of this compilation names no such file.',
              { file: name },
            );
          return asset.content;
        }),
      );
      api.transform({ test: OTHER_FORMAT, order: 'pre' }, (context) => {
        const refusal = sourceFormatRefusal({
          root,
          roots,
          file: canonical(context.resourcePath),
          source: context.code,
          designModule: designFile,
        });
        if (refusal != null) throw refusal;
        return context.code;
      });
      api.transform({ test: SOURCE, order: 'pre' }, async (context) =>
        inRound(context, async () => {
          const target = environmentRounds.get(context.environment.name);
          const file = canonical(context.resourcePath);
          if (file === designFile) {
            if (!target?.set)
              throw new PmsError(target?.diagnostics?.diagnostics ?? []);
            for (const sourceRoot of roots)
              addTransformRootDependency(context, sourceRoot);
            addDefinitionDependencies(context);
            return member(target.set, 'design-module').content;
          }
          if (!isLocal(file)) return context.code;
          for (const sourceRoot of roots)
            addTransformRootDependency(context, sourceRoot);
          addDefinitionDependencies(context);
          if (!target?.validation.ok) {
            if (
              passthroughUncovered &&
              !covered(file) &&
              !observedFiles.has(file)
            )
              return context.code;
            throw new PmsError(target?.diagnostics?.diagnostics ?? []);
          }
          let artifact;
          try {
            artifact = await host.readArtifact(target.revision, relative(file));
          } catch (error) {
            const isUncovered = error?.diagnostics?.some(
              (item) =>
                item.code === Codes.INVALID_REVISION &&
                item.context?.reason === 'uncovered-source',
            );
            if (passthroughUncovered && !covered(file) && isUncovered)
              return context.code;
            if (!covered(file) && isUncovered) {
              throw fail(
                Codes.COVERAGE_GAP,
                'A host-loaded local source is outside the declared roots.',
                { file: relative(file) },
              );
            }
            throw error;
          }
          if (
            artifact.sourceDigest !== digest(context.code) ||
            !sameRevision(artifact.revision, target.revision)
          ) {
            // An edit after the start of the round: the watcher announces it.
            if (artifact.sourceDigest !== digest(await fsp.readFile(file)))
              target.refusal = {
                reason: 'superseded-host-compilation',
                causeCode: null,
              };
            throw fail(
              Codes.COVERAGE_GAP,
              'Host source bytes differ from the exact compilation revision; source-transform ordering or a concurrent edit must be repaired.',
              { file: relative(file), query: context.resourceQuery },
            );
          }
          // Queries retain original source identity only when exact bytes match.
          // Arbitrary virtual wrappers never receive an application exemption.
          for (const sourceRoot of roots)
            addTransformRootDependency(context, sourceRoot);
          addDefinitionDependencies(context);
          for (const dependency of artifact.dependencies)
            context.addDependency(path.resolve(root, dependency));
          transformedInputs
            .get(context.environment.name)
            .set(file, artifact.sourceDigest);
          observedFiles.add(file);
          watchObservedFile?.(file);
          emit('transform', {
            file: relative(file),
            query: context.resourceQuery,
            hostMs: performance.now() - target.started,
            environment: context.environment.name,
            sourceDigest: artifact.sourceDigest,
          });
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
          };
        }),
      );
      api.processAssets({ stage: 'optimize' }, ({ compilation }) => {
        markStylesheetAssetsMinimized(compilation, cssFile);
      });
      api.processAssets({ stage: 'report' }, async ({ compilation, sources }) =>
        inRound(compilation, async () => {
          if (compilationRounds.get(compilation) !== round) {
            // The other compiler alone was told of the change that replaced it.
            // The error stays: no plugin takes this compilation for a good one.
            startCompiler(compilation.compiler);
            compilation.errors.push(
              fail(
                Codes.STALE_REVISION,
                'The asset compilation was superseded.',
              ),
            );
            return;
          }
          if (!round?.validation.ok) {
            compilation.errors.push(
              new PmsError(round?.diagnostics?.diagnostics ?? []),
            );
            return;
          }
          const css = member(round.set, 'css');
          if (compilation.getAsset('pandamstyle/styles.css'))
            throw fail(
              Codes.UNSUPPORTED_FEATURE,
              'PandamStyle CSS asset collision.',
            );
          compilation.emitAsset(
            'pandamstyle/styles.css',
            new sources.RawSource(css.content),
          );
          for (const { file, content } of round.set.assets ?? [])
            compilation.emitAsset(
              `pandamstyle/${file}`,
              new sources.RawSource(content),
            );
          if (!round.ticket)
            try {
              round.ticket = await host.preparePublication(round.revision);
            } catch (error) {
              round.refusal = {
                reason: 'publication',
                causeCode: publicCode(error),
              };
              throw error;
            }
        }),
      );
      api.onAfterBuild({ order: 'post', handler: settle });
      api.onAfterDevCompile({ order: 'post', handler: settle });
      api.onCloseDevServer(close);
      api.onCloseBuild(close);
      api.onExit(close);
    },
  };
}

export default pandamstyle;
