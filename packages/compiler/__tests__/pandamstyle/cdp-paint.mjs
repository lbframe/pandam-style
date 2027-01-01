/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Compares what a page paints for two versions of the same boxes, pixel by
// pixel, over the browser's debugging protocol.
//
//   node cdp-paint.mjs <browser> <spec.json>
//
// The spec holds `page` (a file), `size` ([width, height] of the picture),
// `tiles` (`[x, y, width, height]` for each case), `states`, each a
// `{ width, state }` with the width of the window, and `flags`, more arguments of
// the browser. The page defines
// `show(side, state)`, `side` being 'ours', 'plain' or 'bare' (no style at
// all), `computed()`, one text for each tile with the computed styles of its
// boxes, and `ready`, a promise. Standard output gets, for each state and tile,
// `[differing pixels, largest channel difference, pixels that the style
// changed, whether both sides have the same computed styles]`.
//
// Every step follows an event of the browser: nothing here depends on how long
// something takes.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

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

/** The pixels of an 8-bit PNG without interlacing, as a browser writes it. */
function decode(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || channels == null || png[28] !== 0) {
    throw new Error('unexpected PNG format');
  }
  const parts = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') {
      parts.push(png.subarray(at + 8, at + 8 + length));
    }
    at += length + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const at = y * stride + i;
      const left = i < channels ? 0 : data[at - channels];
      const up = y === 0 ? 0 : data[at - stride];
      const corner = y === 0 || i < channels ? 0 : data[at - stride - channels];
      let base = 0;
      if (filter === 1) base = left;
      else if (filter === 2) base = up;
      else if (filter === 3) base = (left + up) >> 1;
      else if (filter === 4) {
        const guess = left + up - corner;
        const [a, b, c] = [left, up, corner].map((v) => Math.abs(guess - v));
        base = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      data[at] = raw[y * (stride + 1) + 1 + i] + base;
    }
  }
  return { width, channels, data };
}

function compare(a, b, [x, y, width, height]) {
  let count = 0;
  let largest = 0;
  for (let row = y; row < y + height; row++) {
    for (let column = x; column < x + width; column++) {
      const at = (row * a.width + column) * a.channels;
      let difference = 0;
      for (let i = 0; i < a.channels; i++) {
        difference = Math.max(
          difference,
          Math.abs(a.data[at + i] - b.data[at + i]),
        );
      }
      if (difference > 0) count++;
      largest = Math.max(largest, difference);
    }
  }
  return [count, largest];
}

async function main() {
  const spec = JSON.parse(await fs.readFile(specFile, 'utf8'));
  const browser = spawn(
    executable,
    [
      '--headless',
      '--disable-gpu',
      '--no-first-run',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      `--user-data-dir=${path.join(path.dirname(specFile), 'profile')}`,
      '--remote-debugging-port=0',
      ...(spec.flags ?? []),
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
  const [width, height] = spec.size;
  const capture = async () => {
    const { data } = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    return data;
  };
  // The window holds the whole picture (#528). For a part outside it, the browser
  // gives the window another size during each capture: it painted that part after
  // the capture, and rounded filters in another way from one capture to the next.
  // On a loaded machine a picture counts once two captures in a row are the same.
  const whole = [0, 0, width, height];
  const picture = async () => {
    let previous = await capture();
    let difference;
    for (let i = 0; i < 9; i++) {
      const current = await capture();
      const decoded = decode(Buffer.from(current, 'base64'));
      if (current === previous) return decoded;
      difference = compare(
        decode(Buffer.from(previous, 'base64')),
        decoded,
        whole,
      );
      previous = current;
    }
    throw new Error(
      `the page never paints the same picture twice: ${difference[0]} pixels, ${difference[1]} levels at most between the last two`,
    );
  };
  for (const { width: windowWidth, state } of spec.states) {
    if (windowWidth < width)
      throw new Error('the picture is wider than the window');
    await send('Emulation.setDeviceMetricsOverride', {
      width: windowWidth,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const pictures = {};
    const computed = {};
    for (const side of ['ours', 'plain', 'bare']) {
      await evaluate(`show('${side}', ${JSON.stringify(state)})`);
      computed[side] = await evaluate('computed()');
      pictures[side] = await picture();
    }
    for (const [at, tile] of spec.tiles.entries()) {
      readings.push([
        ...compare(pictures.ours, pictures.plain, tile),
        compare(pictures.ours, pictures.bare, tile)[0],
        computed.ours[at] === computed.plain[at],
      ]);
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
