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
// see `ENGINE_PACKAGES`, and `browsers` for what Playwright downloads.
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
  firefox: { playwright: 'playwright', type: 'firefox', version: '142.0.1' },
  webkit: { playwright: 'playwright', type: 'webkit', version: '26.0' },
  'webkit-floor': {
    playwright: 'playwright-floor',
    type: 'webkit',
    version: '18.2',
  },
  electron: { playwright: 'playwright', type: 'electron', version: '44.7.2' },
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
    args: [path.join(root, 'main.cjs')],
  });
  const versions = await app.evaluate(() => process.versions);
  return {
    version: versions.electron,
    chromium: versions.chrome,
    async newPage({ javaScriptEnabled = true } = {}) {
      const opened = app.waitForEvent('window');
      await app.evaluate(({ BrowserWindow }) => {
        const own = new BrowserWindow({
          show: false,
          width: 1280,
          height: 720,
          // A session of its own: nothing comes from the cache of another page.
          webPreferences: { partition: `pms-${Date.now()}-${Math.random()}` },
        });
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
    },
    close: () => app.close(),
  };
}

/** Opens one engine: `{ name, version, newPage, colorScheme, ... }`. */
export async function launchEngine(name, directory = process.env.PMS_ENGINES) {
  const { playwright: alias, type, version } = ENGINES[name];
  const load = createRequire(path.join(directory, 'package.json'));
  const playwright = await import(pathToFileURL(load.resolve(alias)).href);
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(directory, 'browsers');
  let engine;
  if (type === 'electron')
    engine = await electronBrowser(directory, playwright.default);
  else {
    const browser = await playwright.default[type].launch({ headless: true });
    engine = {
      version: browser.version(),
      newPage: (options) => browser.newPage(options),
      close: () => browser.close(),
    };
  }
  if (engine.version !== version) {
    await engine.close();
    throw new Error(`${name} is ${engine.version}, expected ${version}`);
  }
  return {
    name,
    version,
    chromium: engine.chromium ?? null,
    newPage: ({ javaScript }) =>
      engine.newPage({ javaScriptEnabled: javaScript }),
    colorScheme: (page, colorScheme) => page.emulateMedia({ colorScheme }),
    beforeScripts: (page, script) => page.addInitScript(script),
    close: engine.close,
  };
}
