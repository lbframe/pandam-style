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

const RECORD_KIND = 'pandamstyle-next-failure';
const RECORD_LIMIT = 1024 * 1024;

let recordFile = null;

/**
 * Whether the command may replace this path: it is absent, or it holds a record
 * of an earlier run. Any other file belongs to the project, and a link or a
 * directory is never followed or replaced. The directory is in the project.
 */
function recordFileRefusal(file) {
  let directory;
  try {
    directory = fs.realpathSync(path.dirname(file));
  } catch {
    // Nothing is there to replace, and the record goes to stderr.
    return null;
  }
  const relative = path.relative(fs.realpathSync(process.cwd()), directory);
  if (relative.split(path.sep)[0] === '..' || path.isAbsolute(relative))
    return 'record-file-outside-project';
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    return error.code === 'ENOENT' ? null : 'record-file-unreadable';
  }
  if (!stat.isFile() || stat.size > RECORD_LIMIT) return 'record-file-in-use';
  try {
    const { kind } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return kind === RECORD_KIND ? null : 'record-file-in-use';
  } catch {
    return 'record-file-in-use';
  }
}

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
      kind: RECORD_KIND,
      command,
      stage,
      exitCode,
      code: diagnostics[0].code,
      diagnostics,
    }).replaceAll(prefix, '') + '\n';
  process.exitCode = exitCode;
  // The path is checked again: the run may have put a file there.
  if (recordFile != null && recordFileRefusal(recordFile) == null) {
    try {
      const temporary = `${recordFile}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, record, { mode: 0o600, flag: 'wx' });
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
  let refusedFile = null;
  if (named != null && named.length > RECORD_OPTION.length) {
    const file = path.resolve(named.slice(RECORD_OPTION.length));
    refusedFile = recordFileRefusal(file);
    if (refusedFile == null) {
      recordFile = file;
      // A record of an earlier run is no answer to this one.
      fs.rmSync(recordFile, { force: true });
    }
  }
  let args;
  try {
    if (refusedFile != null)
      throw unsupported(
        '--record-file names a path in the project that is absent or holds an earlier record of this command.',
        { reason: refusedFile },
      );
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
