/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Shared helpers for the AG-02.1 standalone and discover suites: a tooling
 * process that holds a workspace binding (`agent-standalone-driver.cjs`),
 * marker configurations and forged discovery data. Runtime directories and
 * clean-up come from the owner-bridge support.
 */

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  compiler,
  descriptorModule,
  entryPath,
  handshake,
  onCleanup,
} = require('./agent-bridge-support');

const DRIVER = path.join(__dirname, 'agent-standalone-driver.cjs');
const ALL_GRANTS = ['consult', 'load-config'];
/** With the grant that replacing a live standalone owner needs. */
const REPLACE_GRANTS = [...ALL_GRANTS, 'manage-session'];

/**
 * Starts a tooling process over `project`. With `open`, it dispatches
 * `session.open` for that config at once, and `opened` is the envelope.
 */
function startDriver(project, runtimeDir, { open = null, env = {} } = {}) {
  const child = spawn(
    process.execPath,
    [DRIVER, project, runtimeDir, ...(open == null ? [] : ['open', open])],
    { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } },
  );
  onCleanup(() => {
    if (child.exitCode == null && child.signalCode == null)
      child.kill('SIGKILL');
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const waiting = new Map();
  let nextId = 0;
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const send = (cmd, rest = {}) =>
    new Promise((resolve, reject) => {
      nextId += 1;
      waiting.set(nextId, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ id: nextId, cmd, ...rest })}\n`);
    });
  const driver = {
    child,
    exited,
    send,
    dispatch: (operation, input, { grants = ALL_GRANTS, ...extra } = {}) =>
      send('dispatch', {
        grants,
        request: { protocolVersion: 1, operation, input, ...extra },
      }),
    open: (config = 'pandamstyle.config.js', options = {}) =>
      driver.dispatch('session.open', { config, mode: 'standalone' }, options),
    subject: () => send('subject'),
    stats: () => send('stats'),
    dispose: () => send('dispose'),
    async kill(signal = 'SIGKILL') {
      child.kill(signal);
      await exited;
    },
  };
  return new Promise((resolve, reject) => {
    let text = '';
    let started = false;
    child.stdout.on('data', (chunk) => {
      text += chunk;
      for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
        const message = JSON.parse(text.slice(0, end));
        text = text.slice(end + 1);
        if (!started) {
          started = true;
          resolve({ ...driver, pid: message.pid, opened: message.opened });
        } else {
          const waiter = waiting.get(message.id);
          waiting.delete(message.id);
          if (message.error != null) waiter.reject(new Error(message.error));
          else waiter.resolve(message.value);
        }
      }
    });
    child.once('exit', (code) => {
      const error = new Error(`driver exited ${code}: ${stderr}`);
      if (!started) reject(error);
      for (const waiter of waiting.values()) waiter.reject(error);
      waiting.clear();
    });
  });
}

/** A directory outside every project, for the markers of executed configs. */
function makeMarkerDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-markers-'));
  onCleanup(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const markerCount = (file) =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8').length : 0;

/**
 * Writes `pandamstyle.config.mjs` and its definition: each appends one
 * byte to its marker file every time it is evaluated, then configures the
 * project like the fixture's own config. Returns the marker files.
 */
function writeMarkerConfig(project, markerDir, overrides = {}) {
  const config = path.join(markerDir, 'config');
  const definition = path.join(markerDir, 'definition');
  fs.writeFileSync(
    path.join(project, 'marker.design.mjs'),
    [
      "import fs from 'node:fs';",
      `fs.appendFileSync(${JSON.stringify(definition)}, 'x');`,
      "export { default } from '../_shared/design.pms.config.mjs';",
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(project, 'pandamstyle.config.mjs'),
    [
      "import fs from 'node:fs';",
      `fs.appendFileSync(${JSON.stringify(config)}, 'x');`,
      `export default ${JSON.stringify({
        definition: './marker.design.mjs',
        roots: ['./src'],
        outDir: './generated',
        ...overrides,
      })};`,
      '',
    ].join('\n'),
  );
  return {
    name: 'pandamstyle.config.mjs',
    config,
    definition,
    executed: () => [markerCount(config), markerCount(definition)],
  };
}

/**
 * Plants a descriptor and a key for an owner that does not exist (a crashed
 * owner's leftovers): valid as discovery data, with no endpoint behind it.
 */
function plantDescriptor(runtimeDir, { rootDir, outDir, sessionId }) {
  fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(runtimeDir, 0o700);
  const key = handshake.newKey();
  const descriptor = descriptorModule.buildDescriptor({
    projectId: rootDir,
    sessionId,
    rootDir,
    outDir,
    keyText: key.text,
    host: 'test',
  });
  const name = descriptorModule.nameOf(rootDir, outDir);
  for (const [ext, text] of [
    ['key', key.text],
    ['json', JSON.stringify(descriptor)],
  ]) {
    const file = entryPath(runtimeDir, name, ext);
    fs.writeFileSync(file, text, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }
  return { name, descriptor };
}

module.exports = {
  ALL_GRANTS,
  compiler,
  makeMarkerDir,
  markerCount,
  plantDescriptor,
  REPLACE_GRANTS,
  startDriver,
  writeMarkerConfig,
};
