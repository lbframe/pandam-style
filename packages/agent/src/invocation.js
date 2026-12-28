/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  AGENT_PROTOCOL_VERSION,
  AUDIT_STEPS,
  MAX_REQUEST_BYTES,
  OPERATION_BINDINGS,
  PLANNED_OPERATIONS,
  REVISION_OPERATIONS,
  WORKSPACE_OPERATIONS,
  invalidTransportRequest,
  readBoundedStdin,
} from '@pandamstyle/compiler/agent/client';

const OWNERS = Object.freeze(['none', 'attach', 'standalone']);
const VIEWS = Object.freeze(['compact', 'detail']);
// What a caller can add to a standalone session, which has no host to ask.
export const STANDALONE_GRANTS = Object.freeze([
  'materialize-audit',
  'publish',
]);
const INSTALL_GRANT = 'mutate-sources';
const MAX_TIMEOUT = 2147483647;
const STRING = Object.freeze({ type: 'string' });

export const INVOCATION_OPTIONS = Object.freeze({
  input: STRING,
  project: STRING,
  owner: STRING,
  'session-input': STRING,
  rev: STRING,
  check: Object.freeze({ type: 'boolean' }),
  grant: Object.freeze({ ...STRING, multiple: true }),
  view: STRING,
  'max-response-bytes': STRING,
  'request-id': STRING,
  'deadline-ms': STRING,
});

export const FRAME_SOURCES = Object.freeze({
  protocol: null,
  protocolVersion: 'sdk',
  operation: 'positional',
  input: 'input',
  requestId: 'request-id',
  view: 'view',
  maxResponseBytes: 'max-response-bytes',
});

const refusal = (reason, path) => ({
  failure: invalidTransportRequest(reason, path),
});
const optionFailure = (reason, option) =>
  refusal(reason, ['argv', ...(option == null ? [] : [option])]);

function readJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function acceptedOwners(operation) {
  if (WORKSPACE_OPERATIONS.includes(operation))
    return operation === 'session.open' ? ['none', 'standalone'] : ['none'];
  return OPERATION_BINDINGS[operation] === 'none' ? ['none', 'attach'] : OWNERS;
}

/** The owner modes of a command and the options that depend on its name. */
function ownerModes(operation) {
  return {
    modes: acceptedOwners(operation),
    checkable: AUDIT_STEPS.includes(operation),
    workspaceGrant: operation === 'install.apply' ? INSTALL_GRANT : null,
  };
}

export function parseInvocation(args) {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: INVOCATION_OPTIONS,
      allowPositionals: true,
      tokens: true,
    });
  } catch (error) {
    return optionFailure(
      error?.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION'
        ? 'schema-additional-properties'
        : 'schema-type',
    );
  }
  const { positionals, tokens, values } = parsed;
  if (positionals.length !== 1 || positionals[0].length === 0)
    return optionFailure(
      positionals.length === 0 ? 'schema-required' : 'schema-type',
      'operation',
    );
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option' || INVOCATION_OPTIONS[token.name].multiple)
      continue;
    if (seen.has(token.name))
      return optionFailure('schema-max-items', token.name);
    seen.add(token.name);
  }
  const [operation] = positionals;
  const { modes, checkable, workspaceGrant } = ownerModes(operation);
  const owner = values.owner ?? (modes === OWNERS ? 'attach' : 'none');
  if (!modes.includes(owner)) return optionFailure('schema-enum', 'owner');
  if (
    values.check &&
    (!checkable || (values.owner !== 'attach' && values.owner !== 'standalone'))
  )
    return optionFailure('schema-enum', 'check');
  if (values.view != null && !VIEWS.includes(values.view))
    return optionFailure('schema-enum', 'view');
  if (values.rev != null && values.rev !== 'session')
    return optionFailure('schema-enum', 'rev');
  const allowedGrants =
    owner === 'standalone' ? STANDALONE_GRANTS : [workspaceGrant];
  if (values.grant?.some((grant) => !allowedGrants.includes(grant)))
    return optionFailure('schema-enum', 'grant');
  if (values.project === '')
    return optionFailure('schema-min-length', 'project');
  for (const option of ['max-response-bytes', 'deadline-ms']) {
    const text = values[option];
    if (text == null) continue;
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)))
      return optionFailure('schema-type', option);
    if (Number(text) < 1) return optionFailure('schema-minimum', option);
    if (option === 'deadline-ms' && Number(text) > MAX_TIMEOUT)
      return optionFailure('schema-maximum', option);
  }
  const implementedSession =
    OPERATION_BINDINGS[operation] === 'session' &&
    !PLANNED_OPERATIONS.includes(operation);
  const step =
    owner === 'attach'
      ? 'session.attach'
      : owner === 'standalone' && implementedSession
        ? 'session.open'
        : null;
  if (step === null) {
    for (const option of ['session-input', 'rev'])
      if (values[option] != null) return optionFailure('schema-enum', option);
  }
  const sessionText = values['session-input'];
  if (sessionText != null && Buffer.byteLength(sessionText) > MAX_REQUEST_BYTES)
    return optionFailure('request-too-large', 'session-input');
  // Without it, `session.open` finds the project in the host configuration.
  const sessionInput =
    sessionText != null
      ? readJson(sessionText)
      : step === 'session.open'
        ? { mode: 'standalone' }
        : {};
  if (!isObject(sessionInput))
    return optionFailure('schema-type', 'session-input');

  const frame = { operation, protocolVersion: AGENT_PROTOCOL_VERSION };
  const checkFrame = {
    operation: 'check',
    protocolVersion: AGENT_PROTOCOL_VERSION,
  };
  for (const key of ['requestId', 'view', 'maxResponseBytes']) {
    const text = values[FRAME_SOURCES[key]];
    if (text == null) continue;
    const value = key === 'maxResponseBytes' ? Number(text) : text;
    frame[key] = value;
    checkFrame[key] = value;
  }
  return {
    projectDir: path.resolve(values.project ?? '.'),
    standalone:
      owner === 'standalone' &&
      (operation === 'session.open' || step === 'session.open'),
    standaloneGrants: STANDALONE_GRANTS.filter((grant) =>
      values.grant?.includes(grant),
    ),
    install: values.grant?.includes(INSTALL_GRANT) === true,
    check: values.check === true ? checkFrame : null,
    frame,
    step,
    sessionInput:
      step === 'session.attach' &&
      !Object.hasOwn(sessionInput, 'protocolVersions')
        ? { ...sessionInput, protocolVersions: [AGENT_PROTOCOL_VERSION] }
        : sessionInput,
    bindRevision: values.rev === 'session',
    // A standalone revision ends with its command, so no caller can name it.
    // A command that may write still says `--rev session`.
    defaultRevision:
      step === 'session.open' &&
      values.grant == null &&
      REVISION_OPERATIONS.includes(operation),
    deadline:
      step === 'session.attach' && values['deadline-ms'] != null
        ? Number(values['deadline-ms'])
        : undefined,
    input: values.input,
  };
}

/** The JSON input. `path` names the transport field that holds it. */
export async function readInput(text, path = ['argv', 'input']) {
  if (text == null) return { value: {} };
  if (text === '-') {
    text = await readBoundedStdin();
    if (text === null) return refusal('request-too-large', path);
  }
  if (Buffer.byteLength(text) > MAX_REQUEST_BYTES)
    return refusal('request-too-large', path);
  return { value: readJson(text) };
}
