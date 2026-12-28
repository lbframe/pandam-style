/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CHECK_BROWSER,
  CHECK_REPORT_CLAIM,
  boundLimitations,
} from '../evidence.js';
import { validateSchema } from '../schema.js';
import { obj } from '../schemas.js';
import { DEFAULT_REQUEST_LIMITS, snapshotRequest } from '../snapshot.js';
import { readCheckInputs, readProgram } from './inputs.js';
import { runProgram } from './process.js';

const MAX_REPORT_BYTES = 64 * 1024;
const REPORT_FILE = obj({ ...CHECK_REPORT_CLAIM, browser: CHECK_BROWSER });
const REPORT_LIMITS = Object.freeze({
  ...DEFAULT_REQUEST_LIMITS,
  maxRequestBytes: Infinity,
  maxStringBytes: Infinity,
  maxArrayItems: Infinity,
});

/** Opens a file that the program wrote, or returns null. Never a link. */
async function openWritten(file) {
  let handle;
  try {
    handle = await fsp.open(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  if ((await handle.stat()).isFile()) return handle;
  await handle.close();
  throw new Error('Expected a file.');
}

async function readReport(file) {
  const handle = await openWritten(file);
  if (handle == null) return { absent: true };
  try {
    const { size } = await handle.stat();
    if (size > MAX_REPORT_BYTES) return {};
    const bytes = await handle.readFile();
    const parsed = snapshotRequest(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      REPORT_LIMITS,
    );
    if (!parsed.ok) return {};
    // Long explanations are cut, as for any other executor.
    const limitations = parsed.value?.limitations;
    const report =
      Array.isArray(limitations) &&
      limitations.every((text) => typeof text === 'string')
        ? { ...parsed.value, limitations: boundLimitations(limitations) }
        : parsed.value;
    return validateSchema(REPORT_FILE, report) == null ? { report } : {};
  } finally {
    await handle.close();
  }
}

async function readArtifact(file, write, signal) {
  const handle = await openWritten(file);
  if (handle == null) return;
  try {
    const chunk = Buffer.allocUnsafe(65536);
    for (;;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) return;
      write('artifact', chunk.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
}

/**
 * The executor of one request for a declared check. The collector decides what
 * the result is worth. This keeps one more fact for the agent: `ended()`, the
 * closed reason of a run that gave no usable report, or null.
 */
export function createCheckExecutor({
  declaration,
  rootDir,
  secret,
  signal: requestSignal,
}) {
  const { command, inputs, env: names } = declaration;
  let first = null;
  let running = null;
  let reason = null;
  let deadline = null;

  const keyed = (...values) =>
    createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');

  function variables() {
    const env = {};
    for (const name of ['PATH', ...names])
      if (process.env[name] !== undefined) env[name] = process.env[name];
    return env;
  }

  const interruption = () =>
    requestSignal.aborted
      ? 'cancelled'
      : deadline?.aborted
        ? 'check-deadline'
        : null;

  async function read(context) {
    const { snapshot } = context;
    deadline = context.signal;
    const signal = AbortSignal.any([requestSignal, deadline]);
    signal.throwIfAborted();
    const env = variables();
    const [program, seen] = await Promise.all([
      readProgram(command[0], {
        rootDir,
        searchPath: env.PATH ?? '',
        signal,
      }),
      readCheckInputs({
        rootDir,
        sources: snapshot.moduleArtifacts.map(({ source, sourceDigest }) => ({
          source,
          sourceDigest,
        })),
        inputs,
        signal,
      }),
    ]);
    if (first == null) {
      if (!seen.current) throw new Error('The inputs are not current.');
      first = seen;
    }
    return {
      program,
      env,
      observation: {
        snapshotId: snapshot.snapshotId,
        // The same bytes written again during a run count as a change.
        inputDigest: keyed(
          'inputs',
          seen.content,
          seen.stamp === first.stamp ? null : seen.stamp,
        ),
        environment: {
          digest: keyed('environment', command, env, program),
          tools: [
            { name: 'node', version: process.version },
            { name: 'command', version: program?.digest ?? 'absent' },
          ],
          browser: null,
        },
      },
    };
  }

  const without = (status, ended, exitCode = null) => {
    reason = ended;
    return {
      observation: null,
      report: { status, exitCode, verdict: null, limitations: [ended] },
    };
  };

  async function execute(context) {
    const signal = AbortSignal.any([requestSignal, context.signal]);
    const interrupted = () => without('incomplete', interruption());
    let directory;
    try {
      const { program, env, observation } = await read(context);
      if (program == null) return without('failed', 'tool-missing');
      directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'pms-check-'));
      const reportFile = path.join(directory, 'report.json');
      const artifactFile = path.join(directory, 'artifact');
      const { started: ran, exitCode } = await runProgram({
        file: program.file,
        args: command.slice(1),
        cwd: rootDir,
        env: {
          ...env,
          PANDAMSTYLE_CHECK_REPORT: reportFile,
          PANDAMSTYLE_CHECK_ARTIFACT: artifactFile,
        },
        mark: randomUUID(),
        signal,
        write: context.write,
      });
      if (signal.aborted) return interrupted();
      if (!ran) return without('failed', 'tool-start-failed');
      if (exitCode == null) return without('failed', 'tool-terminated');
      let written;
      try {
        await readArtifact(artifactFile, context.write, signal);
        written = await readReport(reportFile);
      } catch {
        if (signal.aborted) return interrupted();
        written = {};
      }
      if (written.absent)
        return without(
          exitCode === 0 ? 'incomplete' : 'failed',
          'report-missing',
          exitCode,
        );
      if (written.report == null)
        return without('failed', 'report-invalid', exitCode);
      const { browser, ...claim } = written.report;
      return {
        observation: {
          ...observation,
          environment: { ...observation.environment, browser },
        },
        report: { ...claim, exitCode },
      };
    } catch {
      return signal.aborted
        ? interrupted()
        : without('failed', 'tool-start-failed');
    } finally {
      if (directory != null)
        await fsp
          .rm(directory, { recursive: true, force: true })
          .catch(() => {});
    }
  }

  return Object.freeze({
    browserFrom: 'run',
    observe: async (context) => (await read(context)).observation,
    run(context) {
      running = execute(context);
      return running;
    },
    ended: () => reason ?? interruption(),
    /** Resolves when nothing of the run is left. */
    settled: async () => {
      await running;
    },
  });
}
