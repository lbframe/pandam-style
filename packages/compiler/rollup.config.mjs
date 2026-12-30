/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Rollup build for @pandamstyle/compiler.
 *
 * Build the stable SDK/config/host surfaces from PandamStyle-owned source.
 */

import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import { babel } from '@rollup/plugin-babel';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'node:child_process';
import {
  BROWSERSLIST_FILE,
  PACKAGES_FILE,
  pinnedPackageFiles,
} from '../../tools/targets/pinned-packages.mjs';

const __dirname = new URL('.', import.meta.url).pathname;
const rootDir = path.resolve(__dirname, '../..');

const extensions = ['.js', '.jsx', '.cjs', '.mjs'];

// Everything that must stay an external require, not be inlined.
const external = [
  '@babel/traverse',
  '@babel/types',
  '@babel/core',
  '@babel/parser',
  '@babel/preset-react',
  '@babel/preset-typescript',
  '@pandamstyle/core',
  '@csstools/css-tokenizer',
  'postcss-value-parser',
  'node:child_process',
  'node:crypto',
  'node:events',
  'node:fs',
  'node:module',
  'node:path',
  'node:url',
  'node:worker_threads',
  'assert',
  'crypto',
  'fs',
  'module',
  'path',
  'url',
  'util',
];
// The private CommonJS inspection bundle used by the existing Jest suites
// needs the ESM-only core inlined. Public compiler bundles keep core external.
const inspectionExternal = external.filter(
  (specifier) => specifier !== '@pandamstyle/core',
);

// The owned engine retains Flow annotations; no donor tree enters this build.
const includeGlobs = ['src/**/*'];

// CE-01.1 target data. The generated compat data is ~0.6 MB of JSON; every
// public entry reads ONE shared copy emitted next to the bundles instead of
// inlining it into each of them. The private CommonJS test bundle has no
// `import.meta.url`, so it inlines the text. Either way the bytes are the
// committed file, which is what the data digest is computed over.
const COMPAT_DATA_ID = 'pandamstyle:compat-data';
const COMPAT_DATA_FILE = 'compat-data.v1.json';
const COMPAT_DATA_SOURCE = path.resolve(
  __dirname,
  'src/targets/data/compat-data.v1.json',
);
// CE-02.1 recognized property names (~0.1 MB of JSON), read only on an
// unsupported-property diagnostic; shipped the same way as the compat data.
const RECOGNIZED_ID = 'pandamstyle:recognized-properties';
const RECOGNIZED_FILE = 'recognized-properties.v1.json';
const RECOGNIZED_SOURCE = path.resolve(
  __dirname,
  'src/design-system/policy/recognized.v1.json',
);

function dataAsset({ id, file, source, inline, withDigest }) {
  return {
    name: `pandamstyle-data:${file}`,
    resolveId(request) {
      return request === id ? `\0${id}` : null;
    },
    load(request) {
      if (request !== `\0${id}`) return null;
      const bytes = fs.readFileSync(source);
      const text = bytes.toString('utf8');
      if (inline) {
        return [
          `export default function dataText() { return ${JSON.stringify(text)}; }`,
          // The test bundle hashes its inlined text at run time.
          ...(withDigest ? ['export const compatDataDigest = null;'] : []),
        ].join('\n');
      }
      this.emitFile({ type: 'asset', fileName: file, source: bytes });
      // The digest of exactly the bytes emitted next to the bundle, so the
      // first evaluation does not hash the file; a test checks it against the
      // shipped file.
      const digest =
        'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
      return [
        "import { readFileSync } from 'node:fs';",
        'export default function dataText() {',
        `  return readFileSync(new URL('./${file}', import.meta.url));`,
        '}',
        ...(withDigest
          ? [`export const compatDataDigest = ${JSON.stringify(digest)};`]
          : []),
      ].join('\n');
    },
  };
}

// V8 keeps a loaded module's source text for lazy compilation. One character
// above U+00FF makes that a two-byte string, which doubles what every process
// that imports the compiler retains (issue #130). Public bundles must stay
// one-byte: escape such characters in source (`'\u2264'`).
function oneByteSource() {
  return {
    name: 'pandamstyle-one-byte-source',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const at = chunk.code.search(/[\u0100-\u{10ffff}]/u);
        if (at === -1) continue;
        const line = chunk.code.slice(0, at).split('\n').length;
        this.error(
          `${chunk.fileName}:${line}: character U+${chunk.code
            .codePointAt(at)
            .toString(16)
            .toUpperCase()} makes the bundle source a two-byte string; escape it.`,
        );
      }
    },
  };
}

function compatData({ inline }) {
  return dataAsset({
    id: COMPAT_DATA_ID,
    file: COMPAT_DATA_FILE,
    source: COMPAT_DATA_SOURCE,
    inline,
    withDigest: true,
  });
}

