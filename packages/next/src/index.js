/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertReactCompilerQualification } from './react-compiler-contract.js';
import {
  armDevStopFence,
  createOwner,
  isLayout,
  wireCompiler,
} from './state.js';
import { recordRefusal, unsupported } from './host-error.js';
import { configureTurbopack } from './turbopack-config.js';
import { validateTurbopackAgent } from './agent-options.js';

const require = createRequire(import.meta.url);
const loader = fileURLToPath(new URL('./loader.cjs', import.meta.url));
const formatLoader = fileURLToPath(
  new URL('./format-loader.cjs', import.meta.url),
);
const OTHER_FORMAT = /\.(?:vue|svelte|astro|mdx|[cm]ts)$/i;
const adapter = fileURLToPath(new URL('./adapter.js', import.meta.url));

// CE-01.2 (AC3): the canonical stylesheet must reach the page with the
// declarations the compiler emitted. Next's `.css` branches run its
// `postcss-loader` with the application's browserslist: postcss-preset-env
// and Autoprefixer by default, or the application's own PostCSS
// configuration. Autoprefixer removes the prefixes those targets no longer
// need (`-webkit-user-select` under `chrome 100`): that would let a host
// redefine targets.
// The stylesheet gets its own `oneOf` branch before each of them, a copy
// without that loader, so CSS loading, extraction and minification stay
// Next's. This holds whatever browserslist the application declares.
const TARGET_TRANSFORM_LOADER = /[\\/]postcss-loader[\\/]/;
const AGENT_GRANTS = ['consult', 'materialize-audit'];
// Shared with `./project.js`, which this module does not load.
const PROJECT = Symbol.for('pandamstyle.project');

function agentOption(option) {
  if (option === undefined) return { grants: ['consult'] };
  if (option === false) return false;
  const grants = Array.isArray(option?.grants) ? [...option.grants] : [];
  if (
    option == null ||
    typeof option !== 'object' ||
    Array.isArray(option) ||
    Reflect.ownKeys(option).some((key) => key !== 'grants') ||
    !Object.hasOwn(option, 'grants') ||
    !grants.includes('consult') ||
    !grants.every((grant) => AGENT_GRANTS.includes(grant))
  ) {
    throw unsupported(
      'Next webpack agent must be false or { grants } with consult and only supported Next webpack grants.',
      { option: 'agent' },
    );
  }
  return { grants };
}

function loaderOf(use) {
  return typeof use === 'string' ? use : (use?.loader ?? '');
}

function matchesFileName(test, name) {
  return Array.isArray(test)
    ? test.some((item) => matchesFileName(item, name))
    : test instanceof RegExp && test.test(name);
}

/** `oneOf` branches for the stylesheet: the `.css` branches, minus PostCSS. */
function excludeFromTargetLoaders(config, isStylesheet) {
  for (const rule of config.module?.rules ?? []) {
    if (rule == null || !Array.isArray(rule.oneOf)) continue;
    rule.oneOf = rule.oneOf.flatMap((branch) =>
      branch != null &&
      Array.isArray(branch.use) &&
      matchesFileName(branch.test, 'styles.css') &&
      branch.use.some((use) => TARGET_TRANSFORM_LOADER.test(loaderOf(use)))
        ? [
            {
              ...branch,
              resource: isStylesheet,
              use: branch.use.filter(
                (use) => !TARGET_TRANSFORM_LOADER.test(loaderOf(use)),
              ),
            },
            branch,
          ]
        : [branch],
    );
  }
}

/**
 * Records a refusal for `pandamstyle-next`, then throws it to Next.
 *
 * @param {import('../types/index.d.ts').PandamStyleNextOptions} options
 */
export function withPandamStyle(options) {
  const recorded = (error) => {
    recordRefusal(error);
    return error;
  };
  let configured;
  try {
    configured = configure(options);
  } catch (error) {
    throw recorded(error);
  }
  return (input) => async (phase, context) => {
    try {
      const config = await configured(input)(phase, context);
      recordRefusal(null);
      return config;
    } catch (error) {
      throw recorded(error);
    }
  };
}

