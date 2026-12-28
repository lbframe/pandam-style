/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The proofs of the operations, by contract. The compiler registry says what
 * each implemented operation declares: its refusals and its effects. Each one
 * has to be named here, with a test that checks it for this operation or in
 * `gaps` and `effectGaps`. `agent-conformance.mjs` refuses anything else: a new
 * operation, a new refusal, a new reason, or an entry that the registry lost.
 *
 * A refusal is `<outcome> <code>`, without a code when the operation answers with
 * the codes of its own findings, and its reasons are separated by a space.
 *
 * A gap means that no test is named for it, not that the product is wrong. Its
 * `why` says what stops a test from provoking it. To close one, name a test that
 * asserts the reason of the answer of this operation. A test that only happens
 * to meet it is not a proof. A refusal that no path of the operation raises is
 * no gap: it leaves the registry.
 *
 * Each operation also has a `transport`, the tests of its parity on the SDK, the
 * CLI and MCP, or a `transportGap` that says what they do not cover.
 */
const t = (suite, ...path) => ({
  suite: `packages/compiler/__tests__/pandamstyle/${suite}`,
  path,
});
const SHARED = 'agent-shared-refusals-test.js';
// These blocks have one test for each operation, and replace its handler.
const around = (block) =>
  t(SHARED, 'AG-12.1 refusals around the handler', block, '{operation}');
// These run the real operation.
const unserved = (block) =>
  t(
    SHARED,
    'AG-12.1 refusals of a project that is not served',
    block,
    '{operation}',
  );
const CANDIDATE = 'agent-candidate-refusals-test.js';
const APPLY = 'agent-apply-refusals-test.js';
const OPERATION = 'agent-operation-refusals-test.js';
// These have one test for each operation and each reason.
const named = (proofOf, checks) =>
  Object.entries(checks).flatMap(([of, reasons]) =>
    reasons.split(' ').map((reason) => ({
      checks: { [of]: reason },
      proofs: [proofOf(reason)],
    })),
  );
const candidate = (block, title) =>
  t(CANDIDATE, `#419 candidate refusals from ${block}`, title);
const fromOwner = (reason) =>
  candidate('the state of the owner', `{operation}: ${reason}`);
const fromRequest = (reason) =>
  candidate('the request', `{operation}: ${reason}`);
const fromChange = (reason) =>
  candidate('a project that changed', `{operation}: ${reason}`);
const fromProject = (reason) =>
  candidate('what the project declares', `{operation}: ${reason}`);
// No project makes the real worker fail like that, so its code is replaced.
const fromWorker = (reason) =>
  candidate('an injected worker', `{operation}: injected ${reason}`);
const fromRevision = (reason) =>
  t(
    APPLY,
    '#419 apply refusals from the revision of the request',
    `{operation}: ${reason}`,
  );
const ofEdit = (...path) =>
  t(APPLY, '#419 apply refusals of a checked edit: {operation}', ...path);

/**
 * The refusals that many operations declare in the same words. The dispatcher
 * raises them before the handler, or maps a fault that the handler or the
 * session raises: the tests of `fault of ...` inject that fault. `except` names
 * the operations that the block does not try, and `only` those that it tries.
 */
