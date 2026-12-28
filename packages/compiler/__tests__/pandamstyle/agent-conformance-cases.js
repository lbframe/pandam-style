/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-02.6: the conformance cases that the SDK, the CLI and the MCP server
 * share. The rows are data. One runner in agent-mcp-test.js sends each row
 * through the three surfaces and compares the envelopes.
 *
 * - `owner`: `live`, `faulty` (its check hook throws), `slow` (its handshake
 *   waits until the caller cancelled) or `none`.
 * - `input`: `$rev` is the owner's revision, `$stale` one it never had and
 *   `$large` a list over the request limit.
 * - `attach`: false when the local registry must answer: the SDK caller does not
 *   attach and the CLI gets `--owner none`.
 * - `frame`: the request frame fields a caller may set.
 * - `failure`: `[outcome, reason]`, or null for a success.
 * - `varies`: the envelope fields that name the refusing side, with the reason
 *   in `because`. Every other field is equal byte for byte.
 * - `silent`: MCP sends no response, as its specification asks.
 */

'use strict';

const CONFORMANCE_CASES = Object.freeze([
  {
    name: 'success',
    owner: 'live',
    operation: 'check',
    input: { rev: '$rev' },
    failure: null,
  },
  {
    name: 'success with frame fields',
    owner: 'live',
    operation: 'check',
    input: { rev: '$rev' },
    frame: {
      requestId: 'conformance-1',
      view: 'detail',
      maxResponseBytes: 300000,
    },
    failure: null,
  },
  {
    name: 'success without a session',
    owner: 'none',
    operation: 'discover',
    input: { include: ['versions', 'config-files', 'owners'] },
    failure: null,
  },
  {
    name: 'invalid input',
    owner: 'live',
    operation: 'check',
    input: { rev: '$rev', project: '/elsewhere' },
    failure: ['invalid-input', 'schema-additional-properties'],
  },
  {
    name: 'missing input',
    owner: 'live',
    operation: 'check',
    input: {},
    failure: ['invalid-input', 'schema-required'],
  },
  {
    name: 'invalid frame field',
    owner: 'live',
    operation: 'check',
    input: { rev: '$rev' },
    frame: { maxResponseBytes: 1 },
    failure: ['invalid-input', 'response-floor'],
  },
  {
    name: 'unknown operation',
    owner: 'none',
    operation: 'unknown.operation',
    input: {},
    failure: ['invalid-input', 'unknown-operation'],
    attach: false,
  },
  {
    name: 'planned operation',
    owner: 'none',
    operation: 'session.apply-changes',
    input: {},
    failure: ['unsupported-capability', 'planned'],
    attach: false,
  },
  {
    name: 'denied configuration grant',
    owner: 'none',
    operation: 'session.open',
    input: { config: 'pandamstyle.config.js', mode: 'standalone' },
    failure: ['denied-access', 'missing-grant'],
  },
  {
    name: 'denied write grant',
    owner: 'live',
    operation: 'audit.materialize',
    input: { rev: '$rev', expectedGenerationId: null },
    failure: ['denied-access', 'missing-grant'],
    varies: ['identities', 'limits'],
    because:
      'the MCP server refuses before it contacts the owner, so it names no session and its answer has fewer bytes',
  },
  {
    name: 'stale revision',
    owner: 'live',
    operation: 'check',
    input: { rev: '$stale' },
    failure: ['stale-revision', 'revision-mismatch'],
  },
  {
    name: 'payload limit',
    owner: 'live',
    operation: 'query',
    input: { rev: '$rev', filter: '$large' },
    failure: ['invalid-input', 'request-too-large'],
    varies: ['diagnostics', 'limits'],
    because:
      'a transport names its own field in the path of its refusal, which changes the byte count',
  },
  {
    name: 'cancellation before dispatch',
    owner: 'slow',
    operation: 'check',
    input: { rev: '$rev' },
    failure: ['cancelled', 'before-start'],
    silent: true,
  },
  {
    name: 'internal error',
    owner: 'faulty',
    operation: 'check',
    input: { rev: '$rev' },
    failure: ['internal-error', 'unclassified'],
  },
  {
    name: 'no owner found',
    owner: 'none',
    operation: 'session.status',
    input: {},
    failure: ['owner-required', 'owner-absent'],
  },
]);

module.exports = { CONFORMANCE_CASES };
