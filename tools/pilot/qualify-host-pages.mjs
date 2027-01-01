/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The pages of tools/pms/host-pages.mjs on Vite and on Rsbuild, with server
// rendering: one web and one server environment, below a base path.
//
//   node --experimental-vm-modules qualify-host-pages.mjs <vite|rsbuild> <report.json>
//
// Rsbuild needs that option to run a server bundle in development.
//
// It runs as a copy in an external consumer that has the archives installed,
// beside host-pages.mjs, host-css-identity.mjs and css-equivalence.cjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { BASE, qualifyHostPages } from './host-pages.mjs';
import { otherEngines } from './engines.mjs';
import { STYLE_POLICY } from './style-policy.mjs';

const consumer = path.dirname(fileURLToPath(import.meta.url));
const DESIGN = 'design.pandamstyle.js';
const PANDAMSTYLE = { definition: './design/system.js', roots: ['src'] };
const ROUTES = ['/', '/lazy'];
// Where the files of the host are, when it is not below the base path.
const PREFIX = 'asset-prefix.txt';
const prefixOf = (root) => fs.readFileSync(path.join(root, PREFIX), 'utf8');
const withPrefix = (prefix) => ({
  path: `${prefix}/`,
  files: { [PREFIX]: prefix },
});
const MARK = '<!--page-->';

const FILES = {
  'package.json': '{"private":true,"type":"module"}\n',
  [PREFIX]: '',
  'src/App.jsx': `import { lazy, startTransition, Suspense, useState } from 'react';
import Page from './Page.jsx';
const Lazy = lazy(() => import('./Lazy.jsx'));
export default function App({ route }) {
  const [at, setAt] = useState(route);
  const nav = <button id="to-lazy" onClick={() => startTransition(() => setAt('/lazy'))}>lazy</button>;
  return <Suspense fallback={null}>{at === '/lazy' ? <Lazy /> : <Page nav={nav} />}</Suspense>;
}
`,
  'src/entry-client.jsx': `import { hydrateRoot } from 'react-dom/client';
import App from './App.jsx';
const root = document.querySelector('#root');
hydrateRoot(root, <App route={root.dataset.route} />, { onRecoverableError: (error) => console.error(error) });
`,
  'src/entry-server.jsx': `import { prerenderToNodeStream } from 'react-dom/static';
import App from './App.jsx';
export async function render(route) {
  const { prelude } = await prerenderToNodeStream(<App route={route} />);
  let html = '';
  for await (const chunk of prelude) html += chunk;
  return html;
}
`,
};

