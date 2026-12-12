/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import compiler from '../../../../.pms-test-support/compiler-inspection.cjs';

const colors = [
  { TERM: 'dumb' },
  { TERM: 'xterm-256color' },
  { TERM: 'xterm-256color', FORCE_COLOR: '3' },
  { TERM: 'xterm-256color', NO_COLOR: '1' },
];
const empty = Buffer.alloc(0);
const marker = 'pms-output-probe:';
const trace = 'agent-output-trace.txt';
const probeEnv = {
  NODE_OPTIONS: `--import=${new URL('./agent-output-preload.mjs', import.meta.url).href}`,
  PMS_OUTPUT_TRACE: trace,
};

const dispatchTrace = 'agent-dispatch-trace.jsonl';
const dispatchPreload = `
  import { registerHooks } from 'node:module';

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (specifier !== '@pandamstyle/compiler/agent/client') return resolved;
      const target = JSON.stringify(resolved.url);
      const source = \`
        import { appendFileSync } from 'node:fs';
        import { createWorkspaceBinding as create } from \${target};
        export * from \${target};

        export function createWorkspaceBinding(...args) {
          const workspace = create(...args);
          return {
            ...workspace,
            dispatch(frame, ...options) {
              appendFileSync(process.env.PMS_DISPATCH_TRACE,
                JSON.stringify(frame?.operation ?? null) + '\\\\n');
              return workspace.dispatch(frame, ...options);
            },
          };
        }
      \`;
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    },
  });
`;
const dispatchProbeEnv = {
  NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(dispatchPreload)}`,
  PMS_DISPATCH_TRACE: dispatchTrace,
};

function quote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function collect(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.once('error', reject);
    child.once('close', (status, signal) => {
      resolve({
        status,
        signal,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
      });
    });
  });
}

async function capture(command, args, { tty = false, overrides = {} } = {}) {
  const env = { ...process.env };
  for (const key of ['TERM', 'FORCE_COLOR', 'NO_COLOR', 'NODE_OPTIONS'])
    delete env[key];
  Object.assign(env, overrides);
  const options = {
    env,
    timeout: 5000,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe'],
  };
  if (!tty) return collect(command, args, options);

  // The outer PTY supplies fd 2. Save its slave as fd 3 for the inner
  // command, and send the inner PTY's master output (fd 1) to fd 4.
  // script's own stderr stays on a third channel reserved for harness errors.
  const inner = [command, ...args].map(quote).join(' ');
  env.SHELL = '/bin/sh';
  env.PMS_OUTPUT_PTY_COMMAND = `stty raw -echo && exec ${inner} 2>&3`;
  const stdoutPath = 'agent-output-pty-stdout.bin';
  const stdoutFd = fs.openSync(stdoutPath, 'w');
  try {
    const result = await collect(
      'script',
      [
        '-qefc',
        'stty raw -echo && exec script -qefc "$PMS_OUTPUT_PTY_COMMAND" /dev/null </dev/null 3>&1 1>&4',
        '/dev/null',
      ],
      { ...options, stdio: [...options.stdio, 'ignore', stdoutFd] },
    );
    assert.deepEqual(result.stderr, empty, 'script diagnostics');
    return {
      ...result,
      stdout: fs.readFileSync(stdoutPath),
      stderr: result.stdout,
    };
  } finally {
    fs.closeSync(stdoutFd);
    fs.rmSync(stdoutPath);
  }
}

function assertExit(result, status, label) {
  assert.equal(result.signal, null, label);
  assert.equal(
    result.status,
    status,
    `${label}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
  );
}

