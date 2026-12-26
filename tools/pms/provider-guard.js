/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the deterministic suites reach no model provider.
 *
 * `node --require tools/pms/provider-guard.js` removes the credentials of the
 * known providers from the environment, which the child processes of a test then
 * inherit, and refuses each connection of this process that leaves the machine.
 * A test that needs a provider fails. The evaluations with a budget are separate
 * commands, in `benchmarks/agentic`.
 */

'use strict';

const net = require('net');

const PROVIDER_GUARD = ['--require', __filename];
const CREDENTIALS =
  /^(?:ANTHROPIC|AWS|AZURE_OPENAI|CLAUDE|CODEX|GEMINI|GOOGLE|MISTRAL|OPENAI|OPENROUTER)_(?:.*_)?(?:KEY|KEY_ID|TOKEN|CREDENTIALS)$/;
const LOCAL = /^(?:localhost|127\.\d+\.\d+\.\d+|::1|0\.0\.0\.0|::)$/;
const INSTALLED = Symbol.for('pandamstyle.provider-guard');

function install() {
  if (net[INSTALLED]) return;
  net[INSTALLED] = true;
  for (const name of Object.keys(process.env))
    if (CREDENTIALS.test(name)) delete process.env[name];
  const { connect } = net.Socket.prototype;
  net.Socket.prototype.connect = function (...args) {
    // `net.connect()` and `tls.connect()` normalize their arguments first.
    const [first, second] = Array.isArray(args[0]) ? args[0] : args;
    const host =
      first !== null && typeof first === 'object'
        ? first.path == null && first.host
        : typeof second === 'string' && !Number.isNaN(Number(first)) && second;
    if (!host || LOCAL.test(host)) return connect.apply(this, args);
    const error = new Error(`PMS_NETWORK_BLOCKED: ${host}`);
    error.code = 'PMS_NETWORK_BLOCKED';
    process.nextTick(() => this.destroy(error));
    return this;
  };
}

// Preloaded, and not required by the script that names it.
if (module.parent?.id === 'internal/preload') install();

module.exports = { PROVIDER_GUARD, install };