function configure(options) {
  if (!['webpack', 'turbopack'].includes(options?.backend)) {
    throw unsupported(
      'withPandamStyle requires an explicit backend: webpack or turbopack.',
      { option: 'backend' },
    );
  }
  if (options.onDiagnostics !== undefined)
    throw unsupported('The onDiagnostics option was removed.', {
      option: 'onDiagnostics',
      replacement: 'check',
    });
  if (options.backend === 'turbopack') validateTurbopackAgent(options.agent);
  if (options.backend === 'turbopack' && options.publicationMode == null) {
    throw unsupported(
      'TURBOPACK-DEV-SETTLEMENT: Turbopack requires an explicit publicationMode. Select semantic-dev for independent semantic development publication or strict for production.',
      { option: 'publicationMode' },
    );
  }
  if (
    (options.publicationMode != null &&
      !['strict', 'semantic-dev'].includes(options.publicationMode)) ||
    (options.backend === 'webpack' &&
      options.publicationMode === 'semantic-dev')
  )
    throw unsupported(
      'semantic-dev requires the explicit Turbopack backend; other publication modes are not qualified.',
      { option: 'publicationMode' },
    );
  if (
    !Array.isArray(options.roots) ||
    options.roots.length === 0 ||
    options.definition == null
  ) {
    throw unsupported(
      'withPandamStyle requires definition and at least one explicit source root.',
      { option: options.definition == null ? 'definition' : 'roots' },
    );
  }
  const version = require('next/package.json').version;
  if (version !== '16.3.8')
    throw unsupported(
      `Next ${version} is outside the candidate target 16.3.8. This package does not qualify another Next line.`,
      { package: 'next', found: version, expected: '16.3.8' },
    );
  const userOptions = { ...options, roots: [...options.roots] };
  if (userOptions.backend === 'webpack')
    userOptions.agent = agentOption(options.agent);
  return (input = {}) =>
    async (phase, context) => {
      const config =
        typeof input === 'function' ? await input(phase, context) : input;
      if (config == null || typeof config !== 'object')
        throw unsupported('Next config must return an object.', {
          option: 'config',
        });
      if (
        config.adapterPath != null ||
        config.experimental?.adapterPath != null ||
        process.env.NEXT_ADAPTER_PATH
      ) {
        throw unsupported(
          'PandamStyle currently requires the Next adapterPath hook. Composition with another deployment adapter must be qualified before use.',
          { option: 'adapterPath' },
        );
      }
      if (
        options.backend === 'webpack' &&
        (config.experimental?.webpackBuildWorker === true ||
          config.experimental?.parallelServerCompiles ||
          config.experimental?.parallelServerBuildTraces)
      ) {
        throw unsupported(
          'This PandamStyle webpack candidate requires in-process compilation. Worker compilation needs a single-owner SDK transport, which is not qualified.',
          { option: 'experimental' },
        );
      }
      if (config.output != null)
        throw unsupported(
          'PandamStyle currently qualifies the standard Next output mode only. export/standalone need independent final-settlement qualification.',
          { option: 'output' },
        );
      const reactCompilerEnabled =
        config.reactCompiler === true ||
        config.experimental?.reactCompiler === true;
      const installedVersion = (name) => {
        try {
          return require(`${name}/package.json`).version;
        } catch {
          return null;
        }
      };
      assertReactCompilerQualification(
        config,
        options.reactCompilerQualification,
        {
          next: version,
          react: reactCompilerEnabled ? installedVersion('react') : null,
          reactDom: reactCompilerEnabled ? installedVersion('react-dom') : null,
        },
      );
      // `readProjects` asks for the project only: no host follows.
      if (context?.[PROJECT] === true) {
        const projectOptions = { ...userOptions };
        delete projectOptions.agent;
        return {
          ...config,
          adapterPath: adapter,
          [PROJECT]: (rootDir) => ({
            ...projectOptions,
            rootDir,
            outDir: options.outDir ?? '.pandamstyle',
            designSystemFile: options.designSystemFile ?? 'design.js',
          }),
        };
      }
      if (userOptions.backend === 'turbopack')
        return configureTurbopack(
          userOptions,
          { ...config, adapterPath: adapter },
          phase,
        );
      // Next also evaluates config in prerender/server children without CLI
      // arguments. Enforce explicit selection at the CLI entry process.
      if (
        (phase === 'phase-development-server' ||
          phase === 'phase-production-build') &&
        process.argv.some((value) => value === 'dev' || value === 'build')
      ) {
        if (
          !process.argv.includes('--webpack') ||
          process.argv.includes('--turbopack') ||
          process.argv.includes('--turbo')
        ) {
          throw unsupported(
            'Run Next 16.3.8 with --webpack explicitly (next dev --webpack / next build --webpack). Other launch modes are not qualified.',
            { option: '--webpack' },
          );
        }
      }
      if (
        userOptions.agent !== false &&
        phase === 'phase-development-server' &&
        process.env.NEXT_PRIVATE_WORKER === '1' &&
        process.send != null
      ) {
        armDevStopFence();
      }
      let owner;
      return {
        ...config,
        adapterPath: adapter,
        webpack(webpackConfig, webpackContext) {
          const result =
            config.webpack?.(webpackConfig, webpackContext) ?? webpackConfig;
          if (result?.then)
            throw unsupported(
              'The public Next webpack callback must be synchronous.',
              { option: 'webpack' },
            );
          const root = path.resolve(result.context ?? process.cwd());
          owner ??= createOwner(
            root,
            userOptions,
            webpackContext.dev,
            config.distDir ?? '.next',
          );
          const sdkRule = (kind, extra) => ({
            ...extra,
            enforce: 'pre',
            use: [{ loader, options: { id: owner.id, kind } }],
          });
          result.module.rules.push(
            sdkRule('source', {
              // The same files as with the other hosts.
              test: /\.(?:[cm]?js|jsx|ts|tsx)$/,
              include: owner.roots,
              exclude: /[\\/]node_modules[\\/]/,
            }),
          );
          result.module.rules.push(
            sdkRule('design', {
              type: 'javascript/auto',
              test: (file) =>
                file.startsWith(owner.hostDir + path.sep) &&
                path.basename(file) === 'design.js',
            }),
          );
          const isStylesheet = (file) =>
            file.startsWith(owner.hostDir + path.sep) &&
            path.basename(file) === 'styles.css';
          result.module.rules.push(sdkRule('css', { test: isStylesheet }));
          excludeFromTargetLoaders(result, isStylesheet);
          // Last, so that the other rules keep their index: webpack puts it in
          // the identity of a module.
          result.module.rules.push(
            sdkRule('layout', {
              test: (file) => isLayout(owner, file),
              exclude: [...owner.roots, /[\\/]node_modules[\\/]/],
            }),
          );
          result.module.rules.push({
            test: OTHER_FORMAT,
            include: owner.roots,
            exclude: /[\\/]node_modules[\\/]/,
            enforce: 'pre',
            use: [
              {
                loader: formatLoader,
                options: {
                  root,
                  roots: owner.roots,
                  designModule: owner.designPath,
                },
              },
            ],
          });
          result.plugins.push(
            new webpackContext.webpack.NormalModuleReplacementPlugin(
              /\.[cm]?[jt]sx?$/,
              (resource) => {
                const candidate = path.resolve(
                  resource.context,
                  resource.request.split('?')[0],
                );
                if (
                  candidate === owner.designPath &&
                  owner.transportDir != null
                )
                  resource.request = path.join(owner.transportDir, 'design.js');
              },
            ),
          );
          result.plugins.push({
            apply(compiler) {
              wireCompiler(owner, compiler);
            },
          });
          return result;
        },
      };
    };
}
