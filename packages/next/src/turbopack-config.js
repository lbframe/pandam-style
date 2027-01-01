/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unsupported } from './host-error.js';
import transport from './transport-client.cjs';

const loader = fileURLToPath(
  new URL('./turbopack-loader.cjs', import.meta.url),
);
const formatLoader = fileURLToPath(
  new URL('./format-loader.cjs', import.meta.url),
);
const observers = new Map();

/**
 * Turbopack rewrites a stylesheet for the browsers of the application. Two of
 * its rewrites change what a page shows: `:dir(rtl)` becomes a list of
 * languages, and `light-dark()` becomes two variables that only a `color-scheme`
 * in the same file declares. The compiler checks its own targets, so both stay
 * as it wrote them.
 */
const KEPT_CSS_FEATURES = ['dir-selector', 'light-dark'];
/** With the names of the groups that hold them. */
const REWRITES = [...KEPT_CSS_FEATURES, 'selectors', 'colors'];

export function keepCssFeatures(config) {
  const features = config.experimental?.lightningCssFeatures;
  if (features?.include?.some((name) => REWRITES.includes(name)))
    throw unsupported(
      'Turbopack cannot rewrite `:dir()` or `light-dark()`: the styles of the page would change. Remove these names from experimental.lightningCssFeatures.include.',
      { option: 'experimental.lightningCssFeatures.include' },
    );
  return {
    ...config.experimental,
    lightningCssFeatures: {
      ...features,
      exclude: [
        ...new Set([...(features?.exclude ?? []), ...KEPT_CSS_FEATURES]),
      ],
    },
  };
}

const within = (directory, file) => {
  const relative = path.relative(directory, file);
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..';
};

/**
 * Turbopack reads no file above its root, and the root is the project by default.
 * In a repository with workspaces, `next` is installed above the project: the root
 * is then the nearest directory with a `node_modules` that holds both. What the
 * configuration names comes first, in the order that Next gives to its two options.
 */
export function turbopackRoot(config, project) {
  const option =
    config.outputFileTracingRoot != null
      ? 'outputFileTracingRoot'
      : 'turbopack.root';
  const named = config.outputFileTracingRoot ?? config.turbopack?.root;
  if (named != null) {
    let directory = null;
    try {
      directory = fs.realpathSync.native(named);
    } catch {
      // Refused below.
    }
    if (directory == null || !within(directory, project))
      throw unsupported(
        `\`${option}\` must be the project or a directory above it.`,
        { option },
      );
    return directory;
  }
  let next;
  try {
    next = fs.realpathSync.native(
      createRequire(path.join(project, 'package.json')).resolve(
        'next/package.json',
      ),
    );
  } catch {
    return project;
  }
  for (let directory = project; ; directory = path.dirname(directory)) {
    if (
      within(directory, next) &&
      fs.existsSync(path.join(directory, 'node_modules'))
    )
      return directory;
    if (directory === path.dirname(directory)) return project;
  }
}