const documentWith = (entry) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>pages</title><link rel="icon" href="data:," /></head>
<body><div id="root" data-route="route-of-the-page">${MARK}</div>${entry}</body></html>
`;

const fill = (template, route, html) => {
  assert.ok(template.includes(MARK), 'the document has no place for the page');
  return template.replace('route-of-the-page', route).replace(MARK, () => html);
};

/** The route of a request for a page, or null for another file. */
const routeOf = (url) => {
  const { pathname } = new URL(url, 'http://host.invalid');
  const route = pathname.replace(BASE, '').replace(/\/$/, '') || '/';
  return pathname.startsWith(BASE) && ROUTES.includes(route) ? route : null;
};

async function listen(server, close = () => {}) {
  // Before each other listener, so that no answer of a host is without it.
  server.prependListener('request', (request, response) =>
    response.setHeader('content-security-policy', STYLE_POLICY),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    async stop() {
      await close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const sendPage = (response, page) =>
  page.then(
    (html) => {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(html);
    },
    (error) => {
      response.writeHead(500);
      response.end(String(error?.stack ?? error));
    },
  );

const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
};

/**
 * Files of `directory` below the base path or the prefix, and pages when `render`
 * is given.
 */
function serve(directory, prefix, render) {
  return listen(
    http.createServer((request, response) => {
      const { pathname } = new URL(request.url, 'http://host.invalid');
      const route = routeOf(request.url);
      if (route != null && render)
        return void sendPage(response, render(route));
      const from = route == null && prefix !== '' ? prefix : BASE;
      const file = path.join(
        directory,
        path.normalize(pathname.slice(from.length)),
        route == null ? '' : 'index.html',
      );
      if (
        !pathname.startsWith(from + (route === '/' ? '' : '/')) ||
        !fs.existsSync(file)
      ) {
        response.writeHead(404);
        return void response.end();
      }
      response.writeHead(200, {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      });
      response.end(fs.readFileSync(file));
    }),
  );
}

// Each build gives other server modules, and a chunk can keep its name. A new
// directory for each load, because this process keeps the modules of the last one.
let loads = 0;
function load(root, entry) {
  const copy = path.join(root, `running-${++loads}`);
  fs.cpSync(path.join(root, 'dist/server'), copy, { recursive: true });
  return import(pathToFileURL(path.join(copy, entry)).href);
}

/** What both hosts do with a finished build. */
function production(root, client, entry) {
  const renderer = async () => {
    const template = fs.readFileSync(
      path.join(root, client, 'index.html'),
      'utf8',
    );
    const { render } = await load(root, entry);
    return async (route) => fill(template, route, await render(route));
  };
  return {
    start: async () =>
      serve(path.join(root, client), prefixOf(root), await renderer()),
    // The pages written as files: the server only reads them.
    async startStatic() {
      const render = await renderer();
      const site = path.join(root, 'site');
      fs.rmSync(site, { recursive: true, force: true });
      fs.cpSync(path.join(root, client), site, { recursive: true });
      for (const route of ROUTES) {
        fs.mkdirSync(path.join(site, route), { recursive: true });
        fs.writeFileSync(
          path.join(site, route, 'index.html'),
          await render(route),
        );
      }
      return serve(site, prefixOf(root));
    },
  };
}

/**
 * Who asks for a page load in development: the message of Vite, the functions
 * that sent it and the files that the watcher named since the last one. Vite
 * keeps a message until a page connects, so this starts before the server does.
 */
function reloadRecord(root) {
  const asked = [];
  let changes = [];
  const plugin = {
    name: 'record-of-page-loads',
    enforce: 'pre',
    configureServer({ environments, watcher }) {
      const { hot } = environments.client;
      const send = hot.send.bind(hot);
      hot.send = (...message) => {
        if (message[0]?.type === 'full-reload') {
          const callers = new Error().stack
            .split('\n')
            .slice(2, 8)
            .map((line) => line.trim().replace(`file://${consumer}/`, ''));
          asked.push(
            `${JSON.stringify(message[0])}, after [${changes.join(', ')}]\n    ${callers.join('\n    ')}`,
          );
          changes = [];
        }
        return send(...message);
      };
      watcher.on('all', (event, file) =>
        changes.push(
          `${event} ${path.relative(root, file).split(path.sep).join('/')}`,
        ),
      );
    },
  };
  return { plugin, reloads: () => [...asked] };
}

async function viteHost(root) {
  const { createBuilder, createServer } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  const { pandamstyle } = await import('@pandamstyle/vite');
  const config = () => ({
    configFile: false,
    root,
    base: `${prefixOf(root) || BASE}/`,
    logLevel: 'error',
    plugins: [react(), pandamstyle(PANDAMSTYLE)],
  });
  const template = documentWith(
    '<script type="module" src="/src/entry-client.jsx"></script>',
  );
  return {
    files: { ...FILES, 'index.html': template },
    async dev() {
      const server = http.createServer((request, response) => {
        const route = routeOf(request.url);
        if (route == null) return void vite.middlewares(request, response);
        sendPage(
          response,
          (async () => {
            const html = await vite.transformIndexHtml(request.url, template);
            const page = await vite
              .ssrLoadModule('/src/entry-server.jsx')
              .then(({ render }) => render(route))
              // The document keeps the client of Vite, which shows the error and
              // loads the page again after the correction.
              .catch(() => {
                response.statusCode = 500;
                return '';
              });
            return fill(html, route, page);
          })(),
        );
      });
      const { plugin, reloads } = reloadRecord(root);
      const settings = config();
      const vite = await createServer({
        ...settings,
        plugins: [plugin, ...settings.plugins],
        appType: 'custom',
        server: { middlewareMode: true, hmr: { server } },
      });
      return { ...(await listen(server, () => vite.close())), reloads };
    },
    async build() {
      const builder = await createBuilder({
        ...config(),
        builder: { sharedPlugins: true },
        environments: {
          client: { build: { outDir: 'dist/client' } },
          ssr: {
            build: {
              outDir: 'dist/server',
              rolldownOptions: { input: 'src/entry-server.jsx' },
            },
          },
        },
      });
      await builder.buildApp();
    },
    // The pages are not below the base of Vite then.
    prefix: withPrefix('/cdn'),
    ...production(root, 'dist/client', 'entry-server.js'),
  };
}