function assertEnvelope(result, expected, label) {
  assertExit(result, expected.status, label);
  assert.deepEqual(
    result.stdout,
    Buffer.from(JSON.stringify(expected.envelope) + '\n'),
    `${label} stdout`,
  );
  assert.deepEqual(result.stderr, expected.stderr ?? empty, `${label} stderr`);

  const envelope = JSON.parse(result.stdout);
  assert.equal(envelope.operation, expected.operation, label);
  assert.equal(envelope.outcome, expected.outcome, label);
  assert.equal(envelope.failure?.reason, expected.reason, label);
  const { names, byName } = compiler.REGISTRY;
  const schema = compiler.envelopeSchema(
    byName[envelope.operation]?.output ?? {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    names,
  );
  assert.equal(compiler.validateSchema(schema, envelope), null, label);
}

// T1.3. Record the request on entry to the real packed SDK, before the CLI
// can serialize or relabel its answer. With owner none there is one dispatch.
export async function assertRegistryCommands(
  executable,
  projectDir,
  workspace,
  capability,
  exitStatus,
) {
  async function invoke({ operation, view = 'compact', input = {} }) {
    const frame = { operation, protocolVersion: 1, view, input };
    const envelope = await workspace.dispatch(frame, { capability });
    fs.writeFileSync(dispatchTrace, '');
    const result = await capture(
      executable,
      [
        operation,
        '--project',
        projectDir,
        '--owner',
        'none',
        '--view',
        view,
        '--input',
        JSON.stringify(input),
      ],
      { overrides: dispatchProbeEnv },
    );
    assert.equal(
      fs.readFileSync(dispatchTrace, 'utf8'),
      JSON.stringify(operation) + '\n',
      `${operation} SDK dispatch`,
    );
    assertEnvelope(
      result,
      {
        envelope,
        status: exitStatus[envelope.outcome],
        operation: envelope.operation,
        outcome: envelope.outcome,
        reason: envelope.failure?.reason,
      },
      operation,
    );
    return JSON.parse(result.stdout);
  }

  const names = [];
  const limit = 7;
  let request = {
    operation: 'protocol.operations',
    input: { page: { offset: 0, limit } },
  };
  for (;;) {
    const response = await invoke(request);
    assert.equal(response.outcome, 'success');
    assert.equal(response.page.offset, names.length);
    assert.equal(response.page.limit, limit);
    assert.equal(response.page.total, compiler.REGISTRY.names.length);
    assert.deepEqual(response.withheld, []);
    const { records } = response.result.page;
    assert.ok(records.length > 0 && records.length <= limit);
    names.push(...records.map((record) => record.name));
    if (!response.page.truncated) break;
    assert.ok(names.length < response.page.total);
    assert.equal(response.references.length, 1);
    [request] = response.references;
    assert.equal(request.operation, 'protocol.operations');
    assert.equal(request.input.page.offset, names.length);
  }
  assert.deepEqual(names, compiler.REGISTRY.names);
  for (const operation of names) {
    const response = await invoke({ operation });
    assert.equal(response.operation, operation);
    assert.notEqual(response.failure?.reason, 'unknown-operation');
  }
  for (const operation of [
    'help',
    'version',
    'protocol.no-such-operation',
    'ops',
  ]) {
    assert.ok(!names.includes(operation));
    const response = await invoke({ operation });
    assert.equal(response.outcome, 'invalid-input');
    assert.equal(response.failure.reason, 'unknown-operation');
  }
}

export async function assertCaptureControls() {
  // Different invalid UTF-8 bytes, CR, LF and ESC catch decoding, newline
  // translation, ANSI stripping, crossed descriptors and merged streams.
  const stdout = [0x31, 0x1b, 0x0a, 0x0d, 0xff];
  const stderr = [0x32, 0x1b, 0x0d, 0x0a, 0xfe];
  for (const flags of colors) {
    for (const tty of [false, true]) {
      const observed = await capture(
        process.execPath,
        [
          '-e',
          `
        const assert = require('node:assert/strict');
        const fs = require('node:fs');
        const { isatty } = require('node:tty');
        assert.deepEqual([isatty(1), isatty(2)], [${tty}, ${tty}]);
        if (${tty}) assert.notEqual(fs.fstatSync(1).rdev, fs.fstatSync(2).rdev);
        for (const key of ['TERM', 'FORCE_COLOR', 'NO_COLOR']) {
          assert.equal(process.env[key], ${JSON.stringify(flags)}[key]);
        }
        fs.writeSync(1, Buffer.from(${JSON.stringify(stdout)}));
        fs.writeSync(2, Buffer.from(${JSON.stringify(stderr)}));
        process.exit(31);
      `,
        ],
        { tty, overrides: flags },
      );
      const label = `capture control ${tty ? 'PTY' : 'pipe'} ${JSON.stringify(flags)}`;
      assertExit(observed, 31, label);
      assert.deepEqual(observed.stdout, Buffer.from(stdout), label);
      assert.deepEqual(observed.stderr, Buffer.from(stderr), label);
    }
  }

  for (const tty of [false, true]) {
    fs.rmSync(trace, { force: true });
    const control = await capture(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      process.on('SIGINT', () => {});
      process.stdout.write('{}\\n', () => setTimeout(() => process.exit(31), 10));
    `,
      ],
      { tty, overrides: probeEnv },
    );
    const label = `uncontained preload control ${tty ? 'PTY' : 'pipe'}`;
    assertExit(control, 31, label);
    const liveTicks = assertTrace(label);
    assert(
      liveTicks > 0,
      `${label}: interval must fire before exit is requested`,
    );
    for (const [channel, names] of [
      ['stdout', ['console.log', 'stdout.write']],
      ['stderr', ['console.error', 'stderr.write']],
    ]) {
      const lines = (phase) =>
        names.map((name) => `${marker}${phase}:${name}\n`).join('');
      const expected =
        lines('startup') +
        (channel === 'stdout' ? '{}\n' : '') +
        lines('post-flush') +
        lines('live-timer').repeat(liveTicks) +
        lines('shutdown-timer') +
        lines('exit');
      assert.deepEqual(
        control[channel],
        Buffer.from(expected),
        `${label} ${channel}`,
      );
    }

    fs.rmSync(trace);
    const brief = await capture(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      const streams = [process.stdout, process.stderr];
      const original = streams.map((stream) => stream.write.bind(stream));
      const discard = () => true;
      for (const stream of streams) stream.write = discard;
      process.on('SIGINT', () => {});
      original[0]('{}\\n', () => {
        Promise.resolve().then(() => queueMicrotask(() => {
          for (const [index, stream] of streams.entries()) {
            stream.write = (...args) => discard(...args);
            stream.write = original[index];
            stream.write = discard;
            Object.defineProperty(stream, 'write', { value: original[index] });
            stream.write = discard;
            delete stream.write;
            stream.write = discard;
          }
          process.exit(31);
        }));
      });
    `,
      ],
      { tty, overrides: probeEnv },
    );
    const briefLabel = `brief writer control ${tty ? 'PTY' : 'pipe'}`;
    assertExit(brief, 31, briefLabel);
    assertTrace(briefLabel);
    for (const channel of ['stdout', 'stderr']) {
      const envelope = channel === 'stdout' ? '{}\n' : '';
      const probes = `${marker}writer-change:${channel}.write\n`.repeat(3);
      assert.deepEqual(
        brief[channel],
        Buffer.from(envelope + probes),
        `${briefLabel} ${channel}`,
      );
    }
  }
}

