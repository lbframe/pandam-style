/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Reads a page in each of its states, over the browser's debugging protocol: a
// pointer state such as `:hover` needs a real pointer, which `--dump-dom` has
// not.
//
//   node cdp-states.mjs <browser> <spec.json>
//
// The spec holds `page` (a file), `scenes` (a count) and `states`, each a
// `{ viewport: [width, height], wrapper, hover }`. The page defines `ready` (a
// promise), `show(scene, side, wrapper)`, which returns the centre of the
// styled box, and `read()`. Standard output gets one reading per state, scene
// and side.
//
// Every step follows an event of the browser: nothing here depends on how long
// something takes.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const [executable, specFile] = process.argv.slice(2);

/** The debugging endpoint, which the browser prints once it listens. */
const endpointOf = (browser) =>
  new Promise((resolve, reject) => {
    let log = '';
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
  const spec = JSON.parse(await fs.readFile(specFile, 'utf8'));
  const browser = spawn(
    executable,
    [
      '--headless',
      '--disable-gpu',
      '--no-first-run',
      `--user-data-dir=${path.join(path.dirname(specFile), 'profile')}`,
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
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails != null) {
      throw new Error(exceptionDetails.exception?.description ?? expression);
    }
    return result.value;
  };
  const point = (x, y) =>
    send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });

  const { targetId } = await send('Target.createTarget', {
    url: 'about:blank',
  });
  ({ sessionId } = await send('Target.attachToTarget', {
    targetId,
    flatten: true,
  }));
  await send('Page.enable');
  const loaded = new Promise((resolve) =>
    events.set('Page.loadEventFired', resolve),
  );
  await send('Page.navigate', { url: `file://${spec.page}` });
  await loaded;
  await evaluate('window.ready.then(() => true)');

  const readings = [];
  for (const { viewport, wrapper, hover } of spec.states) {
    const [width, height] = viewport;
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (let scene = 0; scene < spec.scenes; scene++) {
      for (const side of ['ours', 'plain']) {
        const at = await evaluate(
          `show(${scene}, '${side}', ${JSON.stringify(wrapper)})`,
        );
        // Away first: the pointer must move for the new box to be hovered.
        await point(width - 1, height - 1);
        if (hover) await point(at.x, at.y);
        readings.push(await evaluate('read()'));
      }
    }
  }
  // The browser ends itself: the test group sends it no signal.
  sessionId = undefined;
  send('Browser.close').catch(() => {});
  await exited;
  return readings;
}

main().then(
  (readings) => {
    process.stdout.write(JSON.stringify(readings), () => process.exit(0));
  },
  (error) => {
    process.stderr.write(`${error.stack ?? error}\n`, () => process.exit(1));
  },
);