async function rsbuildHost(root) {
  const { createRsbuild } = await import('@rsbuild/core');
  const { pluginReact } = await import('@rsbuild/plugin-react');
  const { pandamstyle } = await import('@pandamstyle/rsbuild');
  const create = (mode) => {
    const assetPrefix = prefixOf(root) || undefined;
    return createRsbuild({
      cwd: root,
      rsbuildConfig: {
        mode,
        logLevel: 'error',
        plugins: [pluginReact(), pandamstyle(PANDAMSTYLE)],
        server: { base: BASE, middlewareMode: true },
        dev: { lazyCompilation: false, assetPrefix },
        output: { assetPrefix },
        environments: {
          web: {
            source: { entry: { index: './src/entry-client.jsx' } },
            html: { template: './index.html' },
            output: { distPath: { root: 'dist/client' } },
          },
          node: {
            source: { entry: { index: './src/entry-server.jsx' } },
            output: { target: 'node', distPath: { root: 'dist/server' } },
          },
        },
      },
    });
  };
  return {
    files: { ...FILES, 'index.html': documentWith('') },
    async dev() {
      const rsbuild = await (await create('development')).createDevServer();
      const { web, node } = rsbuild.environments;
      const server = http.createServer((request, response) => {
        const route = routeOf(request.url);
        if (route == null) return void rsbuild.middlewares(request, response);
        sendPage(
          response,
          (async () => {
            const { render } = await node.loadBundle('index');
            const html = await web.getTransformedHtml('index');
            return fill(html, route, await render(route));
          })(),
        );
      });
      rsbuild.connectWebSocket({ server });
      const listening = await listen(server, () => rsbuild.close());
      await rsbuild.afterListen();
      return listening;
    },
    async build() {
      const rsbuild = await create('production');
      // The error of a failed build has no text of its own.
      const errors = [];
      rsbuild.onAfterBuild(({ stats }) => {
        errors.push(
          ...(stats?.toJson({ all: false, errors: true }).errors ?? []).map(
            ({ message }) => message,
          ),
        );
      });
      const result = await rsbuild.build().catch((error) => {
        throw new Error([error.message, ...errors].join('\n'));
      });
      await result.close();
      assert.deepEqual(errors, []);
    },
    // In development, Rsbuild serves no file outside the base path.
    prefix: withPrefix(`${BASE}/cdn`),
    ...production(root, 'dist/client', 'index.js'),
  };
}

async function main() {
  const [name, output] = process.argv.slice(2);
  const hosts = { vite: viteHost, rsbuild: rsbuildHost };
  assert.ok(
    Object.hasOwn(hosts, name) && output,
    'usage: <vite|rsbuild> <report.json>',
  );
  const root = path.join(consumer, `host-pages-${name}`);
  fs.rmSync(root, { recursive: true, force: true });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  assert.ok(
    process.env.PMS_CHROMIUM,
    'PMS_CHROMIUM names the qualified browser',
  );
  const chrome = await chromium.launch({
    executablePath: process.env.PMS_CHROMIUM,
    headless: true,
    chromiumSandbox: true,
  });
  const browser = {
    newPage: ({ javaScript }) =>
      chrome.newPage({ javaScriptEnabled: javaScript }),
    colorScheme: (page, colorScheme) => page.emulateMedia({ colorScheme }),
    beforeScripts: (page, script) => page.addInitScript(script),
  };
  let report;
  let others;
  try {
    others = await otherEngines();
    fs.mkdirSync(root, { recursive: true });
    const host = await hosts[name](root);
    report = await qualifyHostPages({
      host: { name, root, design: DESIGN, write, ...host },
      browser,
      engines: others.engines,
      log: (line) => console.log(line),
    });
    report.node = process.version;
    fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await others?.close();
    await chrome.close();
  }
}

main().then(
  // An owner that stays open must not keep a finished run alive.
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
