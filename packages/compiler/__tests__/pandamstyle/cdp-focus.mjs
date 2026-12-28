/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-05.1 (#59): tabs to each control of a page with real key events, with
// forced colours emulated and not, and counts the pixels that focus paints
// around the control. `focus-treatment-test.js` runs it.
//
//   node cdp-focus.mjs <spec.json>   { browser, page, cases, profile }

import { spawn } from 'node:child_process';
import fs from 'node:fs';

const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const browser = spawn(
  spec.browser,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    `--user-data-dir=${spec.profile}`,
    '--remote-debugging-port=0',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
const exited = new Promise((resolve) => browser.once('exit', resolve));

function endpoint() {
  return new Promise((resolve, reject) => {
    let text = '';
    browser.once('error', reject);
    browser.once('exit', () => reject(new Error(text || 'the browser ended')));
    browser.stderr.on('data', (data) => {
      text += data;
      const found = /DevTools listening on (\S+)/.exec(text);
      if (found != null) resolve(found[1]);
    });
  });
}

async function main() {
  const socket = new WebSocket(await endpoint());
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 600,
    height: 200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  const tab = async () => {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', {
        type,
        key: 'Tab',
        code: 'Tab',
        windowsVirtualKeyCode: 9,
      });
    }
  };
  const shot = async (clip) =>
    (
      await send('Page.captureScreenshot', {
        format: 'png',
        clip: { ...clip, scale: 1 },
      })
    ).data;

  const readings = {};
  for (const forced of ['none', 'active']) {
    await send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: forced }],
    });
    readings[forced] = [];
    for (let i = 0; i < spec.cases; i++) {
      const clip = await evaluate(`show(${i})`);
      const before = await shot(clip);
      await evaluate('document.getElementById("before").focus()');
      await tab();
      const after = await shot(clip);
      readings[forced].push(
        await evaluate(`read(${JSON.stringify(before)}, '${after}')`),
      );
    }
  }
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
    browser.kill();
    process.stderr.write(`${error.stack ?? error}\n`, () => process.exit(1));
  },
);
