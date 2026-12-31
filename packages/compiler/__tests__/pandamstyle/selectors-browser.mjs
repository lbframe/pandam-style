/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Drives a headless Chrome over its debugging port, so a test can put a page
 * in states only real input reaches: keyboard focus and hover.
 *
 *   node selectors-browser.mjs <browser> <job.json>
 *
 * The job is `{ pages: [{ html, steps }] }`. A step is `{ hover: selector }`,
 * `{ tab: selector }` (focus by a real Tab key), `{ click: selector }`,
 * `{ press: selector }` (until the next `{ release: selector }`),
 * `{ run: expression }` (a promise is awaited),
 * `{ media: [{ name, value }], type: 'print' }` (the emulated media features
 * and, if it is given, the media type, until the next such step),
 * `{ touch: boolean }` (a touch screen in place of the mouse) or
 * `{ read: expression }`. The program prints the values of the `read` steps, one
 * list per page.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [executable, jobFile] = process.argv.slice(2);
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-selectors-'));
const profile = path.join(work, 'profile');

const browser = spawn(
  executable,
  [
    '--headless',
    '--disable-gpu',
    '--no-first-run',
    '--window-size=1200,4000',
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    'about:blank',
  ],
  // Its own process group, so its helpers can be stopped with it.
  { stdio: 'ignore', detached: true },
);
const stopped = new Promise((resolve) => {
  browser.once('exit', resolve);
  browser.once('error', (error) => {
    console.error(`Chrome did not start: ${error.message}`);
    process.exit(2);
  });
});

async function until(read) {
  for (let attempt = 0; attempt < 800; attempt += 1) {
    const value = await Promise.resolve()
      .then(read)
      .catch(() => null);
    if (value) return value;
    await delay(25);
  }
  throw new Error('Chrome did not answer in time');
}

async function connect() {
  const port = await until(() => {
    const text = fs.readFileSync(
      path.join(profile, 'DevToolsActivePort'),
      'utf8',
    );
    return text.includes('\n') && text.split('\n')[0];
  });
  const page = await until(async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(
      ({ type }) => type === 'page',
    ),
  );
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) =>
    socket.addEventListener('open', resolve, { once: true }),
  );
  const waiting = new Map();
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    waiting.get(id)?.(error == null ? result : { error });
  });
  let last = 0;
  return async (method, params) => {
    const answer = await new Promise((resolve) => {
      last += 1;
      waiting.set(last, resolve);
      socket.send(JSON.stringify({ id: last, method, params }));
    });
    if (answer.error != null)
      throw new Error(`${method}: ${answer.error.message}`);
    return answer;
  };
}

async function main() {
  const send = await connect();
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails != null)
      throw new Error(exceptionDetails.exception?.description ?? expression);
    return result.value;
  };
  const found = (selector) =>
    `document.querySelector(${JSON.stringify(selector)})`;
  // The top left corner lies in the element's own padding, not in a child.
  const corner = async (selector) =>
    evaluate(
      `(() => { const e = ${found(selector)}; e.scrollIntoView(); ` +
        'const r = e.getBoundingClientRect(); return { x: r.left + 2, y: r.top + 2 }; })()',
    );
  const mouse = (type, point, extra) =>
    send('Input.dispatchMouseEvent', { type, ...point, ...extra });

  const output = [];
  for (const [index, page] of job.pages.entries()) {
    const file = path.join(work, `page-${index}.html`);
    fs.writeFileSync(file, page.html);
    const url = pathToFileURL(file).href;
    await send('Page.navigate', { url });
    await until(() =>
      evaluate(
        `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`,
      ),
    );
    const values = [];
    for (const step of page.steps) {
      if (step.hover != null) {
        await mouse('mouseMoved', await corner(step.hover));
      } else if (step.click != null) {
        const point = await corner(step.click);
        const button = { button: 'left', clickCount: 1 };
        await mouse('mousePressed', point, button);
        await mouse('mouseReleased', point, button);
      } else if (step.press != null || step.release != null) {
        await mouse(
          step.press != null ? 'mousePressed' : 'mouseReleased',
          await corner(step.press ?? step.release),
          { button: 'left', clickCount: 1 },
        );
      } else if (step.tab != null) {
        // A positive tabindex puts the target right after the start button,
        // which the page declares first, without changing any relationship.
        await evaluate(
          `(() => { const e = ${found(step.tab)}; e.setAttribute('tabindex', '2'); ` +
            "document.querySelector('#start').focus(); })()",
        );
        const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
        if (!(await evaluate(`document.activeElement === ${found(step.tab)}`)))
          throw new Error(`Tab did not reach ${step.tab}`);
        await evaluate(`${found(step.tab)}.setAttribute('tabindex', '0')`);
      } else if (step.media != null) {
        await send('Emulation.setEmulatedMedia', {
          media: step.type ?? '',
          features: step.media,
        });
      } else if (step.touch != null) {
        await send('Emulation.setTouchEmulationEnabled', {
          enabled: step.touch,
        });
      } else if (step.run != null) {
        await evaluate(step.run);
      } else {
        values.push(await evaluate(step.read));
      }
    }
    output.push(values);
  }
  process.stdout.write(JSON.stringify(output));
}

async function finish(code) {
  try {
    process.kill(-browser.pid, 'SIGKILL');
  } catch {
    // The group has already ended.
  }
  await stopped;
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  } catch (error) {
    // A leftover temporary profile says nothing about the pages.
    console.error(`could not remove ${work}: ${error.message}`);
  }
  process.exit(code);
}

main().then(
  () => finish(0),
  (error) => {
    console.error(error.stack ?? String(error));
    return finish(1);
  },
);