/** The Turbopack configuration, or a refusal that the command can read. */
export async function configureTurbopack(options, config, phase) {
  const command =
    phase === 'phase-development-server'
      ? 'dev'
      : phase === 'phase-production-build'
        ? 'build'
        : null;
  if (options.publicationMode === 'semantic-dev' && command !== 'dev')
    throw unsupported(
      'semantic-dev is development-only; production requires the separately qualified strict mode.',
      { option: 'publicationMode', command },
    );
  if (
    phase === 'phase-production-server' &&
    options.publicationMode === 'strict'
  )
    return config;
  if (
    command == null ||
    (command === 'dev' && options.publicationMode !== 'semantic-dev')
  )
    throw unsupported(
      'This Turbopack phase/publicationMode combination is not qualified.',
      { option: 'publicationMode', phase },
    );
  const credentialFile = process.env.PMS_NEXT_COORDINATOR_FILE;
  if (!credentialFile)
    throw unsupported(
      `Run pandamstyle-next ${command} --turbopack so workers share the one coordinator.`,
      { reason: 'no-coordinator', command },
    );
  const connection = transport.readConnection(credentialFile);
  const root = fs.realpathSync.native(process.cwd());
  if (connection.root !== root || connection.command !== command)
    throw unsupported(
      'The public CLI and Next config project/command disagree.',
      { reason: 'coordinator-mismatch', command },
    );
  if (config.webpack != null)
    throw unsupported(
      'Custom webpack configuration cannot supply transforms to this explicit Turbopack host.',
      { option: 'webpack' },
    );
  if (
    config.turbopack?.rules != null &&
    Object.keys(config.turbopack.rules).length !== 0
  )
    throw unsupported(
      'Composition with additional Turbopack loaders needs original-source ordering qualification.',
      { option: 'turbopack.rules' },
    );
  const hostRoot = turbopackRoot(config, root);
  const experimental = keepCssFeatures(config);
  const { onEvent, ...plainOptions } = options;
  const description = await transport.request(credentialFile, 'register', {
    root,
    command,
    options: plainOptions,
    distDir: config.distDir ?? '.next',
  });
  if (
    description.protocolVersion !== 1 ||
    description.root !== root ||
    description.command !== command ||
    typeof description.projectId !== 'string' ||
    typeof description.sessionId !== 'string'
  )
    throw transport.transportError(
      'PMS_TRANSPORT_IDENTITY',
      'Config registration returned a different coordinator identity.',
    );
  const identity = {
    projectId: description.projectId,
    sessionId: description.sessionId,
  };
  if (onEvent != null) {
    const key = `${credentialFile}:${description.sessionId}`;
    let subscription = observers.get(key);
    if (subscription == null) {
      subscription = { callbacks: new Set() };
      subscription.stop = transport.subscribe(
        credentialFile,
        identity,
        (event) => {
          for (const callback of subscription.callbacks) {
            try {
              callback(event);
            } catch {
              /* observations are not authority */
            }
          }
        },
      );
      observers.set(key, subscription);
    }
    subscription.callbacks.add(onEvent);
  }
  const escaped = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Turbopack gives a rule the paths from its own root.
  const fromRoot = (file) =>
    path.relative(hostRoot, file).split(path.sep).join('/');
  const excluded = [
    description.hostDir,
    description.outDir,
    path.resolve(root, config.distDir ?? '.next'),
  ]
    .map(fromRoot)
    .filter((file) => file !== '' && !file.startsWith('../'))
    .map((file) => escaped(file) + '(?:/|$)');
  const condition = {
    all: [
      { not: 'foreign' },
      { not: { path: /(?:^|\/)node_modules(?:\/|$)/ } },
      { not: { path: new RegExp('^(?:' + excluded.join('|') + ')') } },
      // A linked package, or another application of the repository.
      ...(hostRoot === root
        ? []
        : [{ path: new RegExp(`^${escaped(fromRoot(root))}/`) }]),
    ],
  };
  const loaderOptions = {
    protocolVersion: 1,
    credentialFile,
    ...identity,
    statusFile: description.statusFile,
    currentFile: description.currentFile,
    definitionPath: description.definitionPath,
    roots: description.roots,
  };
  const rules = Object.fromEntries(
    ['*.js', '*.jsx', '*.mjs', '*.cjs', '*.ts', '*.tsx'].map((pattern) => [
      pattern,
      {
        condition,
        loaders: [{ loader, options: loaderOptions }],
      },
    ]),
  );
  // Turbopack has no type for most of these files, so a loader runs only with `as`. The
  // condition keeps each file that does not name the generated module as it is,
  // and each file outside the roots, which no refusal concerns.
  const designModule = path.join(
    description.outDir,
    options.designSystemFile ?? 'design.js',
  );
  const named = [path.dirname(designModule), designModule]
    .map((file) => escaped(path.basename(file).replace(/\.[cm]?js$/, '')))
    .join('/');
  const inRoots = description.roots
    .map(fromRoot)
    .map((directory) => (directory === '' ? '' : `${escaped(directory)}/`));
  const formatRule = {
    condition: {
      all: [
        ...condition.all,
        { path: new RegExp(`^(?:${inRoots.join('|')})`) },
        {
          content: new RegExp(`['"\`][^'"\`]*${named}(?:\\.[cm]?js)?['"\`]`),
        },
      ],
    },
    loaders: [
      {
        loader: formatLoader,
        options: { root, roots: description.roots, designModule },
      },
    ],
  };
  for (const pattern of ['*.vue', '*.svelte', '*.astro', '*.mdx'])
    rules[pattern] = { ...formatRule, as: '*.js' };
  // It has one for these, and keeps it.
  for (const pattern of ['*.mts', '*.cts']) rules[pattern] = formatRule;
  // Preserve each resource extension. `as: '*.js'` changes client reference
  // names for JSX in the measured Next target.
  return {
    ...config,
    experimental,
    turbopack: { ...config.turbopack, root: hostRoot, rules },
  };
}
