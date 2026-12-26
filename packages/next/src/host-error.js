/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { Codes, PmsError } from '@pandamstyle/compiler';

const diagnosticOf = (code, rule, message, context) => ({
  schemaVersion: 1,
  code,
  severity: 'error',
  phase: 'next',
  message,
  source: null,
  location: null,
  rule,
  context,
  autofix: null,
});

/** An expected failure of this host. `code` stays on the error for callers. */
export function hostError(code, rule, message, context = {}) {
  return Object.assign(
    new PmsError([diagnosticOf(code, rule, message, context)]),
    { code },
  );
}

/** A configuration that this host does not support. */
export const unsupported = (message, context) =>
  hostError(Codes.UNSUPPORTED_FEATURE, 'next.host-contract', message, context);

const STALE = [Codes.STALE_REVISION, 'PMS_STALE_PUBLICATION'];

/** The code of a failure, without the text or the path of a system error. */
export function publicCode(error) {
  const code = error?.code ?? error?.diagnostics?.[0]?.code;
  return typeof code === 'string' && /^PMS_[A-Z_]+$/.test(code) ? code : null;
}

/** A newer compilation follows it: it is no failure of the host. */
export const isSuperseded = (error) => STALE.includes(publicCode(error));

/** What a development host did not serve, for `session.status`. */
export const hostFailure = (reason, error = null) =>
  Object.freeze({
    code: Codes.WATCHER_UNAVAILABLE,
    rule: 'next.compilation',
    reason,
    causeCode: publicCode(error),
  });

/** The diagnostics of any failure. A fault without a code keeps no text. */
export function failureDiagnostics(error) {
  if (Array.isArray(error?.diagnostics) && error.diagnostics.length > 0)
    return error.diagnostics;
  if (typeof error?.code === 'string' && error.code.startsWith('PMS_'))
    return [
      diagnosticOf(
        error.code,
        'next.transport',
        error.message,
        error.details ?? {},
      ),
    ];
  return [
    diagnosticOf(
      'PMS_COORDINATOR_ERROR',
      'next.host-fault',
      'The host failed outside its expected errors.',
      {
        errorClass: error?.name ?? null,
        systemCode: typeof error?.code === 'string' ? error.code : null,
      },
    ),
  ];
}

const refusalFile = (credentialFile) =>
  path.join(path.dirname(credentialFile), 'refusal.json');

/**
 * Next evaluates its configuration in its own process and prints what that
 * throws. Under `pandamstyle-next`, the refusal is also left for the command,
 * in its private directory. `null` withdraws it after a configuration passed.
 */
export function recordRefusal(
  error,
  credentialFile = process.env.PMS_NEXT_COORDINATOR_FILE,
) {
  if (!credentialFile) return;
  try {
    if (error == null) fs.rmSync(refusalFile(credentialFile), { force: true });
    else
      fs.writeFileSync(
        refusalFile(credentialFile),
        JSON.stringify(failureDiagnostics(error)),
        { mode: 0o600 },
      );
  } catch {
    // The error itself is still thrown to Next.
  }
}

/** The diagnostics that the configuration left, or `null`. */
export function readRefusal(credentialFile) {
  try {
    return JSON.parse(fs.readFileSync(refusalFile(credentialFile), 'utf8'));
  } catch {
    return null;
  }
}
