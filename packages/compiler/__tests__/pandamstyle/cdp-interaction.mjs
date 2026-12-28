/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Acts on native controls with real input events over the browser's debugging
// protocol: a selection, a click, a drag of the resize handle, a touch scroll
// and the Tab key.
//
//   node cdp-interaction.mjs <browser> <spec.json>
//
// The spec holds `page` (a file), `scenes` (a count) and `electron` (the main
// script, when the browser is Electron). The page defines `show(scene, side)`,
// which returns the points to act on, `computed()`, `state()` and `focus()`.
// Standard output gets one record per scene and side.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const [executable, specFile] = process.argv.slice(2);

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
  const profile = `--user-data-dir=${path.join(path.dirname(specFile), 'profile')}`;
  const debug = '--remote-debugging-port=0';
  const browser = spawn(
    executable,
    spec.electron == null
      ? [
          '--headless',
          '--disable-gpu',
          '--no-first-run',
          profile,
          debug,
          'about:blank',
        ]
      : ['--no-sandbox', '--disable-gpu', profile, debug, spec.electron],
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
  const mouse = (type, { x, y }, more = {}) =>
    send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      clickCount: 1,
      ...more,
    });
  const click = async (at, clickCount = 1) => {
    for (let count = 1; count <= clickCount; count++) {
      await mouse('mousePressed', at, { clickCount: count, buttons: 1 });
      await mouse('mouseReleased', at, { clickCount: count });
    }
  };
  const drag = async (from, to) => {
    await mouse('mouseMoved', from, { button: 'none' });
    await mouse('mousePressed', from, { buttons: 1 });
    for (const step of [0.5, 1]) {
      const at = {
        x: from.x + (to.x - from.x) * step,
        y: from.y + (to.y - from.y) * step,
      };
      await mouse('mouseMoved', at, { buttons: 1 });
    }
    await mouse('mouseReleased', to);
  };
  // The browser takes a new scroller into account a frame after it is drawn.
  const frames = () =>
    evaluate(
      'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))',
    );
  const swipe = async ({ x, y }, dx, dy) => {
    for (const step of [-1, -0.3, 0.3, 1]) {
      await send('Input.dispatchTouchEvent', {
        type: step === -1 ? 'touchStart' : 'touchMove',
        touchPoints: [{ x: x + dx * step, y: y + dy * step }],
      });
    }
    await send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await frames();
  };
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

  let targetId;
  if (spec.electron == null) {
    ({ targetId } = await send('Target.createTarget', { url: 'about:blank' }));
  } else {
    while (targetId == null) {
      const { targetInfos } = await send('Target.getTargets');
      targetId = targetInfos.find((t) => t.type === 'page')?.targetId;
    }
  }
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
  const version = await send('Browser.getVersion').catch(() => null);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 800,
    height: 600,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });

  const records = [];
  for (let scene = 0; scene < spec.scenes; scene++) {
    for (const side of ['ours', 'plain']) {
      const at = await evaluate(`show(${scene}, '${side}')`);
      const record = { computed: await evaluate('computed()') };
      // Selection: a double click on a word, then a drag across the line.
      record.words = [];
      for (const word of at.words) {
        await evaluate('getSelection().removeAllRanges()');
        await click(word, 2);
        record.words.push(await evaluate('String(getSelection())'));
      }
      await evaluate('getSelection().removeAllRanges()');
      await drag(at.line.from, at.line.to);
      record.dragged = await evaluate('String(getSelection())');
      await evaluate('getSelection().removeAllRanges()');
      await evaluate('clicks.length = 0');
      for (const point of at.clicks) await click(point);
      for (const handle of at.handles) {
        await drag(handle, {
          x: handle.x + 40,
          y: handle.y + 30,
        });
      }
      // A swipe up, then a swipe left: each scrolls only where it may.
      await frames();
      await swipe(at.scroller, 0, -20);
      await swipe(at.scroller, -20, 0);
      record.state = await evaluate('state()');
      record.focus = [];
      await evaluate(
        'document.activeElement.blur(), getSelection().removeAllRanges(), start.focus()',
      );
      for (let stop = 0; stop < at.stops; stop++) {
        await tab();
        record.focus.push(await evaluate('focus()'));
      }
      records.push(record);
    }
  }
  sessionId = undefined;
  send('Browser.close').catch(() => {});
  await exited;
  return { product: version?.product ?? null, records };
}

main().then(
  (result) => {
    process.stdout.write(JSON.stringify(result), () => process.exit(0));
  },
  (error) => {
    process.stderr.write(`${error.stack ?? error}\n`, () => process.exit(1));
  },
);
