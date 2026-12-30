/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { withPandamStyle } from '@pandamstyle/next';

const root = process.cwd();
const output = path.join(root, '.pandamstyle');
const lease = createHash('sha256').update(output).digest('hex');
const events = process.env.PMS_FIXTURE_EVENTS;
const log = (event) =>
  fs.appendFileSync(
    events,
    JSON.stringify({ pid: process.pid, ...event }) + '\n',
  );
const agent = process.env.PMS_FIXTURE_AGENT;
const socketLines = () => fs.readFileSync('/proc/net/unix', 'utf8');
const holds = (process.env.PMS_FIXTURE_HOLD ?? '').split(',');
let arrivals = 0;

async function hold(hook, compiler) {
  const gate = `${hook}-${compiler}`;
  if (!holds.includes(gate)) return;
  const release = path.join(root, gate);
  if (fs.existsSync(release)) return;
  log({ type: 'held', gate });
  while (!fs.existsSync(release)) await delay(20);
}

export default withPandamStyle({
  backend: 'webpack',
  definition: './definition.mjs',
  roots: (process.env.PMS_FIXTURE_ROOTS ?? './app').split(','),
  ...(agent == null ? {} : { agent: JSON.parse(agent) }),
  onEvent(event) {
    const at = process.hrtime.bigint().toString();
    const sockets = socketLines();
    log({
      ...event,
      at,
      leaseHeld: sockets.includes(` @pandamstyle-output-${lease}\n`),
      bridgeListening: sockets
        .split('\n')
        .some(
          (line) =>
            /\.sock$/.test(line) &&
            line.includes(
              createHash('sha256').update(root).digest('hex').slice(0, 16),
            ),
        ),
    });
    if (event.type === process.env.PMS_FIXTURE_THROW_EVENT)
      throw new Error('fixture observer failure');
    const stop = process.env.PMS_FIXTURE_STOP_BUILD;
    if (
      (stop === 'committed' && event.type === 'committed') ||
      (stop === 'bridge-closed' &&
        event.type === 'agent-bridge' &&
        event.closed === true)
    ) {
      // Stop inside the synchronous observer so the next release step cannot run.
      process.kill(process.pid, 'SIGSTOP');
    }
  },
})({
  experimental: { cpus: 2 },
  ...(process.env.PMS_FIXTURE_DIST == null
    ? {}
    : { distDir: process.env.PMS_FIXTURE_DIST }),
  webpack(config) {
    const fallback =
      config.output.chunkFilename?.includes?.('fallback') ?? false;
    log({ type: 'webpack-config', compiler: config.name, fallback });
    config.plugins.push({
      apply(compiler) {
        compiler.hooks.beforeCompile.tapPromise(
          { name: 'OwnerFixture', stage: -1000 },
          () => hold('before', compiler.name),
        );
        if (process.env.PMS_FIXTURE_LAYOUTS === '1' && config.name === 'server')
          compiler.hooks.thisCompilation.tap('OwnerFixture', (compilation) =>
            compilation.hooks.finishModules.tap('OwnerFixture', (modules) => {
              for (const module of modules)
                if (/\/layout\.jsx$/.test(module.resource))
                  log({
                    type: 'layout-module',
                    file: path.relative(root, module.resource),
                    source: module.originalSource()?.source() ?? null,
                  });
            }),
          );
        compiler.hooks.done.tapPromise(
          { name: 'OwnerFixture', stage: -1000 },
          async (stats) => {
            if (fallback)
              log({ type: 'fallback-done', errors: stats.hasErrors() });
            if (++arrivals === 3) await hold('done', 'last');
            await hold('done', compiler.name);
          },
        );
        for (const hook of ['invalid', 'watchRun'])
          compiler.hooks[hook].tap('OwnerFixture', () =>
            log({ type: hook, compiler: compiler.name, fallback }),
          );
        compiler.hooks.watchClose.tap('OwnerFixture', () =>
          log({ type: 'watchClose', compiler: compiler.name, fallback }),
        );
        compiler.hooks.emit.tap('OwnerFixture', () => {
          if (
            !fallback &&
            compiler.name === 'client' &&
            fs.existsSync('fail-emit')
          )
            throw new Error('fixture fatal client emit');
        });
        if (!fallback && process.env.PMS_FIXTURE_REJECT_EMIT != null) {
          for (const hook of ['emit', 'afterEmit'])
            compiler.hooks[hook].intercept({
              error(error) {
                log({
                  type: 'webpack-hook-error',
                  compiler: compiler.name,
                  hook,
                  message: error.message,
                });
              },
            });
          compiler.hooks.emit.tapPromise('OwnerFixtureRejectEmit', async () => {
            if (compiler.name !== process.env.PMS_FIXTURE_REJECT_EMIT) return;
            await hold('emit', compiler.name);
            throw new Error(`fixture rejected ${compiler.name} emit`);
          });
        }
      },
    });
    return config;
  },
});
