/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The pages of host-pages.mjs on Next, below a base path, for the qualifiers
// that have an external consumer with the packed packages:
//
//   node tools/pms/qualify-next-pages.mjs <consumer> <webpack|turbopack> <output> [node]
//
// `webpack` is `next dev` and `next build` with webpack. `turbopack` is
// semantic-dev development and strict production. `node` runs Next.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import browserTooling from './browser.js';
import { otherEngines } from './engines.mjs';
import { BASE, qualifyHostPages } from './host-pages.mjs';
import nextBrowserProfile from './next-browser-profile.js';
import { qualifyNextWorkspace } from './next-workspace.mjs';
import { STYLE_POLICY } from './style-policy.mjs';

const DESIGN = 'design.js';

const configOf = (
  mode,
  { experimental = '', assetPrefix = '' } = {},
) => `import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';
import { withPandamStyle } from '@pandamstyle/next';
export default (phase, context) => withPandamStyle({
  definition: './design/system.js', roots: ['src'],
  ${
    mode === 'webpack'
      ? "backend: 'webpack',"
      : "backend: 'turbopack', publicationMode: phase === PHASE_DEVELOPMENT_SERVER ? 'semantic-dev' : 'strict',"
  }
})({
  basePath: '${BASE}',${assetPrefix && ` assetPrefix: '${assetPrefix}',`}
  headers: async () => [
    { source: '/:path*', headers: [{ key: 'Content-Security-Policy', value: ${JSON.stringify(STYLE_POLICY)} }] },
  ],
  devIndicators: false,
  experimental: { cpus: 2${experimental} },
})(phase, context);
`;

const files = (mode) => ({
  'package.json': '{"private":true,"type":"module"}\n',
  'next.config.mjs': configOf(mode),
  'app/layout.jsx': `export default function Layout({ children }) {
  return <html lang="en" suppressHydrationWarning><head><link rel="icon" href="data:," /></head><body>{children}</body></html>;
}
`,
  'app/page.jsx': `import Link from 'next/link';
import Page from '../src/Page.jsx';
export default function Route() { return <Page nav={<Link id="to-lazy" href="/lazy" prefetch={false}>lazy</Link>} />; }
`,
  'app/lazy/page.jsx': `import Lazy from '../../src/Lazy.jsx';
export default function Route() { return <Lazy />; }
`,
});

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

