#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { failureDiagnostics, readRefusal, unsupported } from './host-error.js';
import { createSupervisor, resolveInstalledNext } from './supervisor.js';

/**
 * The stage that failed, as an exit status. Next's own status passes through,
 * so these stay away from the ones it uses.
 */
const EXIT_STATUS = Object.freeze({
  arguments: 40,
  bootstrap: 41,
  publication: 42,
  cleanup: 43,
});
const RECORD_OPTION = '--record-file=';

let recordFile = null;

/**
 * One machine record per failure. It goes to the file the caller named, which
 * Next never writes to. Without one it is a JSON line on stderr, written before
 * Next starts or after it has closed.
 */
function report(command, stage, exitCode, diagnostics) {
  // A path of this project is written from its directory.
  const prefix = JSON.stringify(process.cwd() + path.sep).slice(1, -1);
  const record =
    JSON.stringify({
      schemaVersion: 1,
      kind: 'pandamstyle-next-failure',
      command,
      stage,
      exitCode,
      code: diagnostics[0].code,
      diagnostics,
    }).replaceAll(prefix, '') + '\n';
  process.exitCode = exitCode;
  if (recordFile != null) {
    try {
      const temporary = `${recordFile}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, record, { mode: 0o600 });
      fs.renameSync(temporary, recordFile);
      return;
    } catch {
      // The failure is never lost with its file.
    }
  }
  process.stderr.write(record);
}

const fail = (command, stage, error) =>
  report(command, stage, EXIT_STATUS[stage], failureDiagnostics(error));

/** The arguments for Next, or a refusal. */
function nextArguments(command, args) {
  if (
    !['dev', 'build'].includes(command) ||
    !args.includes('--turbopack') ||
    args.includes('--webpack') ||
    args.includes('--turbo')
  )
    throw unsupported(
      'Run pandamstyle-next dev --turbopack or pandamstyle-next build --turbopack explicitly.',
      { reason: 'command-or-bundler' },
    );
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--turbopack') continue;
    if (command === 'dev' && /^--(?:port|hostname)=.+$/.test(argument))
      continue;
    if (
      command === 'dev' &&
      ['--port', '-p', '--hostname', '-H'].includes(argument) &&
      typeof args[index + 1] === 'string' &&
      !args[index + 1].startsWith('-')
    ) {
      index += 1;
      continue;
    }
    throw unsupported(
      'The qualified command uses the current consumer directory. Only --turbopack, --record-file and dev --port/--hostname options are supported; positional directories and other Next flags require qualification.',
      { reason: 'argument', index },
    );
  }
  return args;
}

async function main() {
  const [command, ...input] = process.argv.slice(2);
  const named = input.find((argument) => argument.startsWith(RECORD_OPTION));
  if (named != null && named.length > RECORD_OPTION.length) {
    recordFile = path.resolve(named.slice(RECORD_OPTION.length));
    // A record of an earlier run is no answer to this one.
    fs.rmSync(recordFile, { force: true });
  }
  let args;
  try {
    args = nextArguments(
      command,
      recordFile == null ? input : input.filter((item) => item !== named),
    );
  } catch (error) {
    // A word that is no command is the caller's text, and is not repeated.
    const known = ['dev', 'build'].includes(command) ? command : null;
    return fail(known, 'arguments', error);
  }
  let next;
  let supervisor;
  try {
    next = await resolveInstalledNext(process.cwd());
    supervisor = await createSupervisor(process.cwd(), { command });
  } catch (error) {
    return fail(command, 'bootstrap', error);
  }
  let child;
  let requestedSignal;
  let failure = null;
  const failed = (stage, diagnostics) => {
    failure ??= { stage, diagnostics };
  };
  const forward = (signal) => {
    requestedSignal = signal;
    child?.kill(signal);
  };
  const terminate = () => forward('SIGTERM');
  const interrupt = () => forward('SIGINT');
  process.on('SIGTERM', terminate);
  process.on('SIGINT', interrupt);
  let stage = 'bootstrap';
  try {
    const env = {
      ...process.env,
      PMS_NEXT_COORDINATOR_FILE: supervisor.credentialFile,
    };
    delete env.NODE_PATH;
    child = spawn(process.execPath, [next.binary, command, ...args], {
      cwd: supervisor.root,
      env,
      stdio: 'inherit',
    });
    const outcome = await new Promise((resolve, reject) => {
      const onClose = (code, signal) => {
        supervisor
          .recordNextProcessExit({
            exitCode: code,
            signal,
            childPid: child.pid,
          })
          .then(() => resolve({ code, signal }), reject);
      };
      child.once('close', onClose);
      child.once('error', (error) => {
        supervisor.stopRegistration();
        child.removeListener('close', onClose);
        reject(error);
      });
    });
    stage = 'publication';
    if (outcome.code === 0 && command === 'build')
      await supervisor.finishSuccessfulProduction({
        exitCode: outcome.code,
        signal: outcome.signal,
      });
    process.exitCode =
      outcome.code ??
      ((outcome.signal ?? requestedSignal) === 'SIGINT' ? 130 : 143);
    // Next printed the refusal of its configuration, and exits like any failure.
    const refusal =
      outcome.code == null || outcome.code === 0
        ? null
        : readRefusal(supervisor.credentialFile);
    if (refusal != null) failed('bootstrap', refusal);
  } catch (error) {
    failed(stage, failureDiagnostics(error));
  } finally {
    process.removeListener('SIGTERM', terminate);
    process.removeListener('SIGINT', interrupt);
    try {
      await supervisor.close();
    } catch (error) {
      // A completed production receipt stays valid, and so does the status.
      if (supervisor.productionCompleted && process.exitCode === 0)
        report(command, 'cleanup', 0, failureDiagnostics(error));
      else failed('cleanup', failureDiagnostics(error));
    }
  }
  if (failure != null)
    report(
      command,
      failure.stage,
      EXIT_STATUS[failure.stage],
      failure.diagnostics,
    );
}

main().catch((error) => fail(null, 'bootstrap', error));
