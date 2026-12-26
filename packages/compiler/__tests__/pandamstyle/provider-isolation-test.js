/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-12.1: the deterministic suites run without a model provider.
 *
 * `run-compiler-tests.js` and `verify-dx-runtime.mjs` start their suites under
 * `tools/pms/provider-guard.js`. The first test reads this very process, so it
 * fails when the step stops using the guard, and also when Jest is started
 * without `node --require ./tools/pms/provider-guard.js`. No connection leaves
 * the machine: the address is reserved for documentation, and is refused.
 */

'use strict';

const { spawnSync } = require('child_process');
const net = require('net');
const path = require('path');
const { PROVIDER_GUARD } = require('../../../../tools/pms/provider-guard');

const OUTSIDE = '203.0.113.1';
const NAMES = [
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'OPENAI_API_KEY',
];
const run = (options, script) =>
  spawnSync(process.execPath, [...options, '-e', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...Object.fromEntries(NAMES.map((name) => [name, 'not-a-key'])),
    },
  });

describe('AG-12.1 the deterministic suites need no provider', () => {
  test('this step runs under the guard', () => {
    // The other suites of the step share its options.
    expect(net[Symbol.for('pandamstyle.provider-guard')]).toBe(true);
    expect(NAMES.filter((name) => name in process.env)).toEqual([]);
  });

  test('a connection that leaves the machine is refused, whoever opens it', () => {
    const { stdout } = run(
      PROVIDER_GUARD,
      `const report = (error) => console.log(error.cause?.code ?? error.code);
       require('net').connect({ host: '${OUTSIDE}', port: 443 }).on('error', report);
       require('net').connect(443, '${OUTSIDE}').on('error', report);
       require('https').get('https://${OUTSIDE}/').on('error', report);
       fetch('https://${OUTSIDE}/').catch(report);`,
    );
    expect(stdout.trim().split('\n')).toEqual(
      Array(4).fill('PMS_NETWORK_BLOCKED'),
    );
  });

  test('a local connection works, and no child gets a credential', () => {
    const { stdout } = run(
      PROVIDER_GUARD,
      `const net = require('net');
       const server = net.createServer((socket) => socket.end()).listen(0, '127.0.0.1', () =>
         net.connect(server.address().port, '127.0.0.1').resume().on('close', () => server.close()));
       server.on('close', () => console.log(require('child_process').execFileSync(
         process.execPath, ['-p', 'JSON.stringify(process.env)'], { encoding: 'utf8' })));`,
    );
    const environment = JSON.parse(stdout);
    expect(NAMES.filter((name) => name in environment)).toEqual([]);
    expect(environment.PATH).toBe(process.env.PATH);
  });

  test('without the guard, the same credentials reach the process', () => {
    const { stdout } = run([], 'console.log(process.env.OPENAI_API_KEY)');
    expect(stdout.trim()).toBe('not-a-key');
    expect(path.isAbsolute(PROVIDER_GUARD[1])).toBe(true);
  });
});