function recognizedProperties({ inline }) {
  return dataAsset({
    id: RECOGNIZED_ID,
    file: RECOGNIZED_FILE,
    source: RECOGNIZED_SOURCE,
    inline,
    withDigest: false,
  });
}

// The CommonJS dependencies of the compiler. Imported from an ES module, each
// one makes Node start its lexer of CommonJS exports and read every file that
// the package re-exports, before any of them runs. A full compile kept about
// 4 MB more at its peak for it (#480). `require` returns the same instance
// without that work, at the same moment and from the same place.
const COMMONJS_DEPENDENCIES = new Set([
  '@babel/core',
  '@babel/parser',
  '@babel/preset-react',
  '@babel/preset-typescript',
  '@babel/traverse',
  '@babel/types',
  'postcss-value-parser',
]);

// Rollup asks `external` before any plugin, so the public bundles leave these
// to the plugin below. They stay outside the bundles either way.
const publicExternal = external.filter(
  (specifier) => !COMMONJS_DEPENDENCIES.has(specifier),
);

function requiredDependencies() {
  const prefix = '\0pandamstyle-require:';
  return {
    name: 'pandamstyle-required-dependencies',
    resolveId: (request) =>
      COMMONJS_DEPENDENCIES.has(request) ? prefix + request : null,
    load(id) {
      if (!id.startsWith(prefix)) return null;
      return {
        code: [
          "import { createRequire } from 'node:module';",
          'const require = createRequire(import.meta.url);',
          `export default require(${JSON.stringify(id.slice(prefix.length))});`,
        ].join('\n'),
        syntheticNamedExports: true,
      };
    },
  };
}

// Browserslist and its data, as files next to every bundle that resolves
// targets. No bundle, the private test bundle included, reads the packages of
// an installation (#425).
const TARGET_PACKAGES_ID = 'pandamstyle:target-packages';
let targetPackageFiles = null;

function targetPackages() {
  return {
    name: 'pandamstyle-target-packages',
    resolveId(request) {
      return request === TARGET_PACKAGES_ID ? `\0${TARGET_PACKAGES_ID}` : null;
    },
    load(request) {
      if (request !== `\0${TARGET_PACKAGES_ID}`) return null;
      targetPackageFiles ??= pinnedPackageFiles(__dirname);
      for (const [fileName, source] of Object.entries(targetPackageFiles))
        this.emitFile({ type: 'asset', fileName, source });
      return [
        "import { readFileSync } from 'node:fs';",
        "import { createRequire } from 'node:module';",
        'export function readTargetPackages() {',
        `  return JSON.parse(readFileSync(new URL('./${PACKAGES_FILE}', import.meta.url), 'utf8'));`,
        '}',
        'export function loadTargetPackage(name) {',
        `  return createRequire(import.meta.url)('./${BROWSERSLIST_FILE}')(name);`,
        '}',
      ].join('\n');
    },
  };
}

function agentTransportFallback() {
  return {
    name: 'pandamstyle-agent-transport-fallback',
    writeBundle() {
      const directory = path.resolve(rootDir, 'packages/agent/lib');
      fs.mkdirSync(directory, { recursive: true });
      // Read the freshly written public SDK in a new process on every build.
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          `import { writeFileSync } from 'node:fs';
           import { internalTransportError } from '@pandamstyle/compiler/agent/client';
           const line = JSON.stringify(internalTransportError());
           writeFileSync(process.argv[1], 'export default ' + JSON.stringify(line) + ';\\n');`,
          path.join(directory, 'transport-fallback.js'),
        ],
        { cwd: __dirname },
      );
    },
  };
}

// The MCP SDK declares ranges, so an exact pin would leave its closure to the
// date of an installation. The bundle holds the versions of yarn.lock, and the
// modules that the adapter does not reach, an HTTP server among them, stay out.
function agentMcpSdk() {
  return {
    name: 'pandamstyle-agent-mcp-sdk',
    renderChunk: (code) => ({
      // Only string and regular expression literals hold such characters.
      code: code.replace(
        /[^\0-\x7f]/g,
        (unit) => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'),
      ),
      map: null,
    }),
    generateBundle(_options, bundle) {
      const packages = new Map();
      for (const id of Object.values(bundle).flatMap((chunk) =>
        Object.entries(chunk.modules)
          .filter(([, { renderedLength }]) => renderedLength > 0)
          .map(([module]) => module),
      )) {
        const [, directory] =
          /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id) ?? [];
        if (directory == null || packages.has(directory)) continue;
        const { name, version, license } = JSON.parse(
          fs.readFileSync(path.join(directory, 'package.json'), 'utf8'),
        );
        const file = fs
          .readdirSync(directory)
          .find((entry) => /^licen[cs]e(?:\.|$)/i.test(entry));
        if (file == null) this.error(`${name} ships no licence text.`);
        const text = fs.readFileSync(path.join(directory, file), 'utf8');
        packages.set(
          directory,
          `${name} ${version} (${license})\n\n${text.trim()}\n`,
        );
      }
      this.emitFile({
        type: 'asset',
        fileName: 'mcp-sdk.LICENSES.txt',
        source: [...packages.values()].sort().join(`\n${'-'.repeat(72)}\n\n`),
      });
    },
  };
}

