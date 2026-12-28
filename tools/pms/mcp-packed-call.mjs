/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Calls one tool of an installed MCP server, on the Node that runs this script.
 *
 * Usage: node tools/pms/mcp-packed-call.mjs <pandamstyle-agent-mcp.js> <project>
 *
 * It speaks JSON-RPC over stdio without an MCP client package, so a consumer
 * without that package can be checked. Any other byte on stdout fails.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [bin, project] = process.argv.slice(2);
const server = spawn(process.execPath, [bin, '--project', project], {
  stdio: ['pipe', 'pipe', 'pipe'],
  timeout: 30000,
  killSignal: 'SIGKILL',
});
let errors = '';
server.stderr.setEncoding('utf8').on('data', (text) => (errors += text));
const closed = new Promise((resolve) => server.once('close', resolve));
const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
const send = (message) =>
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');

let id = 0;
async function request(method, params) {
  send({ id: ++id, method, params });
  const { done, value } = await lines.next();
  assert(!done, `the server ended before it answered ${method}: ${errors}`);
  const answer = JSON.parse(value);
  assert.equal(answer.id, id);
  assert.equal(answer.error, undefined);
  return answer.result;
}

async function main() {
  const { protocolVersion } = await request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'packed-call', version: '1' },
  });
  send({ method: 'notifications/initialized' });
  const { tools } = await request('tools/list', {});
  assert(tools.some(({ name }) => name === 'discover'));
  const { content, isError } = await request('tools/call', {
    name: 'discover',
    arguments: { include: ['versions'] },
  });
  const envelope = JSON.parse(content[0].text);
  assert.equal(envelope.outcome, 'success', content[0].text);
  assert.equal(isError, false);
  server.stdin.end();
  assert.equal(await closed, 0);
  assert.equal(errors, '');
  console.log(
    JSON.stringify({
      node: process.version,
      protocolVersion,
      tools: tools.length,
      operation: envelope.operation,
      outcome: envelope.outcome,
    }),
  );
}

void main();
