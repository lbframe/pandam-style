/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  AUDIT_STEPS,
  OPERATION_BINDINGS,
} from '@pandamstyle/compiler/agent/client';
import {
  INVOCATION_OPTIONS,
  parseInvocation,
  STANDALONE_GRANTS,
} from '../invocation.js';

// The CLI options that a server fixes for its whole life. The operation, its
// input and its request id belong to one call.
const LAUNCH_OPTIONS = Object.freeze(
  Object.fromEntries(
    Object.entries(INVOCATION_OPTIONS).filter(
      ([name]) => name !== 'input' && name !== 'request-id',
    ),
  ),
);
const SESSION_OPTIONS = ['session-input', 'deadline-ms'];
const RESPONSE_OPTIONS = ['view', 'max-response-bytes'];

const WORKSPACE_GRANTS = ['mutate-sources'];
// With `attach`, a grant lets this server forward an operation. The owner still
// decides with the grants of its own host.
const GRANTS = Object.freeze({
  none: WORKSPACE_GRANTS,
  attach: [
    ...WORKSPACE_GRANTS,
    'materialize-audit',
    'simulate',
    'run-checks',
    'extend-design-system',
  ],
  standalone: [...WORKSPACE_GRANTS, ...STANDALONE_GRANTS],
});

/**
 * Read the launch options. Returns null for a refused launch. Every later call
 * reads its project, owner mode and grants from this frozen value.
 */
export function parseLaunch(args) {
  let parsed;
  try {
    parsed = parseArgs({ args, options: LAUNCH_OPTIONS, tokens: true });
  } catch {
    return null;
  }
  const { values, tokens } = parsed;
  const single = tokens
    .map(({ name }) => name)
    .filter((name) => !LAUNCH_OPTIONS[name].multiple);
  const owner = values.owner ?? 'attach';
  if (
    new Set(single).size !== single.length ||
    !Object.hasOwn(GRANTS, owner) ||
    values.project === '' ||
    values.grant?.some((grant) => !GRANTS[owner].includes(grant)) ||
    (owner === 'none' &&
      ['check', 'rev', ...SESSION_OPTIONS].some((name) => values[name] != null))
  )
    return null;
  const launch = Object.freeze({
    projectDir: path.resolve(values.project ?? '.'),
    owner,
    grants: Object.freeze(['consult', ...(values.grant ?? [])]),
    values: Object.freeze(values),
  });
  // The CLI's own parser validates the remaining values once, before any call.
  const probe = invocationOf(launch, AUDIT_STEPS[0], { rev: {} });
  return probe.failure == null ? launch : null;
}

/**
 * The invocation of one call, built by the CLI's parser. The operation name is
 * the only caller value in it, and it follows the option terminator. `inputs`
 * holds the input properties of an offered operation, and is undefined for any
 * other. The owner mode of the latter is `none`, so the local SDK refuses it:
 * no owner is contacted and no configuration is loaded.
 */
export function invocationOf(launch, operation, inputs) {
  const { values, projectDir, grants } = launch;
  const owner =
    inputs != null && OPERATION_BINDINGS[operation] === 'session'
      ? launch.owner
      : 'none';
  const args = [`--project=${projectDir}`, `--owner=${owner}`];
  const forward = (names) => {
    for (const name of names)
      if (values[name] != null) args.push(`--${name}=${values[name]}`);
  };
  forward(RESPONSE_OPTIONS);
  if (owner !== 'none') forward(SESSION_OPTIONS);
  if (owner !== 'none' && Object.hasOwn(inputs, 'rev')) forward(['rev']);
  if (owner !== 'none' && values.check && AUDIT_STEPS.includes(operation))
    args.push('--check');
  if (owner === 'standalone')
    for (const grant of STANDALONE_GRANTS)
      if (grants.includes(grant)) args.push(`--grant=${grant}`);
  if (operation === 'install.apply' && grants.includes('mutate-sources'))
    args.push('--grant=mutate-sources');
  return parseInvocation([...args, '--', operation]);
}