export async function assertOutputParity(executable, args, expected) {
  for (const flags of colors) {
    const label = `T2.5 ${expected.outcome} ${JSON.stringify(flags)}`;
    const pipe = await capture(executable, args, { overrides: flags });
    const pty = await capture(executable, args, {
      tty: true,
      overrides: flags,
    });
    assertEnvelope(pipe, expected, `${label} pipe`);
    assertExit(pty, expected.status, `${label} PTY`);
    for (const channel of ['stdout', 'stderr']) {
      assert.deepEqual(pty[channel], pipe[channel], `${label} PTY ${channel}`);
      for (const result of [pipe, pty]) {
        assert(
          !result[channel].includes(0x1b),
          `${label} ${channel} contains ESC`,
        );
      }
    }
  }
}

function assertTrace(label) {
  const attempts = (phase) =>
    ['console.log', 'stdout.write', 'console.error', 'stderr.write'].map(
      (method) => `attempt:${marker}${phase}:${method}`,
    );
  const actual = fs.readFileSync(trace, 'utf8').split('\n');
  const live = attempts('live-timer');
  const liveTicks = actual.filter((line) => line === live[0]).length;
  assert.deepEqual(
    actual,
    [
      ...attempts('startup'),
      'stdout-flushed',
      ...attempts('post-flush'),
      ...Array.from({ length: liveTicks }, () => live).flat(),
      'exit-requested',
      ...attempts('shutdown-timer'),
      ...attempts('exit'),
      '',
    ],
    label,
  );
  return liveTicks;
}

export async function assertLateWrites(executable, args, expected) {
  for (const tty of [false, true]) {
    fs.rmSync(trace, { force: true });
    const label = `T2.6c ${args[0]} (${expected.outcome}) ${tty ? 'PTY' : 'pipe'}`;
    const result = await capture(executable, args, {
      tty,
      overrides: probeEnv,
    });
    assertTrace(label);
    for (const channel of ['stdout', 'stderr']) {
      assert(!result[channel].includes(marker), `${label} ${channel} leaked`);
    }
    assertEnvelope(result, expected, label);
  }
}