export const SHARED_REFUSALS = [
  {
    checks: {
      'invalid-input PMS_INVALID_REQUEST':
        'request-too-large too-deep string-too-long array-too-long cycle accessor non-enumerable symbol-key proxy non-plain-object sparse-array unsupported-value non-finite-number',
    },
    proofs: [around('request that is not bounded plain data')],
  },
  {
    checks: {
      'invalid-input PMS_INVALID_REQUEST':
        'schema-type schema-required schema-additional-properties schema-enum schema-const schema-one-of schema-format schema-minimum schema-maximum schema-min-length schema-max-length schema-max-items',
    },
    proofs: [around('input outside the schema of the operation')],
  },
  {
    checks: {
      'invalid-input PMS_INVALID_REQUEST': 'response-floor response-ceiling',
      'unsupported-capability PMS_OPERATION_UNSUPPORTED':
        'view protocol-version',
    },
    proofs: [around('protocol version, view or response limit out of range')],
  },
  {
    checks: {
      'denied-access PMS_ACCESS_DENIED':
        'no-capability unknown-capability foreign-binding revoked missing-grant',
    },
    proofs: [around('capability that does not allow the operation')],
    except: ['protocol.operations'],
  },
  {
    checks: { 'cancelled PMS_CANCELLED': 'before-start' },
    proofs: [around('cancellation before the start')],
    except: ['protocol.operations'],
  },
  {
    checks: {
      'internal-error PMS_INTERNAL':
        'unclassified output-schema-violation unbounded-failure-record response-over-ceiling',
    },
    proofs: [around('fault of the handler')],
  },
  {
    checks: {
      'stale-revision PMS_SESSION_CLOSED': 'session-closed',
      'invalid-input PMS_INVALID_REVISION': 'already-initialized',
    },
    proofs: [unserved('session that began or ended before its binding')],
  },
  {
    checks: {
      'internal-error PMS_SESSION_INTERNAL': 'compiler-fault',
      'internal-error PMS_ABI_MISMATCH': 'compiler-fault',
      'internal-error PMS_GENERATED_ARTIFACT_MISMATCH': 'compiler-fault',
      'constraint-violation': 'validation-errors',
    },
    proofs: [around('fault of the session')],
    except: ['session.open'],
  },
  {
    checks: { 'denied-access PMS_INVALID_REVISION': 'output-owned' },
    proofs: [unserved('bootstrap that failed')],
    except: ['session.open'],
  },
  {
    checks: {
      'owner-required PMS_OWNER_REQUIRED': 'owner-absent owner-closed',
    },
    proofs: [unserved('workspace without a live owner')],
    except: ['protocol.operations', 'session.open', 'session.attach'],
  },
  {
    checks: { 'invalid-input PMS_INVALID_REVISION': 'not-initialized' },
    proofs: [unserved('session that is not initialized')],
    except: ['repair.apply', 'extend.apply'],
  },
  {
    checks: {
      'stale-revision PMS_STALE_REVISION': 'revision-mismatch',
      'invalid-input PMS_INVALID_REVISION': 'foreign-identity',
    },
    proofs: [unserved('revision that is not the current one')],
    except: ['repair.apply', 'extend.apply'],
  },
  {
    checks: { 'invalid-input PMS_INVALID_REVISION': 'not-validated' },
    proofs: [unserved('revision without a validation')],
    except: ['repair.apply', 'extend.apply', 'extend.check'],
  },
  {
    checks: {
      'constraint-violation PMS_INVALID_REVISION': 'design-system-unavailable',
    },
    proofs: [unserved('design system that is not available')],
    except: ['repair.apply', 'extend.apply'],
  },
  // The workspace raises these two itself, on the one path that forwards every
  // request to an owner, so they are tried with one operation.
  {
    checks: { 'stale-revision PMS_STALE_REVISION': 'session-changed' },
    proofs: [
      t(
        'agent-bridge-test.js',
        'AG-02.1 descriptor lifecycle and identity (AC4)',
        'reconnect after an owner restart reports the new session and refuses old revisions',
      ),
    ],
  },
  {
    checks: { 'internal-error PMS_INTERNAL': 'owner-protocol-error' },
    proofs: [
      t(
        'agent-bridge-flow-test.js',
        'AG-02.1 R3: the client consumes one frame at a time',
      ),
    ],
    except: ['protocol.operations', 'session.open'],
  },
  // The steps of a candidate, for the operations that run them. An operation
  // that another test already proves names that one itself.
  ...named(fromOwner, {
    'invalid-input PMS_INVALID_REQUEST': 'unknown-candidate',
    'unsupported-capability PMS_OPERATION_UNSUPPORTED':
      'loader-hooks-unavailable',
    'limit-exceeded PMS_LIMIT_EXCEEDED':
      'candidate-capacity check-concurrency time-limit snapshot-limit result-limit',
    'cancelled PMS_CANCELLED': 'cancelled',
  }),
  {
    checks: {
      'limit-exceeded PMS_LIMIT_EXCEEDED': 'retained-candidate-capacity',
    },
    proofs: [
      t(
        CANDIDATE,
        '#419 candidate refusals from the state of the owner',
        'table of checked records',
        '{operation}: retained-candidate-capacity',
      ),
    ],
  },
  ...named(fromChange, {
    'stale-revision PMS_STALE_REVISION': 'base-revision-advanced',
    'constraint-violation PMS_CANDIDATE_REJECTED':
      'candidate-incomplete ambiguous-candidate-evidence',
    'internal-error PMS_INTERNAL': 'provider-unsupported',
  }),
  ...named(fromProject, {
    'unsupported-capability PMS_OPERATION_UNSUPPORTED':
      'config-not-serializable',
    'constraint-violation PMS_CANDIDATE_REJECTED': 'definition-source',
  }),
  {
    checks: {
      'unsupported-capability PMS_OPERATION_UNSUPPORTED':
        'definition-not-serializable',
    },
    proofs: [
      fromProject(
        'definition-not-serializable, from an injected stack overflow',
      ),
    ],
  },
  {
    checks: {
      'constraint-violation PMS_CANDIDATE_REJECTED': 'unsupported-source-edit',
    },
    proofs: [fromProject('unsupported-source-edit')],
    except: ['repair.apply', 'extend.apply', 'migration.apply'],
  },
  ...named(fromWorker, {
    'internal-error PMS_INTERNAL':
      'worker-crashed isolation-violation compiler-identity-mismatch',
    'limit-exceeded PMS_LIMIT_EXCEEDED': 'memory-limit',
  }),
  // What the source transaction refuses to the operations that write.
  ...named(fromRevision, {
    'invalid-input PMS_INVALID_REVISION':
      'not-initialized not-validated foreign-identity',
    'constraint-violation PMS_INVALID_REVISION': 'design-system-unavailable',
    'unsupported-capability PMS_OPERATION_UNSUPPORTED':
      'source-apply-unavailable',
  }).map((entry) => ({ ...entry, only: ['repair.apply', 'extend.apply'] })),
  ...[
    ...named(ofEdit, {
      'stale-revision PMS_STALE_REVISION': 'compiler-identity-mismatch',
      'constraint-violation PMS_CANDIDATE_REJECTED':
        'unsupported-source-edit journal-invalid recovery-required',
      'limit-exceeded PMS_LIMIT_EXCEEDED': 'writer-busy',
      'internal-error PMS_INTERNAL': 'source-store-failed host-unavailable',
    }),
    {
      checks: {
        'limit-exceeded PMS_LIMIT_EXCEEDED': 'source-store-timeout',
      },
      proofs: [
        ofEdit(
          'source-store-timeout, from an injected reader that never answers',
        ),
      ],
    },
    ...named((reason) => ofEdit('after the write began', reason), {
      'constraint-violation PMS_CANDIDATE_REJECTED':
        'conflict revision-invalid not-published publication-not-observed',
    }),
  ].map((entry) => ({
    ...entry,
    only: ['repair.apply', 'extend.apply', 'migration.apply'],
  })),
];

/**
 * The effects of a consultation, for the operations with `readOnly`. The test
 * takes the operations from the registry, runs each one in both views, and
 * finds every file, ticket and configuration as it was.
 */
export const READ_ONLY_EFFECTS = {
  of: ['reads-registry', 'reads-sources', 'reads-generated', 'computes'],
  proofs: [
    t(
      'agent-protocol-test.js',
      'AG-01.1 consultations have no effect (AC4, I3, F1)',
    ),
  ],
};

// The transports are proved for an operation when a test compares its successful
// answer, or runs the same work, on more than one of the SDK, the CLI and MCP.
const TABLE = t(
  'agent-mcp-test.js',
  'one conformance table through the SDK, the CLI and MCP',
);
const MAPPING = t(
  'agent-cli-test.js',
  'packed protocol mapping has SDK parity for the operations sent to the owner',
);
const WORKFLOW = ['SDK', 'CLI', 'MCP'].map((name) => ({
  suite: 'packages/vite/test/operational-workflows.test.mjs',
  path: [
    `audit, migration with a gap, declared check and measurement through the ${name}`,
  ],
}));
const NOT_COMPARED =
  'No test compares a successful answer of this operation on the SDK, the CLI and MCP.';

