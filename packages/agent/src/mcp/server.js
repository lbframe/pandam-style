/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Writable } from 'node:stream';
import { MAX_REQUEST_BYTES } from '@pandamstyle/compiler/agent/client';
import { parseEnvelope } from '../../bin/streams.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  Server,
  StdioServerTransport,
  version,
} from '../../lib/mcp-sdk.js';
import { DISPOSAL_MS } from '../run.js';
import { createCaller } from './call.js';
import { loadMcpTools } from './discovery.js';
import { parseLaunch } from './launch.js';

// A request over MAX_REQUEST_BYTES gets the SDK's refusal. JSON can escape one
// byte as six, so a longer message than this holds no acceptable request.
const MAX_MESSAGE_BYTES = 8 * MAX_REQUEST_BYTES;

/**
 * Serve MCP on one stdio connection until its input ends, its output fails or
 * `stop` aborts. Resolves to false for a refused launch, after which nothing
 * was read, and to true once every call released its resources.
 */
export async function serve(args, { stdin, write, stop, log }) {
  const settings = parseLaunch(args);
  if (settings == null) return false;
  const tools = await loadMcpTools(settings.projectDir, settings.grants, {
    owner: settings.owner,
    check: settings.values.check,
  });
  const call = createCaller({ settings, tools, log });
  const closing = new AbortController();
  const calls = new Set();

  const server = new Server(
    { name: 'pandamstyle-agent', version },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, ({ params }) => {
    if (params?.cursor != null)
      throw new McpError(ErrorCode.InvalidParams, 'The tool list has one page');
    return { tools };
  });
  server.setRequestHandler(
    CallToolRequestSchema,
    async ({ params }, { signal }) => {
      const answer = call(params, AbortSignal.any([signal, closing.signal]));
      calls.add(answer);
      try {
        const line = await answer;
        return {
          content: [{ type: 'text', text: line }],
          isError: parseEnvelope(line).outcome !== 'success',
        };
      } finally {
        calls.delete(answer);
      }
    },
  );
  server.onerror = () => log('message-rejected');

  const ended = new Promise((resolve) => {
    const output = new Writable({
      write(chunk, _encoding, done) {
        write(chunk, (error) => {
          if (error != null) {
            log('stdout-write-failed');
            resolve();
          }
          done();
        });
      },
    });
    server.onclose = resolve;
    for (const event of ['end', 'close', 'error']) stdin.once(event, resolve);
    if (stop.aborted) resolve();
    stop.addEventListener('abort', resolve);
    server
      .connect(
        new StdioServerTransport(stdin, output, {
          maxBufferSize: MAX_MESSAGE_BYTES,
        }),
      )
      .catch(resolve);
  });
  await ended;

  // The caller is gone, or asked to stop: no call may start or stay connected.
  closing.abort();
  let timer;
  await Promise.race([
    Promise.allSettled(calls),
    // One bound to end a stage, and one for its supervisor to see it.
    new Promise((resolve) => {
      timer = setTimeout(resolve, 2 * DISPOSAL_MS);
    }),
  ]);
  clearTimeout(timer);
  return true;
}
