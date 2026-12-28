/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The one window that `cdp-interaction.mjs` drives when the browser is Electron.

const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 800, height: 600 });
  await window.loadURL('about:blank');
});
app.on('window-all-closed', () => app.quit());