export const OPERATIONS = {
  'candidate.create': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'candidate-operations-test.js',
        'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
      ),
    ],
    effects: [
      {
        of: ['computes', 'reads-sources', 'candidate-state creates-candidate'],
        proofs: [
          t(
            'candidate-operations-test.js',
            'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'invalid-changes' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'refuses changed text that UTF-8 cannot represent',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'loader-hooks-unavailable',
        },
        proofs: [
          t(
            'candidate-operations-test.js',
            'an owner whose Node has no loader hooks refuses a candidate and starts no worker',
          ),
        ],
      },
      {
        checks: { 'limit-exceeded PMS_LIMIT_EXCEEDED': 'candidate-capacity' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'repair simulation shares the candidate budget and verdict while preserving the published owner',
          ),
        ],
      },
      {
        checks: { 'limit-exceeded PMS_LIMIT_EXCEEDED': 'time-limit' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'rebinding applies the new worker timeout and timed-out declarations release their slot',
          ),
        ],
      },
      {
        checks: { 'cancelled PMS_CANCELLED': 'cancelled' },
        proofs: [
          t(
            'agent-long-session-test.js',
            'cancel of one request',
            'a candidate that nobody waits for is not kept: cancelled, or its connection lost',
          ),
        ],
      },
      ...named(fromRequest, {
        'invalid-input PMS_INVALID_REQUEST':
          'invalid-change-path invalid-edits',
        'stale-revision PMS_STALE_REVISION': 'base-diverged',
      }),
      ...named(fromWorker, {
        'internal-error PMS_INTERNAL': 'provider-unsupported',
      }),
    ],
  },
  'candidate.check': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'candidate-operations-test.js',
        'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
      ),
    ],
    effects: [
      {
        of: [
          'computes',
          'reads-sources',
          'candidate-state runs-candidate-worker',
          'candidate-state records-candidate-result',
        ],
        proofs: [
          t(
            'candidate-operations-test.js',
            'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-candidate' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'binding disposal releases an in-flight declaration and discard waits for a check',
          ),
        ],
      },
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST':
            'change-mismatch already-checked',
          'constraint-violation PMS_CANDIDATE_REJECTED': 'candidate-invalid',
          'limit-exceeded PMS_LIMIT_EXCEEDED': 'check-concurrency',
          'cancelled PMS_CANCELLED': 'cancelled',
        },
        proofs: [
          t(
            'candidate-operations-test.js',
            'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'invalid-edits' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'refuses changed text that UTF-8 cannot represent',
          ),
        ],
      },
      {
        checks: {
          'stale-revision PMS_STALE_REVISION':
            'base-revision-advanced base-diverged',
          'constraint-violation PMS_CANDIDATE_REJECTED': 'candidate-incomplete',
        },
        proofs: [
          t(
            'candidate-operations-test.js',
            'definition advances invalidate retained results and unreported dependency drift never gets a verdict',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'definition-source',
        },
        proofs: [
          t(
            'repair-operations-test.js',
            'no candidate can change a file that the definition comes from',
          ),
        ],
      },
      {
        checks: { 'limit-exceeded PMS_LIMIT_EXCEEDED': 'time-limit' },
        proofs: [
          t(
            'repair-operations-test.js',
            'a refusal, a cancellation and a time limit keep nothing and change nothing',
          ),
        ],
      },
      {
        checks: { 'limit-exceeded PMS_LIMIT_EXCEEDED': 'result-limit' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'the worker refuses an oversized result before delivery',
          ),
        ],
      },
      {
        checks: {
          'internal-error PMS_INTERNAL':
            'worker-crashed compiler-identity-mismatch',
        },
        proofs: [
          t(
            'verified-repairs-test.js',
            'every exit of a check frees its attempt, and only an attested failure is kept',
          ),
        ],
      },
      ...named(fromProject, {
        'limit-exceeded PMS_LIMIT_EXCEEDED': 'snapshot-limit',
      }),
      ...named(fromWorker, {
        'unsupported-capability PMS_OPERATION_UNSUPPORTED':
          'loader-hooks-unavailable',
      }),
    ],
  },
  'candidate.read': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'candidate-operations-test.js',
        'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
      ),
    ],
    effects: [
      {
        of: ['computes'],
        proofs: [
          t(
            'candidate-operations-test.js',
            'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-candidate' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'no-result' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'the worker refuses an oversized result before delivery',
          ),
        ],
      },
      ...named(fromOwner, {
        'invalid-input PMS_INVALID_REQUEST': 'index-out-of-range',
      }),
    ],
  },
  'candidate.cancel': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'candidate-operations-test.js',
        'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
      ),
    ],
    effects: [
      {
        of: ['candidate-state stops-candidate-worker'],
        proofs: [
          t(
            'candidate-operations-test.js',
            'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-candidate' },
        proofs: [
          t(
            'candidate-operations-test.js',
            'binding disposal releases an in-flight declaration and discard waits for a check',
          ),
        ],
      },
    ],
  },
  'candidate.discard': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'candidate-operations-test.js',
        'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
      ),
    ],
    effects: [
      {
        of: [
          'candidate-state stops-candidate-worker',
          'candidate-state discards-candidate',
        ],
        proofs: [
          t(
            'candidate-operations-test.js',
            'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
          ),
        ],
      },
    ],
  },
  'protocol.operations': {
    transport: [MAPPING],
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: { 'invalid-input PMS_UNKNOWN_OPERATION': 'unknown-operation' },
        proofs: [
          t(
            'agent-protocol-test.js',
            'AG-01.1 inherited property names are never registered keys (R1)',
            'through dispatch, discovery, views, domains, addresses and input keys',
          ),
        ],
      },
      {
        checks: { 'cancelled PMS_CANCELLED': 'before-start' },
        proofs: [
          t(
            'agent-client-sdk-test.js',
            'cancellation is checked when queued work can be sent and cannot relabel a delivered request',
          ),
        ],
      },
      {
        checks: {
          'denied-access PMS_ACCESS_DENIED':
            'no-capability unknown-capability foreign-binding missing-grant',
        },
        proofs: [
          t(
            OPERATION,
            '#419 protocol.operations through an owner',
            'protocol.operations: a capability that does not allow it',
          ),
        ],
      },
      {
        checks: { 'owner-required PMS_OWNER_REQUIRED': 'owner-closed' },
        proofs: [
          t(
            OPERATION,
            '#419 protocol.operations through an owner',
            'protocol.operations: owner-closed',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'owner-protocol-error' },
        proofs: [
          t(
            OPERATION,
            '#419 protocol.operations through an owner',
            'protocol.operations: owner-protocol-error, from an injected owner',
          ),
        ],
      },
    ],
  },
  'session.status': {
    transport: WORKFLOW,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
  check: {
    transport: [TABLE],
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 outcomes (§3.6)',
        'success, constraint-violation and stale-revision through check',
      ),
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    effects: [
      {
        of: ['session-state records-validation-verdict'],
        proofs: [
          t(
            'agent-audit-test.js',
            'AC1: read and compute preserve the revision, validation, tickets, outputs and publication intent',
            'unvalidated: both refuse with not-validated and a check reference, and validate nothing',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'constraint-violation': 'design-system-unavailable' },
        proofs: [
          t(
            'actionable-diagnostics-test.js',
            'public check after failed bootstrap',
            'detail at page size 7 keeps the failed verdict',
          ),
        ],
      },
      {
        checks: { 'internal-error': 'compiler-fault' },
        proofs: [
          t(
            'agent-protocol-test.js',
            'AG-01.1 outcomes (§3.6)',
            'internal errors: a thrown host fault and an injected session fault',
          ),
        ],
      },
      {
        checks: { 'constraint-violation': 'incomplete-validation' },
        proofs: [
          t(
            OPERATION,
            '#419 the reads of a revision',
            'check: incomplete-validation, from an injected verdict',
          ),
        ],
      },
    ],
  },
  'diagnostics.candidates': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'index-out-of-range' },
        proofs: [
          t(
            'agent-paging-test.js',
            'AG-01.1 exhaustive paging of every list kind (I10, T15)',
            'candidates: the full domain of every category, by index and by name',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'no-candidate-domain' },
        proofs: [
          t(
            OPERATION,
            '#419 the reads of a revision',
            'diagnostics.candidates: no-candidate-domain',
          ),
        ],
      },
    ],
  },
  'diagnostics.compare': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
  'diagnostics.affected': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
  'records.read': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'index-out-of-range' },
        proofs: [
          t(
            'agent-context-test.js',
            'import facts use the compiler resolution across a zero-compile revision and expire with its handles',
          ),
        ],
      },
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST':
            'too-many-terms ill-formed-text text-not-normalized invalid-kinds missing-revision unexpected-revision no-bootstrap-failure',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the reads of a revision',
            'records.read: an address that names no record',
          ),
        ],
      },
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST': 'no-candidate-domain',
          'constraint-violation PMS_INVALID_REVISION': 'usage-unavailable',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the reads of a revision',
            'diagnostics.candidates: no-candidate-domain',
          ),
        ],
      },
    ],
  },
  publish: {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-publish-test.js',
        'P4: the next publication',
        'an unchanged project keeps its generation; an edit makes the next one, as with the public SDK',
      ),
    ],
    effects: [
      {
        of: ['computes', 'reads-sources', 'writes-generated'],
        proofs: [t('agent-publish-test.js', 'P4: the next publication')],
      },
      {
        of: [
          'session-state revokes-publication-tickets',
          'session-state records-validation-verdict',
        ],
        proofs: [
          t(
            OPERATION,
            '#419 the effects of publish on its session',
            'publish: records the verdict and revokes the ticket',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'constraint-violation PMS_INVALID_REVISION': 'revision-invalid',
        },
        proofs: [
          t(
            'agent-publish-test.js',
            'P3: a refusal writes nothing and keeps the last generation',
            'an invalid project',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'host-session',
        },
        proofs: [
          t(
            'agent-publish-test.js',
            'P5: the host of a session publishes it',
            'an attached owner refuses publish with a code, for every client',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'publication-failed' },
        proofs: [
          t(
            'agent-publish-test.js',
            'P3: a refusal writes nothing and keeps the last generation',
            'a failure of the write at mid-stage',
          ),
        ],
      },
    ],
  },
  discover: {
    transport: [TABLE],
    success: [
      t(
        'agent-discover-test.js',
        'AG-02.1 discover: facts are read, never executed (AC3)',
      ),
    ],
    effects: [
      {
        of: [
          'reads-sources',
          'reads-generated',
          'computes',
          'reads-owner-descriptors',
        ],
        proofs: [
          t(
            'agent-discover-test.js',
            'AG-02.1 discover: facts are read, never executed (AC3)',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'binding',
        },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: no owner to standalone owner (AC3)',
            'a host binding is the owner already: it serves no session.open, discover or audit.plan',
          ),
        ],
      },
    ],
  },
  query: {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST':
            'too-many-terms ill-formed-text text-not-normalized invalid-kinds',
        },
        proofs: [
          t(
            'agent-discovery-test.js',
            'malformed text is rejected and admitted ill-formed identifiers are indexed verbatim',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_INVALID_REVISION': 'usage-unavailable',
        },
        proofs: [
          t(
            'agent-usage-test.js',
            'usage is current evidence, and file-scoped matching returns observed reasons',
          ),
        ],
      },
    ],
  },
  'query.usages': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: {
          'constraint-violation PMS_INVALID_REVISION': 'usage-unavailable',
          'invalid-input PMS_INVALID_REQUEST': 'unknown-entity',
        },
        proofs: [
          t(
            'agent-usage-test.js',
            'usage is current evidence, and file-scoped matching returns observed reasons',
          ),
        ],
      },
    ],
  },
  describe: {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-entity' },
        proofs: [
          t(
            'diagnostic-privacy-test.js',
            'a public residual token spacing.md still validates',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'index-out-of-range' },
        proofs: [unserved('entity that the revision does not have')],
      },
    ],
  },
  context: {
    transport: [
      t(
        'agent-cli-test.js',
        'the SDK, the CLI and the tool that MCP lists request one context and its delta from the owner',
      ),
    ],
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST':
            'empty-task index-out-of-range too-many-terms ill-formed-text text-not-normalized',
        },
        proofs: [
          t(
            'agent-context-test.js',
            'guard failures are closed and an unavailable design system returns the registered generic answer',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'invalid-region' },
        proofs: [
          t(
            'agent-context-test.js',
            'file and region continuations use sorted revision indexes and preserve unresolved selectors',
          ),
        ],
      },
    ],
  },
  impact: {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-entity' },
        proofs: [
          t(
            'shared-definition-impact-test.js',
            'a compiler default policy is served by describe alone',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'index-out-of-range' },
        proofs: [unserved('entity that the revision does not have')],
      },
    ],
  },
  'css.capabilities': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
  'repair.propose': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'repair-operations-test.js',
        'proposing is repeatable, reads the current revision only and creates nothing',
      ),
    ],
    effects: [
      {
        of: ['computes', 'reads-sources'],
        proofs: [
          t(
            'repair-operations-test.js',
            'proposing is repeatable, reads the current revision only and creates nothing',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'index-out-of-range' },
        proofs: [
          t(
            'repair-operations-test.js',
            'proposing is repeatable, reads the current revision only and creates nothing',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'no-applicable-repair',
        },
        proofs: [
          t(
            'repair-operations-test.js',
            'one entry for each diagnostic: a proposal, or a closed reason and a next step',
          ),
        ],
      },
    ],
  },
  'repair.simulate': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'repair-operations-test.js',
        'a simulation keeps a resolved repair for its binding and changes neither the owner nor the disk',
      ),
    ],
    effects: [
      {
        of: [
          'computes',
          'reads-sources',
          'candidate-state creates-candidate',
          'candidate-state runs-candidate-worker',
          'candidate-state records-candidate-result',
          'candidate-state stops-candidate-worker',
          'candidate-state discards-candidate',
          'candidate-state stores-proposal',
        ],
        proofs: [
          t(
            'repair-operations-test.js',
            'a simulation keeps a resolved repair for its binding and changes neither the owner nor the disk',
          ),
          t(
            'candidate-operations-test.js',
            'repair simulation releases its candidate on every exit and keeps the original result when discard fails',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST':
            'change-mismatch index-out-of-range unknown-alternative',
          'limit-exceeded PMS_LIMIT_EXCEEDED':
            'time-limit retained-candidate-capacity',
          'constraint-violation PMS_CANDIDATE_REJECTED': 'out-of-scope',
          'cancelled PMS_CANCELLED': 'cancelled',
        },
        proofs: [
          t(
            'repair-operations-test.js',
            'a refusal, a cancellation and a time limit keep nothing and change nothing',
          ),
        ],
      },
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'base-diverged' },
        proofs: [
          t(
            'repair-classes-test.js',
            'a changed file is stale for a simulation, whether it is the target or not',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED':
            'candidate-invalid repair-attempt-repeated',
        },
        proofs: [
          t(
            'repair-operations-test.js',
            'a repair is kept while another file stays refused, and never when its target is not resolved',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'target-not-resolved',
          'limit-exceeded PMS_LIMIT_EXCEEDED': 'repair-attempt-limit',
        },
        proofs: [
          t(
            CANDIDATE,
            '#419 repairs that an injected comparison leaves unresolved',
            'repair.simulate: target-not-resolved, then repair-attempt-limit',
          ),
        ],
      },
      ...named(fromOwner, {
        'limit-exceeded PMS_LIMIT_EXCEEDED': 'repair-attempt-in-progress',
      }),
      ...named(fromProject, {
        'constraint-violation PMS_CANDIDATE_REJECTED':
          'ambiguous-diagnostic-evidence',
      }),
    ],
  },
  'repair.apply': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'repair-apply-operation-test.js',
        'writes the checked bytes once, then answers with the revision, its verdict and the generation',
      ),
    ],
    effects: [
      {
        of: [
          'reads-sources',
          'writes-sources',
          'session-state advances-revision',
        ],
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'writes the checked bytes once, then answers with the revision, its verdict and the generation',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'stale-revision PMS_STALE_REVISION': 'revision-mismatch',
          'invalid-input PMS_INVALID_REVISION': 'foreign-identity',
          'invalid-input PMS_INVALID_REQUEST': 'unknown-candidate',
          'constraint-violation PMS_CANDIDATE_REJECTED': 'out-of-scope',
        },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'a stale, foreign, unknown, out-of-scope or already refused proposal writes nothing',
          ),
        ],
      },
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'base-diverged' },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'an edit that comes while the checks run stays, in the target and in another file',
          ),
        ],
      },
      {
        checks: { 'constraint-violation PMS_CANDIDATE_REJECTED': 'conflict' },
        proofs: [
          t(
            'agent-crash-recovery-test.js',
            'cut before any change on disk, an apply is known to the next owner, and is never done twice',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'recovery-required',
        },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'after a crash, the next owner or the next request reports the state',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'journal-invalid',
        },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'a journal that nobody can read blocks the slot, says so, and frees it when removed',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'outside-source-roots',
        },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'writes only inside the source roots',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'revision-invalid',
        },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'an invalid new revision publishes nothing, and the last valid generation stays',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED':
            'publication-not-observed',
        },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'a host that fails at validation leaves a known state, and a retry repeats nothing',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'source-apply-unavailable',
        },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'a binding without a host step applies nothing',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'host-unavailable' },
        proofs: [
          t(
            'repair-apply-operation-test.js',
            'a host that fails at before-write leaves a known state, and a retry repeats nothing',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'candidate-invalid',
        },
        proofs: [
          t(
            APPLY,
            '#419 apply refusals of one operation',
            'repair.apply: candidate-invalid',
          ),
        ],
      },
    ],
    effectGaps: ['session-state revokes-publication-tickets'],
    why: 'A ticket needs a valid revision, and every diagnostic that has a repair makes its revision invalid. So no ticket exists when a repair is written.',
  },
  'checks.list': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'declared-checks-test.js',
        'the agent lists IDs and kinds, and a request cannot carry anything else',
      ),
    ],
    effects: [
      {
        of: ['reads-registry'],
        proofs: [
          t(
            'declared-checks-test.js',
            'the agent lists IDs and kinds, and a request cannot carry anything else',
          ),
        ],
      },
    ],
  },
  'checks.run': {
    transport: WORKFLOW,
    success: [
      t(
        'declared-checks-test.js',
        'runs a declared dom check and measures that kind only',
      ),
    ],
    effects: [
      {
        of: ['reads-sources', 'reads-generated', 'executes-check'],
        proofs: [
          t(
            'declared-checks-test.js',
            'runs a declared dom check and measures that kind only',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST': 'check-not-declared',
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'checks-not-configured',
        },
        proofs: [
          t(
            'declared-checks-test.js',
            'a check that is not declared, or not configured, is unavailable',
          ),
        ],
      },
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'stale-revision' },
        proofs: [
          t(
            'declared-checks-test.js',
            'a revision that advances during the run makes the evidence stale',
          ),
        ],
      },
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'stale-inputs' },
        proofs: [
          t(
            'declared-checks-test.js',
            'a source or an input that changes during the run makes the evidence stale',
          ),
        ],
      },
      {
        checks: {
          'limit-exceeded PMS_LIMIT_EXCEEDED': 'check-busy',
          'cancelled PMS_CANCELLED': 'cancelled',
        },
        proofs: [
          t(
            'declared-checks-test.js',
            'one check runs at a time, and a cancellation ends it with its children',
          ),
        ],
      },
      {
        checks: { 'limit-exceeded PMS_LIMIT_EXCEEDED': 'check-deadline' },
        proofs: [
          t(
            'declared-checks-test.js',
            'a deadline ends the program and its children, and keeps the evidence',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CHECK_NOT_PASSED':
            'no-verdict contradictory-report report-not-completed report-missing report-invalid tool-terminated',
        },
        proofs: [
          t(
            'declared-checks-test.js',
            'contradictory, incomplete and unreadable reports give no verdict',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CHECK_NOT_PASSED': 'artifact-missing',
        },
        proofs: [
          t(
            'declared-checks-test.js',
            'a screenshot without bytes is not a pass',
          ),
        ],
      },
      {
        checks: { 'constraint-violation PMS_CHECK_NOT_PASSED': 'tool-missing' },
        proofs: [
          t(
            'declared-checks-test.js',
            'a failed, a missing and a contradictory dom check never give a success',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CHECK_NOT_PASSED': 'evidence-unverified',
        },
        proofs: [
          t(
            'declared-checks-test.js',
            'a check without a browser says so, and two kinds need one',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CHECK_NOT_PASSED':
            'check-inputs-unverified accepted-snapshot-unavailable',
        },
        proofs: [
          t(
            'declared-checks-test.js',
            'an invalid revision, a missing input and a link are not measured',
          ),
        ],
      },
      {
        checks: { 'constraint-violation PMS_CHECK_NOT_PASSED': 'check-failed' },
        proofs: [
          t(OPERATION, '#419 the declared checks', 'checks.run: check-failed'),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CHECK_NOT_PASSED': 'tool-start-failed',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the declared checks',
            'checks.run: tool-start-failed',
          ),
        ],
      },
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'stale-environment' },
        proofs: [
          t(
            OPERATION,
            '#419 the declared checks',
            'checks.run: stale-environment',
          ),
        ],
      },
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'stale-generation' },
        proofs: [
          t(
            OPERATION,
            '#419 the declared checks',
            'checks.run: stale-generation, from an injected publication',
          ),
        ],
      },
    ],
  },
  'extend.request': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
  'extend.propose': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-extension-test.js',
        'links the request and a pending proposal without writing or revoking a publication ticket',
      ),
    ],
    effects: [
      {
        of: ['computes', 'reads-registry'],
        proofs: [
          t(
            'agent-extension-test.js',
            'links the request and a pending proposal without writing or revoking a publication ticket',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST': 'extension-request-mismatch',
        },
        proofs: [
          t(
            'agent-extension-test.js',
            'request metadata, copied grants and a receipt cannot confer proposal authority',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'blank-review-reason' },
        proofs: [
          t(
            'agent-extension-test.js',
            'an authorized reviewer can retain an unresolved reason for a ready request',
          ),
        ],
      },
    ],
  },
  'extend.check': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'extend-apply-operation-test.js',
        'B: request, proposal, check, publication and delta complete with linked identities',
      ),
    ],
    effects: [
      {
        of: [
          'computes',
          'reads-registry',
          'reads-sources',
          'candidate-state creates-candidate with simulate',
          'candidate-state runs-candidate-worker with simulate',
          'candidate-state records-candidate-result with simulate',
          'candidate-state stores-proposal with simulate',
        ],
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'B: request, proposal, check, publication and delta complete with linked identities',
          ),
        ],
      },
      {
        of: [
          'candidate-state stops-candidate-worker with simulate',
          'candidate-state discards-candidate with simulate',
        ],
        proofs: [
          t(
            CANDIDATE,
            '#419 effects on the candidates of the owner',
            'extend.check: stops its worker and discards its candidate',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'candidate-invalid',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'a removal or a change that breaks a page is stated by the check, which then has no id',
          ),
        ],
      },
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST':
            'extension-request-mismatch extension-proposal-mismatch unknown-proposal not-definition-file',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'A: no missing grant, copied grant or copied identity checks or applies an extension',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'request-unresolved',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'C: an unresolved request keeps its status, alternatives and reason, and has no check',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED':
            'definition-not-static',
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'definition-unavailable',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'a definition that would have to run is refused, and none of it runs',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'definition-differs',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'D: a concurrent definition change is a conflict, asks for a new check and makes the results stale',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'target-not-declared',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'a private entry never shows, and an edit must declare what was asked',
          ),
        ],
      },
      ...named(fromRequest, {
        'invalid-input PMS_INVALID_REVISION': 'not-validated',
        'invalid-input PMS_INVALID_REQUEST': 'invalid-edits',
      }),
      ...named(fromChange, {
        'stale-revision PMS_STALE_REVISION': 'base-diverged',
      }),
    ],
  },
  'extend.apply': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'extend-apply-operation-test.js',
        'B: request, proposal, check, publication and delta complete with linked identities',
      ),
    ],
    effects: [
      {
        of: [
          'reads-sources',
          'writes-sources with mutate-sources',
          'session-state advances-revision',
        ],
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'B: request, proposal, check, publication and delta complete with linked identities',
          ),
        ],
      },
      {
        of: ['session-state revokes-publication-tickets'],
        proofs: [
          t(
            APPLY,
            '#419 effects of an apply on the publication tickets',
            'extend.apply: revokes the ticket of the revision that it replaces',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'stale-revision PMS_STALE_REVISION':
            'revision-mismatch base-diverged',
          'constraint-violation PMS_CANDIDATE_REJECTED': 'conflict',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'D: a concurrent definition change is a conflict, asks for a new check and makes the results stale',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-candidate' },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'A: no missing grant, copied grant or copied identity checks or applies an extension',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED':
            'publication-not-observed definition-differs',
        },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'a host that loads something else than the check, or fails, says so',
          ),
        ],
      },
    ],
  },
  'extend.result': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-request' },
        proofs: [
          t(
            'extend-apply-operation-test.js',
            'C: an unresolved request keeps its status, alternatives and reason, and has no check',
          ),
        ],
      },
    ],
  },
  'session.open': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-standalone-test.js',
        'AG-02.1 session.open: no owner to standalone owner (AC3)',
      ),
    ],
    effects: [
      {
        of: [
          'executes-config',
          'reads-sources',
          'reads-owner-descriptors',
          'session-lifecycle opens-session',
          'session-lifecycle acquires-output-lease',
          'session-lifecycle closes-session with manage-session',
          'session-lifecycle releases-output-lease with manage-session',
        ],
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: no owner to standalone owner (AC3)',
          ),
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: a replaced session is never continued silently (A12)',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST': 'config-not-found',
          'constraint-violation PMS_CONFIG_LOAD':
            'config-threw config-not-object config-invalid',
        },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: configuration is loaded under task authority, and fails structurally (T3)',
            'every config-load failure is a bootstrap-stage envelope, opens no session and echoes no project text',
          ),
        ],
      },
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST':
            'host-config-absent host-config-ambiguous',
          'constraint-violation PMS_CONFIG_LOAD': 'host-config-unusable',
        },
        proofs: [
          t(
            'agent-standalone-test.js',
            '#444 session.open without a config: the host configuration',
            'no project, several and one that cannot be used are refused, with what to pass',
          ),
        ],
      },
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST': 'config-is-definition',
        },
        proofs: [
          t(
            'agent-standalone-test.js',
            '#444 session.open without a config: the host configuration',
            'a definition given as the session module is refused as what it is',
          ),
        ],
      },
      {
        checks: { 'denied-access PMS_INVALID_REVISION': 'output-owned' },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: the lease decides (AC3, AC4)',
            'lease held by another process: output-owned, nothing written, no subject; released by dispose, then acquired',
          ),
        ],
      },
      {
        checks: { 'denied-access PMS_ACCESS_DENIED': 'owner-present' },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: an attachable owner is never doubled (A8)',
            'owner-present: nothing is executed, the reference attaches as emitted, and a stale descriptor never hides the live owner',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'binding',
        },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: no owner to standalone owner (AC3)',
            'a host binding is the owner already: it serves no session.open, discover or audit.plan',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'compiler-version-mismatch',
        },
        proofs: [
          t(
            'agent-client-sdk-test.js',
            'standalone V5 compiler manifest state different',
          ),
        ],
      },
      {
        checks: { 'constraint-violation': 'validation-errors' },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: configuration is loaded under task authority, and fails structurally (T3)',
            'a bootstrap failure of the session is returned structurally and changes no subject',
          ),
        ],
      },
      {
        checks: { 'owner-required PMS_OWNER_REQUIRED': 'owner-closed' },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: the lease decides (AC3, AC4)',
            'dispose while an open is running: the session it was about to install is closed, the lease released',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'owner-close-failed' },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: a replaced session is never continued silently (A12)',
            'the replaced owner fails to close: session.open installs nothing, the workspace is detached, and the next owner retires the failed session',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'anchoring-unavailable',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'another platform has no anchored descriptors',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_SESSION_INTERNAL': 'compiler-fault' },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'session.open: compiler-fault, from an injected PMS_SESSION_INTERNAL',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_ABI_MISMATCH': 'compiler-fault' },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'session.open: compiler-fault, from an injected PMS_ABI_MISMATCH',
          ),
        ],
      },
      {
        checks: {
          'internal-error PMS_GENERATED_ARTIFACT_MISMATCH': 'compiler-fault',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'session.open: compiler-fault, from an injected PMS_GENERATED_ARTIFACT_MISMATCH',
          ),
        ],
      },
    ],
  },
  'session.attach': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-bridge-test.js',
        'AG-02.1 attached requests reach the host session (AC1)',
      ),
    ],
    effects: [
      {
        of: [
          'session-state binds-client',
          'reads-owner-descriptors',
          'session-lifecycle closes-session with manage-session',
          'session-lifecycle releases-output-lease with manage-session',
        ],
        proofs: [
          t(
            'agent-bridge-test.js',
            'AG-02.1 attached requests reach the host session (AC1)',
          ),
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: a replaced session is never continued silently (A12)',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'owner-required PMS_OWNER_REQUIRED': 'owner-absent' },
        proofs: [
          t(
            'agent-bridge-test.js',
            'AG-02.1 without an owner (deliverable 6, AC3 for live operations)',
            'session-bound operations are owner-required after the capability check, before the input',
          ),
        ],
      },
      {
        checks: { 'owner-required PMS_OWNER_REQUIRED': 'owner-unreachable' },
        proofs: [
          t(
            'agent-bridge-process-test.js',
            'AG-02.1 dead and restarted owners (AC4, targeted verification)',
            'a restarted owner rejects the previous revision and serves the retained generation alongside an invalid edit',
          ),
        ],
      },
      {
        checks: {
          'owner-required PMS_OWNER_REQUIRED':
            'descriptor-invalid runtime-dir-unusable',
        },
        proofs: [
          t(
            'agent-bridge-test.js',
            'AG-02.1 descriptor lifecycle and identity (AC4)',
            'a client verifies the modes it reads: a loosened key or descriptor, or a directory without owner bits, is refused',
          ),
        ],
      },
      {
        checks: { 'owner-required PMS_OWNER_REQUIRED': 'owner-busy' },
        proofs: [
          t(
            'agent-bridge-attack-test.js',
            'AG-02.1 sequence and connection bounds (AC2, A14, A16)',
            'connections over the limit are refused owner-busy; the limit frees with closes',
          ),
        ],
      },
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'descriptor-stale' },
        proofs: [
          t(
            'agent-bridge-attack-test.js',
            'AG-02.1 forged discovery data (AC2, A2–A4)',
            'a replaced key is descriptor-stale; a missing key is owner-unreachable',
          ),
        ],
      },
      {
        checks: {
          'denied-access PMS_ACCESS_DENIED': 'endpoint-unauthenticated',
        },
        proofs: [
          t(
            'agent-bridge-attack-test.js',
            'AG-02.1 forged discovery data (AC2, A2–A4)',
            'a spy endpoint without the key receives only the hello: the client never sends a proof first',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'binding',
        },
        proofs: [
          t(
            'agent-bridge-test.js',
            'AG-02.1 without an owner (deliverable 6, AC3 for live operations)',
            'a host binding refuses session.attach: it already is the owner',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'anchoring-unavailable',
        },
        proofs: [
          t(
            'agent-bridge-test.js',
            'AG-02.1 platform and start contract',
            'other platforms fail closed with anchoring-unavailable (Linux-only enablement)',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'limits',
          'internal-error PMS_INTERNAL': 'owner-protocol-error',
        },
        proofs: [
          t(
            'agent-bridge-bounds-test.js',
            'AG-02.1 R1: maximum content attaches, one byte above is refused',
            'ready: a real session at the maximum projectId; a stand-in at exactly the ceiling; one byte above',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'owner-ambiguous' },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: an attachable owner is never doubled (A8)',
            'owner-present: nothing is executed, the reference attaches as emitted, and a stale descriptor never hides the live owner',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'owner-close-failed' },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: a replaced session is never continued silently (A12)',
            'the replaced owner fails to close: session.attach installs nothing, the workspace is detached, and the next owner retires the failed session',
          ),
        ],
      },
      {
        checks: { 'owner-required PMS_OWNER_REQUIRED': 'owner-closed' },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'session.attach: owner-closed',
          ),
        ],
      },
      {
        checks: { 'denied-access PMS_ACCESS_DENIED': 'authentication-failed' },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'session.attach: authentication-failed, from an injected owner',
          ),
        ],
      },
    ],
  },
  'session.close': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-long-session-test.js',
        'session.close',
        'session.close, repeated, gives the same answer',
      ),
    ],
    effects: [
      {
        of: [
          'session-lifecycle closes-session',
          'session-lifecycle releases-output-lease',
        ],
        proofs: [
          t(
            'agent-long-session-test.js',
            'session.close',
            'session.close, repeated, gives the same answer',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'denied-access PMS_ACCESS_DENIED': 'host-session',
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'binding',
        },
        proofs: [
          t(
            'agent-long-session-test.js',
            'session.close',
            'the session of a host is never closed, whatever the grants',
          ),
        ],
      },
      {
        checks: { 'invalid-input PMS_INVALID_REQUEST': 'unknown-session' },
        proofs: [
          t(
            'agent-long-session-test.js',
            'session.close',
            'session.close, repeated, gives the same answer',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'owner-close-failed' },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'session.close: owner-close-failed, from an injected release',
          ),
        ],
      },
    ],
  },
  'audit.plan': {
    transport: [
      t(
        'agent-cli-test.js',
        'CLI audit planning accepts an empty selection and matches the workspace SDK',
      ),
    ],
    success: [t('agent-discover-test.js', 'AG-11.1 audit.plan')],
    effects: [
      {
        of: [
          'reads-sources',
          'reads-owner-descriptors',
          'reads-registry',
          'computes',
        ],
        proofs: [
          t(
            'agent-discover-test.js',
            'AG-11.1 audit.plan',
            'it needs consult alone, runs nothing and writes nothing',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'binding',
        },
        proofs: [
          t(
            'agent-standalone-test.js',
            'AG-02.1 session.open: no owner to standalone owner (AC3)',
            'a host binding is the owner already: it serves no session.open, discover or audit.plan',
          ),
        ],
      },
    ],
  },
  'audit.read': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
    refusals: [
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'private-evidence',
        },
        proofs: [
          t(
            'agent-audit-io-test.js',
            '§5.2 injection between every reader step',
            'public reads stop before the former size gate for files of either size',
          ),
        ],
      },
    ],
  },
  'audit.read.evidence': {
    transport: [MAPPING],
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
  'audit.compute': {
    transport: WORKFLOW,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
  'audit.materialize': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-audit-test.js',
        'AC3: materialization requires mutation authority and produces a traceable receipt',
        'successful: the receipt binds identities, path, bytes and digest; read is fresh; tickets survive; nothing is staged',
      ),
    ],
    effects: [
      {
        of: ['computes', 'writes-audit'],
        proofs: [
          t(
            'agent-audit-test.js',
            'AC3: materialization requires mutation authority and produces a traceable receipt',
            'successful: the receipt binds identities, path, bytes and digest; read is fresh; tickets survive; nothing is staged',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'constraint-violation PMS_INVALID_REVISION': 'revision-invalid',
          'stale-revision PMS_STALE_REVISION': 'generation-changed',
        },
        proofs: [
          t(
            'agent-audit-test.js',
            'AC3: materialization requires mutation authority and produces a traceable receipt',
            'refused: revision-invalid, not-validated, generation-changed and cancelled, each writing nothing',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_UNSAFE_AUDIT_PATH':
            'anchoring-unavailable',
        },
        proofs: [
          t(
            'agent-audit-test.js',
            'AC4 and N4: bounded audit evidence',
            'anchoring unavailable (test seam): every location is unreadable, the write fails closed',
          ),
        ],
      },
      {
        checks: {
          'internal-error PMS_UNSAFE_AUDIT_PATH': 'audit-write-failed',
        },
        proofs: [
          t(
            'agent-audit-test.js',
            '§5.2 unsafe-path class tests, for audit.materialize and the SDK after publication',
            'audit.materialize: a failed write leaves no temporary file and the earlier document intact',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_UNSAFE_AUDIT_PATH': 'unsafe-audit-path',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the reads of a revision',
            'audit.materialize: unsafe-audit-path',
          ),
        ],
      },
    ],
  },
  'install.plan': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-install-test.js',
        'CLI installs the adapter after static discovery and the declared Vite build publishes CSS',
      ),
    ],
    effects: [
      {
        of: ['reads-sources', 'computes'],
        proofs: [
          t(
            'agent-install-test.js',
            'SDK reports unconfigured and unsupported installations without loading the definition',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'host-unqualified',
        },
        proofs: [
          t(
            'agent-install-test.js',
            'SDK reports unconfigured and unsupported installations without loading the definition',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'existing-host-config',
        },
        proofs: [
          t(
            'agent-install-test.js',
            'apply writes through no link at its two paths and keeps a moved project untouched',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'project-unreadable' },
        proofs: [
          t(
            'agent-install-test.js',
            'each cause of a failed installation has its own reason',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'binding',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'a host binding installs nothing',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'anchoring-unavailable',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'another platform has no anchored descriptors',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'install-io-failed' },
        proofs: [
          t(
            'agent-install-test.js',
            'install.plan: install-io-failed, from an injected disk error',
          ),
        ],
      },
    ],
  },
  'install.apply': {
    transportGap: NOT_COMPARED,
    success: [
      t(
        'agent-install-test.js',
        'CLI installs the adapter after static discovery and the declared Vite build publishes CSS',
      ),
    ],
    effects: [
      {
        of: ['reads-sources', 'computes', 'writes-sources'],
        proofs: [
          t(
            'agent-install-test.js',
            'CLI installs the adapter after static discovery and the declared Vite build publishes CSS',
          ),
          t(
            'agent-install-test.js',
            'apply publishes its own bytes only, and keeps what another program wrote',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'stale-revision PMS_STALE_REVISION': 'plan-stale',
          'constraint-violation PMS_ACCESS_DENIED': 'out-of-scope',
        },
        proofs: [
          t(
            'agent-install-test.js',
            'apply without its grant, digest or exact scope opens no file for writing',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_ACCESS_DENIED': 'staging-occupied',
        },
        proofs: [
          t(
            'agent-install-test.js',
            'apply writes through no link at its two paths and keeps a moved project untouched',
          ),
        ],
      },
      {
        checks: { 'constraint-violation PMS_ACCESS_DENIED': 'staging-changed' },
        proofs: [
          t(
            'agent-install-test.js',
            'apply publishes its own bytes only, and keeps what another program wrote',
          ),
        ],
      },
      {
        checks: {
          'internal-error PMS_INTERNAL':
            'install-io-failed project-read-only storage-full hard-links-unavailable',
        },
        proofs: [
          t(
            'agent-install-test.js',
            'each cause of a failed installation has its own reason',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'binding',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'a host binding installs nothing',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'anchoring-unavailable',
        },
        proofs: [
          t(
            OPERATION,
            '#419 the sessions of a workspace',
            'another platform has no anchored descriptors',
          ),
        ],
      },
      {
        checks: { 'internal-error PMS_INTERNAL': 'project-unreadable' },
        proofs: [
          t('agent-install-test.js', 'install.apply: project-unreadable'),
        ],
      },
    ],
  },
  'migration.plan': {
    transport: WORKFLOW,
    success: [
      t(
        'migration-operation-test.js',
        'a bounded batch with a gap is checked, then written once, and nothing else changes',
      ),
    ],
    effects: [
      {
        of: [
          'computes',
          'reads-sources',
          'candidate-state creates-candidate',
          'candidate-state runs-candidate-worker',
          'candidate-state records-candidate-result',
          'candidate-state stores-proposal',
        ],
        proofs: [
          t(
            'migration-operation-test.js',
            'a bounded batch with a gap is checked, then written once, and nothing else changes',
          ),
        ],
      },
      {
        of: [
          'candidate-state stops-candidate-worker',
          'candidate-state discards-candidate',
        ],
        proofs: [
          t(
            CANDIDATE,
            '#419 effects on the candidates of the owner',
            'migration.plan: stops its worker and discards its candidate',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: {
          'invalid-input PMS_INVALID_REQUEST': 'invalid-edits invalid-batch',
          'stale-revision PMS_STALE_REVISION': 'base-diverged',
          'constraint-violation PMS_CANDIDATE_REJECTED':
            'out-of-scope uncovered-source unresolved-source',
          'unsupported-capability PMS_OPERATION_UNSUPPORTED': 'version-pair',
        },
        proofs: [
          t(
            'migration-operation-test.js',
            'a plan that the batch refuses says why, once each',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'candidate-invalid',
        },
        proofs: [
          t(
            'migration-operation-test.js',
            'an invalid candidate has its diagnostics and no plan to apply',
          ),
        ],
      },
    ],
  },
  'migration.apply': {
    transport: WORKFLOW,
    success: [
      t(
        'migration-operation-test.js',
        'a bounded batch with a gap is checked, then written once, and nothing else changes',
      ),
    ],
    effects: [
      {
        of: [
          'reads-sources',
          'writes-sources',
          'session-state advances-revision',
        ],
        proofs: [
          t(
            'migration-operation-test.js',
            'a bounded batch with a gap is checked, then written once, and nothing else changes',
          ),
        ],
      },
      {
        of: ['session-state revokes-publication-tickets'],
        proofs: [
          t(
            APPLY,
            '#419 effects of an apply on the publication tickets',
            'migration.apply: revokes the ticket of the revision that it replaces',
          ),
        ],
      },
    ],
    refusals: [
      {
        checks: { 'stale-revision PMS_STALE_REVISION': 'base-diverged' },
        proofs: [
          t(
            'migration-operation-test.js',
            'a concurrent edit stays, in the target and in a file out of the batch',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'interrupted',
        },
        proofs: [
          t(
            'migration-operation-test.js',
            'an interrupted write is reported, and a repeated request does not start again',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'out-of-scope',
          'invalid-input PMS_INVALID_REQUEST': 'unknown-plan',
          'stale-revision PMS_STALE_REVISION': 'plan-stale',
        },
        proofs: [
          t(
            'migration-operation-test.js',
            'a copied, altered, stale or out-of-scope plan writes nothing',
          ),
        ],
      },
      {
        checks: {
          'unsupported-capability PMS_OPERATION_UNSUPPORTED':
            'source-apply-unavailable',
        },
        proofs: [
          t(
            'migration-operation-test.js',
            'an owner without a host step plans, and writes nothing',
          ),
        ],
      },
      {
        checks: {
          'constraint-violation PMS_CANDIDATE_REJECTED': 'outside-source-roots',
        },
        proofs: [
          t(
            APPLY,
            '#419 apply refusals of one operation',
            'migration.apply: outside-source-roots',
          ),
        ],
      },
    ],
  },
  'measurement.collect': {
    transport: WORKFLOW,
    success: [
      t(
        'agent-protocol-test.js',
        'AG-01.1 consultations have no effect (AC4, I3, F1)',
      ),
    ],
    readOnly: true,
  },
};
