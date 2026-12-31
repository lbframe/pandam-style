/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-13.4 (#81): the engines that the shared pages and the property cases run
// in, at exact versions. `launchEngine` gives each of them as the browser that
// `host-pages.mjs` takes, and fails when the version is not the expected one.
//
// The packages and the browsers are in the directory that `PMS_ENGINES` names:
// `install-engines.sh` fills it. Chromium is the browser of `PMS_CHROMIUM`.
// The WebKit of Playwright is not Safari, and proves nothing of Safari or iOS.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Alias in the directory of the engines, and package. */
export const ENGINE_PACKAGES = {
  // The version that the qualifications of the hosts use.
  playwright: 'playwright-core@1.56.1',
  // The last one with the WebKit of the floor of the default targets.
  'playwright-floor': 'playwright-core@1.50.1',
  electron: 'electron@44.7.2',
};

export const ENGINES = {
  // Its version is a matter of `browser.js`, as for each other harness.
  chromium: { playwright: 'playwright', type: null, version: null },
  firefox: { playwright: 'playwright', type: 'firefox', version: '142.0.1' },
  webkit: { playwright: 'playwright', type: 'webkit', version: '26.0' },
  'webkit-floor': {
    playwright: 'playwright-floor',
    type: 'webkit',
    version: '18.2',
  },
  // Chromium 152 is what `pandamstyle:electron@1` resolves to.
  electron: {
    playwright: 'playwright',
    type: 'electron',
    version: '44.7.2',
    chromium: '152',
    profile: 'pandamstyle:electron@1',
  },
};

// An Electron application that opens windows when it is asked, and stays without
// one. The security settings are the defaults of Electron.
const ELECTRON_MAIN = `const { app } = require('electron');
app.on('window-all-closed', () => {});
`;

async function electronBrowser(directory, playwright) {
  const load = createRequire(path.join(directory, 'package.json'));
  const root = path.join(directory, 'electron-main');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'main.cjs'), ELECTRON_MAIN);
  const app = await playwright._electron.launch({
    executablePath: load('electron'),
    args: ['main.cjs'],
    cwd: root,
    // Its warnings speak of the policy of the page, as a refusal does.
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    chromiumSandbox: true,
  });
  const { sandboxed, ...versions } = await app.evaluate(({ app: own }) => ({
    ...process.versions,
    sandboxed: !own.commandLine.hasSwitch('no-sandbox'),
  }));
  if (!sandboxed) {
    await app.close();
    throw new Error('Electron runs without its sandbox');
  }
  const newWindow = async ({ javaScriptEnabled }) => {
    const opened = app.waitForEvent('window');
    await app.evaluate(async ({ app: main, BrowserWindow }) => {
      await main.whenReady();
      const own = new BrowserWindow({
        width: 1280,
        height: 720,
        useContentSize: true,
        // A session of its own: nothing comes from the cache of another page.
        webPreferences: { partition: `pms-${Date.now()}-${Math.random()}` },
      });
      // The pointer of the screen is not the one of the test: over a new window,
      // it takes the hover from the element that has it.
      own.setIgnoreMouseEvents(true);
      return own.loadURL('about:blank');
    });
    const page = await opened;
    if (!javaScriptEnabled) {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setScriptExecutionDisabled', {
        value: true,
      });
    }
    return page;
  };
  // One at a time: an event of a window does not say who asked for it.
  let last = Promise.resolve();
  return {
    version: versions.electron,
    chromium: versions.chrome,
    newPage(options) {
      const page = last.then(() => newWindow(options));
      last = page.catch(() => {});
      return page;
    },
    close: () => app.close(),
  };
}

/** Opens one engine: `{ name, version, newPage, colorScheme, ... }`. */
export async function launchEngine(name, directory = process.env.PMS_ENGINES) {
  const { playwright: alias, type, version, chromium } = ENGINES[name];
  const load = createRequire(path.join(directory, 'package.json'));
  // Playwright reads it when it loads.
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(directory, 'browsers');
  const playwright = await import(pathToFileURL(load.resolve(alias)).href);
  let engine;
  if (type === 'electron')
    engine = await electronBrowser(directory, playwright.default);
  else {
    const own = type != null;
    const launcher = own
      ? playwright.default[type]
      : playwright.default.chromium;
    const browser = await launcher.launch({
      headless: true,
      executablePath: own ? undefined : process.env.PMS_CHROMIUM,
      // Playwright reads it for Chromium only.
      chromiumSandbox: true,
    });
    engine = {
      version: browser.version(),
      newPage: (options) => browser.newPage(options),
      newContext: (options) => browser.newContext(options),
      close: () => browser.close(),
    };
  }
  if (version != null && engine.version !== version) {
    await engine.close();
    throw new Error(`${name} is ${engine.version}, expected ${version}`);
  }
  if (chromium != null && !engine.chromium.startsWith(`${chromium}.`)) {
    await engine.close();
    throw new Error(`${name} has Chromium ${engine.chromium}, not ${chromium}`);
  }
  return {
    name,
    version: engine.version,
    chromium: engine.chromium ?? null,
    newPage: ({ javaScript }) =>
      engine.newPage({ javaScriptEnabled: javaScript }),
    // Electron has windows only.
    newContext: engine.newContext ?? null,
    colorScheme: (page, colorScheme) => page.emulateMedia({ colorScheme }),
    beforeScripts: (page, script) => page.addInitScript(script),
    close: engine.close,
  };
}

/** The engines of `PMS_ENGINE_NAMES`, or none: a qualifier needs no other one. */
export async function otherEngines(names = process.env.PMS_ENGINE_NAMES ?? '') {
  const opened = await Promise.allSettled(
    names
      .split(' ')
      .filter(Boolean)
      .map((name) => launchEngine(name)),
  );
  const engines = opened.flatMap(({ value }) => value ?? []);
  const close = () => Promise.all(engines.map((engine) => engine.close()));
  const failed = opened.find(({ status }) => status === 'rejected');
  if (failed) {
    await close();
    throw failed.reason;
  }
  return { engines, close };
}