function plugins({ inlineCompatData = false } = {}) {
  return [
    // The private test bundle inlines the compat data text, which is UTF-8.
    // Only the public bundles are read as ES modules by a consumer's Node.
    ...(inlineCompatData ? [] : [oneByteSource(), requiredDependencies()]),
    compatData({ inline: inlineCompatData }),
    recognizedProperties({ inline: inlineCompatData }),
    targetPackages(),
    babel({
      babelHelpers: 'bundled',
      extensions,
      babelrc: false,
      configFile: false,
      presets: [
        ['@babel/preset-env', { targets: { node: '20' }, modules: false }],
        '@babel/preset-flow',
      ],
      // The owned engine uses Flow type predicates parsed by Hermes.
      plugins: [['babel-plugin-syntax-hermes-parser', { flow: 'detect' }]],
      include: includeGlobs,
    }),
    nodeResolve({
      preferBuiltins: true,
      extensions,
      allowExportsFolderMapping: true,
      rootDir,
    }),
    commonjs(),
    json({ exclude: [COMPAT_DATA_SOURCE, RECOGNIZED_SOURCE] }),
  ];
}

export default [
  {
    // Both entries must share the Project Service's private session identity.
    // The dependency runs from the agent entry to the service, never back.
    input: {
      index: './src/api/index.js',
      agent: './src/api/agent.js',
      'agent-client': './src/api/agent-client.js',
    },
    external: publicExternal,
    output: [
      {
        dir: './lib',
        format: 'es',
        hoistTransitiveImports: false,
        entryFileNames: '[name].mjs',
        chunkFileNames: '[name]-[hash].mjs',
      },
    ],
    plugins: [...plugins(), agentTransportFallback()],
  },
  {
    input: { 'mcp-sdk': '../agent/bundle/mcp-sdk.js' },
    external: /^node:/,
    output: [{ dir: '../agent/lib', format: 'es' }],
    plugins: [
      agentMcpSdk(),
      oneByteSource(),
      nodeResolve({ preferBuiltins: true, exportConditions: ['node'] }),
      commonjs(),
      json({ preferConst: true }),
    ],
  },
  {
    input: './src/api/config.js',
    plugins: plugins(),
    external: publicExternal,
    output: [{ file: './lib/config.mjs', format: 'es' }],
  },
  {
    input: './src/api/host.js',
    external: publicExternal,
    output: [{ file: './lib/host.mjs', format: 'es' }],
    plugins: plugins(),
  },
  {
    // CE-10.3: the worker that `host.mjs` starts beside itself.
    input: './src/project/resources/definition-worker.js',
    external: publicExternal,
    output: [{ file: './lib/definition-worker.mjs', format: 'es' }],
    plugins: plugins(),
  },
  {
    // Private evidence worker. Its dependency graph has no Project Service
    // or publication path.
    input: './src/project/candidate/evidence-worker.js',
    external: [...external, 'node:worker_threads'],
    output: [
      {
        file: '../../.pms-test-support/candidate-evidence-worker.mjs',
        format: 'es',
      },
    ],
    plugins: plugins({ inlineCompatData: true }),
  },
  {
    input: './src/project/candidate/compiler-load-worker.js',
    external: [...external, 'node:worker_threads'],
    output: [
      {
        file: '../../.pms-test-support/candidate-compiler-load-worker.mjs',
        format: 'es',
      },
      { file: './lib/candidate-compiler-load-worker.mjs', format: 'es' },
    ],
    plugins: plugins({ inlineCompatData: true }),
  },
  {
    input: './src/project/candidate/target-data-entry.js',
    external,
    output: [
      {
        file: '../../.pms-test-support/candidate-target-data-entry.mjs',
        format: 'es',
      },
      { file: './lib/candidate-target-data-entry.mjs', format: 'es' },
    ],
    plugins: plugins({ inlineCompatData: true }),
  },
  {
    // Tests use this private bundle instead of expanding the stable SDK root.
    input: '../../tests/support/compiler-inspection.js',
    external: inspectionExternal,
    output: [
      {
        file: '../../.pms-test-support/compiler-inspection.cjs',
        format: 'cjs',
        exports: 'named',
      },
    ],
    plugins: plugins({ inlineCompatData: true }),
  },
];
