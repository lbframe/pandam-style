/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

// What Vite leaves of `import(name)`. It knows the modules of the other ones.
const COMPUTED_IMPORT = /__vite_ssr_dynamic_import__\((?!\s*["'])/;

const clean = (id) => id.replace(/[?#].*$/, '');
const isFile = (file) => Boolean(file) && !file.includes('\0');

/**
 * The definition of a server and its modules, as Vite loads them for the plugin.
 *
 * The plugin loads the definition inside an operation of its queue, and what a
 * page or a test asks for waits for that queue. So the load has an environment
 * of its own, that no page uses. Each hook that runs for the load has it as
 * `this.environment`, also for a file that nobody knows yet, and `owns` tells it
 * from the others. The hooks of the plugin never wait there.
 */
export function createDefinitionModules(server, definitionPath, { tests }) {
  let environment = null;
  let ready = null;
  let closed = false;
  let files = new Set([definitionPath]);
  const missing = new Set();

  async function open() {
    const { createRunnableDevEnvironment } = await import('vite');
    const { config } = server;
    const { ssr } = config.environments;
    environment = createRunnableDevEnvironment(
      'ssr',
      {
        ...config,
        // Without a watcher Vite keeps no answer about a file by its path.
        server: { ...config.server, watch: null },
        environments: {
          ...config.environments,
          ssr:
            // Vitest has Vite load each package too, which Node does here.
            tests && ssr.resolve.noExternal === true
              ? { ...ssr, resolve: { ...ssr.resolve, noExternal: [] } }
              : ssr,
        },
      },
      {
        hot: false,
        disableDepsOptimizer: true,
        runnerOptions: { hmr: false, sourcemapInterceptor: false },
      },
    );
    await environment.init({ watcher: server.watcher });
    return environment;
  }
  const opened = () => (ready ??= open());

  // A file that a load asked for keeps its place until a load goes through: the
  // correction can be in any of them.
  function follow(all) {
    const modules = new Set(
      environment.moduleGraph.getModulesByFile(definitionPath),
    );
    const found = new Set([definitionPath, ...missing, ...(all ? files : [])]);
    for (const module of modules) {
      if (isFile(module.file)) found.add(module.file);
      for (const imported of module.importedModules) modules.add(imported);
    }
    for (const {
      file,
      meta,
    } of environment.runner.evaluatedModules.idToModuleMap.values())
      if (isFile(file) && meta != null && !('externalize' in meta))
        found.add(file);
    files = found;
    server.watcher.add(
      [...files].filter((file) => !file.startsWith(server.config.root + '/')),
    );
  }

  async function load() {
    const { moduleGraph, pluginContainer, runner } = await opened();
    // The resolver of Vite keeps where it found a package, also when its link in
    // `node_modules` has gone. It forgets that only when a file is deleted, so
    // this tells it of one that never was there.
    await pluginContainer.watchChange(
      path.join(server.config.root, 'node_modules/.pandamstyle-definition'),
      { event: 'delete' },
    );
    moduleGraph.invalidateAll();
    runner.clearCache();
    missing.clear();
    let loaded = false;
    // An error then names the line of the file, not of what Vite made of it.
    const { sourceMapsEnabled } = process;
    process.setSourceMapsEnabled(true);
    try {
      const module = await runner.import(definitionPath);
      loaded = true;
      return module;
    } catch (error) {
      // Node finds the place at the first read, unless another package, as Babel
      // does, has its own way to write a stack.
      const { prepareStackTrace } = Error;
      Error.prepareStackTrace = undefined;
      try {
        void error?.stack;
      } finally {
        Error.prepareStackTrace = prepareStackTrace;
      }
      throw error;
    } finally {
      process.setSourceMapsEnabled(sourceMapsEnabled);
      if (!closed) follow(!loaded);
    }
  }

  return Object.freeze({
    owns: (other) => other != null && other === environment,
    load,
    /** The definition, and each file that the last load asked for. */
    files: () => files,

    /**
     * Learns the files of a definition that Node has loaded. It runs none of
     * them, unless one has an import that only a run can name.
     */
    async ask() {
      const { moduleGraph, transformRequest } = await opened();
      const asked = new Set();
      let computed = false;
      const request = async (url) => {
        const result = await transformRequest
          .call(environment, url)
          .catch(() => null);
        if (result != null && COMPUTED_IMPORT.test(result.code))
          computed = true;
      };
      const ask = async (module) => {
        if (asked.has(module)) return;
        asked.add(module);
        await request(module.url);
        await Promise.all([...module.importedModules].map(ask));
      };
      await request(definitionPath);
      await Promise.all(
        [...(moduleGraph.getModulesByFile(definitionPath) ?? [])].map(ask),
      );
      if (computed) await load().catch(() => {});
      else follow(false);
    },

    /** Notes the files that would answer an import that has none. */
    async resolve(context, source, importer, options) {
      const resolved = await context.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      const { root, resolve } = server.config;
      const name = clean(source);
      const places = name.startsWith('/@fs/')
        ? [name.slice('/@fs'.length)]
        : name.startsWith('file:')
          ? [fileURLToPath(name)]
          : path.isAbsolute(name)
            ? [name, path.join(root, name)]
            : name.startsWith('.') && importer != null
              ? [path.resolve(path.dirname(clean(importer)), name)]
              : [];
      if (resolved == null)
        // TypeScript names a module by what it compiles to.
        for (const place of places)
          for (const file of [
            place,
            place.replace(
              /\.([cm]?)js(x?)$/,
              (_, kind, jsx) => `.${kind}ts${jsx}`,
            ),
            path.join(place, 'index'),
          ])
            for (const extension of ['', ...resolve.extensions])
              missing.add(file + extension);
      return resolved;
    },

    // The hooks of the other plugins that end a server are not for this one.
    async close() {
      closed = true;
      if (ready != null) await ready.then(({ runner }) => runner.close());
    },
  });
}
