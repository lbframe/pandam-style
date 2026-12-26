/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A behavior check that a project could declare: it opens a page in a real
 * browser, presses its button, and reads the color that the browser computed.
 * The tests copy this file to their project, so it imports nothing else.
 *
 * Usage: node dev-check-browser.mjs <browser> <url> <expected color>
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [executable, url, expected] = process.argv.slice(2);
const { PANDAMSTYLE_CHECK_REPORT: reportFile } = process.env;
const profile = path.join(path.dirname(reportFile), 'profile');

const browser = spawn(
  executable,
  [
    '--headless',
    '--disable-gpu',
    '--no-first-run',
    // The browser has no sandbox for root. Any other user keeps it.
    ...(process.getuid() === 0 ? ['--no-sandbox'] : []),
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    'about:blank',
  ],
  { stdio: ['ignore', 'inherit', 'inherit'] },
);

async function until(read) {
  for (;;) {
    const value = await read().catch(() => null);
    if (value) return value;
    await delay(25);
  }
}

async function main() {
  const port = await until(async () => {
    const text = await fs.readFile(
      path.join(profile, 'DevToolsActivePort'),
      'utf8',
    );
    return text.includes('\n') && text.split('\n')[0];
  });
  const endpoint = `http://127.0.0.1:${port}/json`;
  const [identity, page] = await Promise.all([
    until(async () => (await fetch(`${endpoint}/version`)).json()),
    until(async () =>
      (await (await fetch(endpoint)).json()).find(
        ({ type }) => type === 'page',
      ),
    ),
  ]);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) =>
    socket.addEventListener('open', resolve, { once: true }),
  );
  const waiting = new Map();
  socket.addEventListener('message', ({ data }) => {
    const { id, result } = JSON.parse(data);
    waiting.get(id)?.(result);
  });
  let last = 0;
  const send = (method, params) =>
    new Promise((resolve) => {
      last += 1;
      waiting.set(last, resolve);
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true })).result
      .value;

  await send('Page.navigate', { url });
  await until(() =>
    evaluate("document.querySelector('button')?.className !== undefined"),
  );
  const color = "getComputedStyle(document.querySelector('button')).color";
  const before = await evaluate(color);
  await evaluate("document.querySelector('button').click()");
  const after = await evaluate(color);
  console.log(`before ${before}, after ${after}`);

  const [product, version] = identity.Browser.split('/');
  await fs.writeFile(
    reportFile,
    JSON.stringify({
      status: 'completed',
      verdict: before !== after && after === expected ? 'pass' : 'fail',
      limitations: ['One page and one press.'],
      browser: { product, version },
    }),
  );
}

main().then(() => {
  // The host ends the browser with this program.
  browser.unref();
  process.exit(0);
});
