/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The server of the `ssr` page: it renders each request for a route, and serves
// the files of the client build. It prints its origin when it listens.
//
//   CSP=<policy> node server.mjs

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderRoute } from './dist-server/render.js';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const ENTRY = '/client/entry-client.js';
const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
};

// The judge asks for the documents by the names of the reference.
const NAMES = { '/reference.html': '/', '/route.html': '/settings' };

const server = http.createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://host.invalid');
  const headers = {
    'content-security-policy': process.env.CSP,
    'cache-control': 'no-store',
  };
  if (NAMES[pathname] != null) {
    response.writeHead(302, { ...headers, location: NAMES[pathname] }).end();
    return;
  }
  // The browser asks for it; the pages have none.
  if (pathname === '/favicon.ico') {
    response.writeHead(204, headers).end();
    return;
  }
  const html = renderRoute(pathname, ENTRY);
  if (html != null) {
    response.writeHead(200, { ...headers, 'content-type': TYPES['.html'] });
    response.end(html);
    return;
  }
  const file = path.join(dist, path.normalize(pathname));
  if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) {
    response.writeHead(404, headers).end();
    return;
  }
  response.writeHead(200, {
    ...headers,
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
  });
  response.end(fs.readFileSync(file));
});
server.listen(0, '127.0.0.1', () =>
  console.log(`http://127.0.0.1:${server.address().port}`),
);
