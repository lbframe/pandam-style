/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const childProcess = require('node:child_process');
const { PMS_FIXTURE_EVENTS, XDG_RUNTIME_DIR } = process.env;
const observeDevStop = process.env.PMS_FIXTURE_DEV_SIGNALS === '1';
const log = (type, details = {}) =>
  fs.appendFileSync(
    PMS_FIXTURE_EVENTS,
    JSON.stringify({ type, pid: process.pid, ...details }) + '\n',
  );

if (process.env.PMS_FIXTURE_BUILD_SIGNALS === '1') {
  const signals = ['SIGINT', 'SIGTERM'];
  const emit = process.emit;
  process.emit = function (name, ...args) {
    if (signals.includes(name))
      log('build-signal', {
        signal: name,
        listeners: signals.map((signal) => process.listenerCount(signal)),
      });
    if (name === 'exit') log('build-exit', { code: args[0] });
    return emit.call(this, name, ...args);
  };
}

if (process.env.PMS_FIXTURE_HMR_SEQUENCE === '1') {
  const Module = require('node:module');
  const load = Module._load;
  const wrapped = new WeakSet();
  Module._load = function (request, ...args) {
    const exports = load.call(this, request, ...args);
    if (
      !request.endsWith('/hot-reloader-webpack') ||
      !exports.default?.prototype.start
    ) {
      return exports;
    }
    const { prototype } = exports.default;
    if (wrapped.has(prototype)) return exports;
    wrapped.add(prototype);
    const start = prototype.start;
    prototype.start = async function (...args) {
      const result = await start.apply(this, args);
      const middleware = this.webpackHotMiddleware;
      const publish = middleware.publish;
      let sequence = 0;
      middleware.publish = function (message) {
        if (
          typeof message.type !== 'string' ||
          this.clientsWithoutHtmlRequestId.size === 0
        ) {
          return publish.call(this, message);
        }
        // Number real broadcasts before any of their WebSocket sends.
        const fixtureSequence = ++sequence;
        log('hmr-published', { fixtureSequence, messageType: message.type });
        return publish.call(this, { ...message, fixtureSequence });
      };
      return result;
    };
    return exports;
  };
}

if (process.env.PMS_FIXTURE_WATCH_DELAY) {
  // The recursive watch is the one of the compiler: webpack has its own.
  const late = Number(process.env.PMS_FIXTURE_WATCH_DELAY);
  const watch = fs.watch;
  fs.watch = function (...args) {
    const [root, options, listener] = args;
    if (options?.recursive !== true) return watch.apply(this, args);
    return watch.call(this, root, options, (...event) => {
      setTimeout(() => {
        log('late-watch', { file: event[1] });
        listener(...event);
      }, late);
    });
  };
  require('node:module').syncBuiltinESMExports();
}

if (process.env.PMS_FIXTURE_CLIENT_LEASES) {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (address, ...args) {
    if (address?.path?.startsWith('\0pandamstyle-output-')) {
      fs.appendFileSync(
        process.env.PMS_FIXTURE_CLIENT_LEASES,
        JSON.stringify(address.path) + '\n',
      );
    }
    return listen.call(this, address, ...args);
  };
}

const fork = childProcess.fork;
childProcess.fork = function (file, ...args) {
  const child = fork.call(this, file, ...args);
  if (file.endsWith('/start-server.js')) {
    if (observeDevStop)
      log('server-fork', {
        child: child.pid,
        exitTimeout: process.env.NEXT_EXIT_TIMEOUT_MS ?? null,
      });
    child.once('exit', (code, signal) =>
      log('server-exit', {
        child: child.pid,
        code,
        signal,
        ...(observeDevStop && { at: process.hrtime.bigint().toString() }),
      }),
    );
  }
  return child;
};

if (process.env.PMS_FIXTURE_PARTIAL_EXIT === '1') {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (address, ...args) {
    if (typeof address === 'string' && address.endsWith('.sock')) {
      log('partial-registration', {
        entries: fs.readdirSync(path.join(XDG_RUNTIME_DIR, 'pandamstyle')),
      });
      process.exit(23);
    }
    return listen.call(this, address, ...args);
  };
}

if (process.argv[1]?.endsWith('/next/dist/server/lib/start-server.js')) {
  const http = require('node:http');
  let devServer;
  let devPort;
  const emit = net.Server.prototype.emit;
  net.Server.prototype.emit = function (name, ...args) {
    if (name === 'listening' && !devServer && this instanceof http.Server) {
      // Next 16.3.8 binds its HTTP server before evaluating the fixture config.
      const address = this.address();
      if (address?.address === '127.0.0.1' && address.port > 0) {
        devServer = this;
        devPort = address.port;
        log('http-listening', { port: devPort });
      }
    }
    if (this === devServer) {
      if (name === 'connection' && args[0].localPort === devPort)
        log('http-accepted', { remotePort: args[0].remotePort });
      if (observeDevStop && name === 'upgrade' && args[1].localPort === devPort)
        log('http-upgrade', {
          remotePort: args[1].remotePort,
          url: args[0].url,
        });
    }
    return emit.call(this, name, ...args);
  };
}

if (!observeDevStop) {
  // Observe the stop handler inline while Next's own handler is still pending.
  const prepend = process.prependListener;
  process.prependListener = function (signal, callback) {
    if (
      !['SIGINT', 'SIGTERM'].includes(signal) ||
      !new Error().stack.includes('armDevStopFence')
    ) {
      return prepend.call(this, signal, callback);
    }
    const runtime = path.join(XDG_RUNTIME_DIR, 'pandamstyle');
    const entries = () =>
      fs.existsSync(runtime) ? fs.readdirSync(runtime) : [];
    return prepend.call(this, signal, function () {
      log('signal-dispatched', { signal, entries: entries() });
      callback();
      log('signal-withdrew', { signal, entries: entries() });
    });
  };
}