function nextHost({ root, mode, node, output, modules = 'node_modules' }) {
  const next = `${modules}/next/dist/bin/next`;
  const owner = `${modules}/@pandamstyle/next/src/cli.js`;
  const command =
    mode === 'webpack'
      ? { dev: [next, 'dev', '--webpack'], build: [next, 'build', '--webpack'] }
      : {
          dev: [owner, 'dev', '--turbopack'],
          build: [owner, 'build', '--turbopack'],
        };
  const { NODE_PATH: _, ...environment } = process.env;
  let launches = 0;
  const launch = (args) => {
    const child = spawn(node, args, {
      cwd: root,
      env: { ...environment, NEXT_TELEMETRY_DISABLED: '1', CI: '1' },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = path.join(output, `next-${++launches}-${args[1]}.log`);
    let text = '';
    const record = (bytes) => {
      text += bytes;
      fs.appendFileSync(log, bytes);
    };
    child.stdout.on('data', record);
    child.stderr.on('data', record);
    const ended = new Promise((resolve) =>
      child.on('close', (code, signal) => resolve({ code, signal })),
    );
    const signal = (name) => {
      try {
        process.kill(-child.pid, name);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    };
    return { child, ended, signal, text: () => text };
  };
  const serve = async (args) => {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = launch([...args, '-H', '127.0.0.1', '-p', String(port)]);
    const stop = async () => {
      server.signal('SIGTERM');
      const kill = setTimeout(() => server.signal('SIGKILL'), 10000);
      await server.ended;
      clearTimeout(kill);
    };
    // Any answer: the checks look at what it is.
    for (const end = performance.now() + 60000; ; ) {
      if (server.child.exitCode != null || performance.now() > end) {
        await stop();
        throw new Error(`Next does not serve:\n${server.text().slice(-4000)}`);
      }
      const answered = await fetch(origin + BASE, {
        signal: AbortSignal.timeout(20000),
      }).then(
        () => true,
        () => false,
      );
      if (answered) return { origin, stop };
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  return {
    files: files(mode),
    // Turbopack takes the files of a definition from the transport and names
    // them itself. It also reads an MDX page, with these files.
    ...(mode === 'turbopack'
      ? {
          prefix: {
            // Next answers below a prefix that is a path.
            path: '/cdn/_next/static/media/',
            files: {
              'next.config.mjs': configOf(mode, { assetPrefix: '/cdn' }),
            },
          },
          mdx: {
            'next.config.mjs': configOf(mode, {
              experimental: ', mdxRs: true',
            }),
            'mdx-components.js':
              'export const useMDXComponents = (components) => components;\n',
          },
        }
      : {}),
    dev: () => serve(command.dev),
    async build() {
      const build = launch(command.build);
      const { code } = await build.ended;
      // Turbopack writes the whole result of the compiler.
      assert.equal(code, 0, build.text().slice(-40000));
    },
    start: () => serve([next, 'start']),
    // What the second build finds of the first one.
    cache: () =>
      fs
        .readdirSync(path.join(root, '.next/cache'))
        .filter((name) => /^(webpack|turbopack)$/.test(name)),
  };
}

async function main() {
  const [from, mode, to, node = process.execPath] = process.argv.slice(2);
  assert.ok(
    from && to && ['webpack', 'turbopack'].includes(mode),
    'usage: <consumer> <webpack|turbopack> <output> [node]',
  );
  const consumer = fs.realpathSync(from);
  const output = path.resolve(to);
  fs.mkdirSync(output, { recursive: true });
  const { executable } = browserTooling.qualifyBrowser({
    executable: browserTooling.nextBrowserExecutable(),
  });
  const { default: puppeteer } = await import(
    pathToFileURL(
      createRequire(path.join(consumer, 'package.json')).resolve(
        'puppeteer-core',
      ),
    ).href
  );
  const profile = await nextBrowserProfile.createNextBrowserProfile(output);
  const root = `${consumer}-pages-${mode}`;
  let chrome;
  let others;
  try {
    others = await otherEngines();
    chrome = await puppeteer.launch({
      executablePath: executable,
      headless: true,
      userDataDir: profile.userDataDir,
    });
    const browser = {
      async newPage({ javaScript }) {
        // A context of its own: nothing comes from the cache of another page.
        const context = await chrome.createBrowserContext();
        const page = await context.newPage();
        page.once('close', () => context.close().catch(() => {}));
        await page.setJavaScriptEnabled(javaScript);
        return page;
      },
      colorScheme: (page, value) =>
        page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]),
      beforeScripts: (page, script) => page.evaluateOnNewDocument(script),
    };
    // Turbopack reads no package outside the project, so this one has its own
    // directory of packages: the same files, by hard links.
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root);
    const copied = spawnSync('cp', [
      '-al',
      path.join(consumer, 'node_modules'),
      path.join(root, 'node_modules'),
    ]);
    assert.equal(copied.status, 0, String(copied.stderr));
    const write = (file, text) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    const version = spawnSync(node, ['--version'], {
      encoding: 'utf8',
    }).stdout.trim();
    const pages = await qualifyHostPages({
      host: {
        name: `next-${mode}`,
        root,
        design: DESIGN,
        write,
        // Once: a refusal and a file do not depend on Node.
        contracts: version === process.version,
        ...nextHost({ root, mode, node, output }),
      },
      browser,
      engines: others.engines,
      log: (line) => console.log(line),
    });
    const logs = path.join(output, 'workspace');
    fs.mkdirSync(logs, { recursive: true });
    const report = {
      node: version,
      ...pages,
      // Once too: a repository with workspaces (#580).
      ...(version === process.version
        ? {
            workspace: await qualifyNextWorkspace({
              consumer,
              mode,
              hostOf: (place) =>
                nextHost({ ...place, mode, node, output: logs }),
            }),
          }
        : {}),
    };
    fs.writeFileSync(
      path.join(output, 'host-pages.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
  } finally {
    await others?.close();
    await chrome?.close();
    await profile.cleanup();
    if (process.env.PMS_KEEP_NEXT_QUALIFICATION_TMP !== '1')
      fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
