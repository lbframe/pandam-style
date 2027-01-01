/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Loads a page in a window that has the focus before the page starts, and gives
// the value of an expression as JSON. `--dump-dom` cannot: the browser gives its
// window the focus at any moment of the load, or after the page is read (#553),
// and a focused element matches `:focus-visible` only then.
//
//   node cdp-read.mjs <browser> <profile> <width,height> <page> <expression>
//
// Every step follows an event of the browser: nothing here depends on how long
// something takes.

import { spawn } from 'node:child_process';

const [executable, profile, size, page, expression] = process.argv.slice(2);

/** The debugging endpoint, which the browser prints once it listens. */
const endpointOf = (browser) =>
  new Promise((resolve, reject) => {
    let log = '';
    browser.once('error', reject);
    browser.stderr.on('data', (chunk) => {
      log = `${log}${chunk}`.slice(-4096);
      const found = /DevTools listening on (ws:\/\/\S+)\s/.exec(log);
      if (found != null) resolve(found[1]);
    });
    browser.once('exit', () =>
      reject(new Error(`the browser ended early: ${log}`)),
    );
  });

async function main() {
  const browser = spawn(
    executable,
    [
      '--headless',
      '--disable-gpu',
      '--no-first-run',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const exited = new Promise((resolve) => browser.once('exit', resolve));
  const socket = new WebSocket(await endpointOf(browser));
  await new Promise((resolve) =>
    socket.addEventListener('open', resolve, { once: true }),
  );
  const answers = new Map();
  const events = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id == null) events.get(message.method)?.(message.params);
    else answers.get(message.id)?.(message);
    answers.delete(message.id);
  });
  let last = 0;
  let sessionId;
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      last += 1;
      answers.set(last, ({ result, error }) =>
        error == null ? resolve(result) : reject(new Error(error.message)),
      );
      socket.send(JSON.stringify({ id: last, method, params, sessionId }));
    });

  const { targetId } = await send('Target.createTarget', {
    url: 'about:blank',
  });
  ({ sessionId } = await send('Target.attachToTarget', {
    targetId,
    flatten: true,
  }));
  const [width, height] = size.split(',').map(Number);
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.enable');
  const loaded = new Promise((resolve) =>
    events.set('Page.loadEventFired', resolve),
  );
  await send('Page.navigate', { url: `file://${page}` });
  await loaded;
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
  });
  if (exceptionDetails != null)
    throw new Error(exceptionDetails.exception?.description ?? expression);
  // The browser ends itself: the test group sends it no signal.
  sessionId = undefined;
  send('Browser.close').catch(() => {});
  await exited;
  return result.value;
}

main().then(
  (value) => {
    process.stdout.write(JSON.stringify(value), () => process.exit(0));
  },
  (error) => {
    process.stderr.write(`${error.stack}\n`, () => process.exit(1));
  },
);
