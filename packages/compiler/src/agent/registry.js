/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Codes } from '../protocol/diagnostics.js';
import {
  AgentCodes,
  AGENT_PROTOCOL,
  AGENT_PROTOCOL_VERSION,
  OUTCOMES,
  RETRY_HINTS,
  STAGES,
} from '../protocol/envelope.js';
import { DENIAL_REASONS, GRANTS } from './capabilities.js';
import {
  CONTEXT_INPUT,
  CONTEXT_REFERENCE,
  CONTEXT_SUMMARY,
} from './context/schema.js';
import { CHECK_REASONS } from './application-checks/projection.js';
import { CHECK_KINDS, CHECK_STATUSES } from './evidence.js';
import { HANDLERS } from './handlers/index.js';
import { describeOperation } from './handlers/operations.js';
import {
  canonicalJson,
  own,
  ownIndex,
  recordInfo,
} from '../protocol/envelope.js';
import { compileSchema, maxJsonBytes } from './schema.js';
import {
  HOST_FAILURE_REASONS,
  AGENT_PAGE,
  AUDIT_ARTIFACT,
  AUDIT_ARTIFACT_EVIDENCE,
  AUDIT_OUTPUT,
  AUDIT_PLAN_MAX_SELECTIONS,
  AUDIT_RECEIPT,
  CANONICAL_AUDIT,
  CANONICAL_AUDIT_EVIDENCE,
  arr,
  bool,
  BOUNDS,
  CANDIDATE_DOMAIN,
  CHUNK_PAGE_INPUT,
  constant,
  DESIGN_SYSTEM_OUTPUT,
  DISCOVER_FACTS,
  DISCOVER_OUTPUT,
  ENTITY_SELECTOR,
  enumOf,
  HOSTS,
  EXTENSION_DIGEST,
  EXTENSION_REQUEST,
  EXTENSION_REVIEW_REASON,
  EXTENSION_UNRESOLVED,
  EXTENSION_VOCABULARY,
  IDENTITIES_OUTPUT,
  IMPACT_SCOPE,
  int,
  isAuditStep,
  MAX_SOURCE_FILES,
  nullable,
  obj,
  oneOf,
  PAGE_INPUT,
  QUERY_SELECTORS,
  QUERY_SUMMARY,
  RECORD,
  RECORD_ADDRESS,
  REVISION_INPUT,
  REVISION_OUTPUT,
  str,
  USAGE_COVERAGE,
  USAGE_STATE,
  V1_DOCUMENT,
  VIEWS,
  WITHHELD,
} from './schemas.js';
import { DEFAULT_REQUEST_LIMITS, SNAPSHOT_REASONS } from './snapshot.js';

/**
 * AG-01.1 operation registry: the only description of an operation (I7).
 *
 * Runtime validation interprets these schemas, `codegen.js` renders their
 * types, and `describeOperations` (behind `protocol.operations`) renders their
 * descriptions. `createRegistry` refuses, at module load, any entry that
 * breaks a rule of §3.2.3, planned or implemented alike (I12).
 */

/**
 * `writes-audit` (AG-01.2 §3.2) writes one compiler-derived coverage document
 * in the audit directory and records that document on the revision, so the v1
 * `audit` block stays true. It never stages an audit, never changes the
 * publication candidate and never revokes a ticket: `session-state:
 * stages-audit` stays forbidden to every grant.
 */
export const EFFECT_KINDS = Object.freeze([
  'reads-registry',
  'reads-sources',
  'reads-generated',
  'computes',
  'session-state',
  'session-lifecycle',
  'schedules',
  'writes-generated',
  'writes-audit',
  'writes-sources',
  'executes-config',
  // AG-02.1 §3.12: reads owner descriptors and keys in the per-user runtime
  // directory; never writes them.
  'reads-owner-descriptors',
  'candidate-state',
  // AG-09.2: starts a program that the project declared to its host.
  'executes-check',
]);

export const EFFECT_DETAILS = Object.freeze({
  'candidate-state': Object.freeze([
    'creates-candidate',
    'runs-candidate-worker',
    'records-candidate-result',
    'stops-candidate-worker',
    'discards-candidate',
    'stores-proposal',
  ]),
  'session-state': Object.freeze([
    'records-validation-verdict',
    'binds-client',
    'revokes-publication-tickets',
    'advances-revision',
    'stages-audit',
  ]),
  'session-lifecycle': Object.freeze([
    'opens-session',
    'acquires-output-lease',
    'closes-session',
    'releases-output-lease',
  ]),
});

const CONSULT_EFFECTS = Object.freeze([
  'reads-registry',
  'reads-sources',
  'reads-generated',
  'computes',
  'session-state:records-validation-verdict',
  'session-state:binds-client',
  'reads-owner-descriptors',
]);

const MUTATE_EFFECTS = Object.freeze([
  ...CONSULT_EFFECTS,
  'writes-sources',
  'session-state:advances-revision',
  'session-state:revokes-publication-tickets',
]);

/** §3.2.2. No grant allows `session-state:stages-audit`. */
export const GRANT_EFFECTS = Object.freeze({
  none: Object.freeze(['reads-registry']),
  consult: CONSULT_EFFECTS,
  simulate: Object.freeze([
    ...CONSULT_EFFECTS,
    ...EFFECT_DETAILS['candidate-state'].map(
      (detail) => `candidate-state:${detail}`,
    ),
  ]),
  'run-checks': Object.freeze([...CONSULT_EFFECTS, 'executes-check']),
  publish: Object.freeze([
    ...CONSULT_EFFECTS,
    'writes-generated',
    'session-state:revokes-publication-tickets',
  ]),
  'mutate-sources': MUTATE_EFFECTS,
  'extend-design-system': MUTATE_EFFECTS,
  'materialize-audit': Object.freeze([...CONSULT_EFFECTS, 'writes-audit']),
  'load-config': Object.freeze([
    ...CONSULT_EFFECTS,
    'executes-config',
    'session-lifecycle:opens-session',
    'session-lifecycle:acquires-output-lease',
  ]),
  'manage-session': Object.freeze([
    ...CONSULT_EFFECTS,
    'schedules',
    'session-lifecycle:closes-session',
    'session-lifecycle:releases-output-lease',
  ]),
});

/** Effects that are never retried blindly (§3.2.3 rule 6). */
const UNSAFE_RETRY_EFFECTS = Object.freeze([
  'writes-generated',
  'writes-audit',
  'writes-sources',
  'executes-config',
  'executes-check',
  'session-lifecycle',
  'session-state:advances-revision',
  'session-state:revokes-publication-tickets',
]);

/** Effects that need an operation-specific error contract (rule 5). */
const CONTRACTED_EFFECTS = Object.freeze([
  'writes-generated',
  'writes-audit',
  'writes-sources',
  'executes-config',
  'executes-check',
  'session-lifecycle',
]);

export const PRECONDITIONS = Object.freeze({
  'session-initialized': 'invalid-input',
  'revision-validated': 'invalid-input',
  'design-system-current': 'constraint-violation',
  'revision-valid': 'constraint-violation',
  'output-lease-held': 'denied-access',
});

export const SCHEMA_FAILURE_KEYWORDS = Object.freeze([
  'type',
  'required',
  'additionalProperties',
  'enum',
  'const',
  'oneOf',
  'format',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'maxItems',
]);

/** `maxLength` becomes `schema-max-length`: reasons are kebab-case ids. */
export function schemaFailureReason(keyword) {
  return `schema-${keyword.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)}`;
}

export const REQUEST_FAILURE_REASONS = Object.freeze([
  ...SNAPSHOT_REASONS,
  ...SCHEMA_FAILURE_KEYWORDS.map((keyword) => schemaFailureReason(keyword)),
  'response-floor',
  'response-ceiling',
]);

const KNOWN_CODES = new Set([
  ...Object.values(Codes),
  ...Object.values(AgentCodes),
  'PMS_SESSION_INTERNAL',
]);

const VIEW_DEFAULTS = Object.freeze({
  compact: Object.freeze({
    maxResponseBytes: 262144,
    recordCeiling: 8192,
    pageLimit: 20,
    candidatesPerDiagnostic: 8,
    affectedEntries: 16,
  }),
  detail: Object.freeze({
    maxResponseBytes: 2097152,
    recordCeiling: 65536,
    pageLimit: 256,
    candidatesPerDiagnostic: 32,
    affectedEntries: 64,
  }),
});

// ------------------------------------------------------------- helpers ----

const contract = (outcome, code, reasons, covers = []) =>
  Object.freeze({
    outcome,
    code,
    reasons: Object.freeze([...reasons]),
    covers: Object.freeze([...covers]),
  });

const REVISION_IDENTITY_ERRORS = [
  contract('stale-revision', Codes.STALE_REVISION, ['revision-mismatch']),
  // `malformed-identity` is not here: REVISION_INPUT refuses the same shapes.
  contract('invalid-input', Codes.INVALID_REVISION, ['foreign-identity']),
];

const NOT_VALIDATED = contract(
  'invalid-input',
  Codes.INVALID_REVISION,
  ['not-validated'],
  ['precondition:revision-validated'],
);

const DESIGN_SYSTEM_UNAVAILABLE = contract(
  'constraint-violation',
  Codes.INVALID_REVISION,
  ['design-system-unavailable'],
  ['precondition:design-system-current'],
);

const QUERY_INPUT_ERRORS = contract(
  'invalid-input',
  AgentCodes.INVALID_REQUEST,
  ['too-many-terms', 'ill-formed-text', 'text-not-normalized', 'invalid-kinds'],
);

const USAGE_UNAVAILABLE = contract(
  'constraint-violation',
  Codes.INVALID_REVISION,
  ['usage-unavailable'],
);

const SESSION_INITIALIZED = {
  id: 'session-initialized',
  outcome: 'invalid-input',
};

/** The contracts every entry of its kind carries (§3.2.3 rule 5). */
export function universalErrors(entry) {
  const errors = [
    contract(
      'invalid-input',
      AgentCodes.INVALID_REQUEST,
      REQUEST_FAILURE_REASONS,
    ),
    contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
      'view',
      'protocol-version',
      ...(entry.status === 'planned' ? ['planned'] : []),
    ]),
    contract('internal-error', AgentCodes.INTERNAL, [
      'unclassified',
      'output-schema-violation',
      'unbounded-failure-record',
      'response-over-ceiling',
    ]),
  ];
  if (entry.requires.grant != null)
    errors.push(
      contract('denied-access', AgentCodes.ACCESS_DENIED, DENIAL_REASONS),
    );
  if (entry.cancellation !== 'none')
    errors.push(contract('cancelled', AgentCodes.CANCELLED, ['before-start']));
  if (entry.requires.binding === 'session') {
    // A session-bound operation can meet the session's lifecycle: a close
    // racing the request, or the recorded bootstrap failure of the binding.
    errors.push(
      contract('invalid-input', Codes.INVALID_REVISION, [
        'already-initialized',
      ]),
      // An operation that reads nothing of the revision answers without one.
      ...(entry.preconditions?.some(({ id }) => id === SESSION_INITIALIZED.id)
        ? [
            contract(
              'invalid-input',
              Codes.INVALID_REVISION,
              ['not-initialized'],
              ['precondition:session-initialized'],
            ),
          ]
        : []),
      contract('stale-revision', Codes.SESSION_CLOSED, ['session-closed']),
      contract('denied-access', Codes.INVALID_REVISION, ['output-owned']),
      contract('constraint-violation', null, ['validation-errors']),
      contract('internal-error', 'PMS_SESSION_INTERNAL', ['compiler-fault']),
      contract('internal-error', Codes.ABI_MISMATCH, ['compiler-fault']),
      contract('internal-error', Codes.GENERATED_ARTIFACT_MISMATCH, [
        'compiler-fault',
      ]),
      // AG-02.1 §3.12: through a workspace binding, a session-bound operation
      // can find no owner, lose it, or meet a replaced session.
      contract('owner-required', AgentCodes.OWNER_REQUIRED, OWNER_REASONS),
      contract('internal-error', AgentCodes.INTERNAL, ['owner-protocol-error']),
    );
    // Only the revision of a request can name the replaced session.
    if (entry.requires.revision === 'current')
      errors.push(
        contract('stale-revision', Codes.STALE_REVISION, ['session-changed']),
      );
  }
  return errors;
}

/** The `owner-required` reasons a forwarded operation can meet (§3.12). */
const OWNER_REASONS = Object.freeze(['owner-absent', 'owner-closed']);

/**
 * Operations served only by a workspace binding (AG-02.1 §3.9): a host binding
 * already is the owner, so it refuses them with `unsupported-capability:
 * binding`.
 */
export const WORKSPACE_OPERATIONS = Object.freeze([
  'session.attach',
  'session.open',
  'session.close',
  'discover',
  'audit.plan',
  'install.plan',
  'install.apply',
]);

/**
 * Operations of a standalone session only (AG-02.5 §5.8). A development server
 * or a build publishes its own project, so a session that a host owns refuses
 * them with `unsupported-capability: host-session`, whatever the capability.
 */
export const STANDALONE_OPERATIONS = Object.freeze(['publish']);

/**
 * AG-02.1 §3.10: `session.attach` and `session.open` replace the workspace's
 * subject. When that subject is a live standalone owner, replacing it closes
 * its session and releases its output lease: effects of `manage-session`
 * alone. The workspace refuses the request without that grant
 * (`denied-access: missing-grant`, `grant:manage-session`), before anything
 * else happens.
 */
const REPLACES_STANDALONE_OWNER = Object.freeze([
  Object.freeze({
    kind: 'session-lifecycle',
    detail: 'closes-session',
    grant: 'manage-session',
  }),
  Object.freeze({
    kind: 'session-lifecycle',
    detail: 'releases-output-lease',
    grant: 'manage-session',
  }),
]);

/** The replaced owner could not be closed: nothing is installed. */
const OWNER_CLOSE_FAILED = Object.freeze(['owner-close-failed']);

const SAFE = Object.freeze({ idempotent: true, policy: 'safe' });
const NEVER = Object.freeze({ idempotent: false, policy: 'never' });

function define(entry) {
  return {
    views: ['compact', 'detail'],
    pagination: null,
    cancellation: 'before-start',
    preconditions: [],
    ...entry,
    errors: [
      ...universalErrors({ cancellation: 'before-start', ...entry }),
      ...(entry.errors ?? []),
    ],
  };
}

const sessionEntry = (entry) =>
  define({
    ...entry,
    preconditions: [SESSION_INITIALIZED, ...(entry.preconditions ?? [])],
  });

const RECEIPT_IDENTITIES = obj({
  revision: REVISION_OUTPUT,
  designSystem: nullable(DESIGN_SYSTEM_OUTPUT),
});

const SCOPE = arr({ type: 'string', format: 'project-relative-path' }, 512);
const INSTALL_PLAN_IDENTITY = {
  planId: { type: 'string', format: 'uuid' },
  planDigest: { type: 'string', format: 'sha256' },
};
const INSTALL_IO_FAILURES = ['install-io-failed', 'project-unreadable'];
const AUDIT_STEP_SELECTOR = str(BOUNDS.operationName, { minLength: 1 });

const VIEW_LIMITS = obj({
  maxResponseBytes: int(1),
  recordCeiling: int(1),
  floor: int(1),
  frameMax: int(1),
  pageLimit: int(1),
  candidatesPerDiagnostic: int(0),
  affectedEntries: int(0),
});

const candidateId = { type: 'string', format: 'uuid' };
const candidateDigest = { type: 'string', format: 'hex-digest' };
const candidateState = enumOf([
  'created',
  'checking',
  'checked',
  'failed',
  'stale',
]);
const candidateReceipt = obj({
  candidateId,
  state: candidateState,
  base: obj({
    revision: REVISION_OUTPUT,
    designSystem: DESIGN_SYSTEM_OUTPUT,
    baseDigest: nullable(candidateDigest),
  }),
  changeHash: candidateDigest,
  inputDigest: nullable(candidateDigest),
  compilerDigest: candidateDigest,
  evidenceDigest: nullable(candidateDigest),
  payloadDigest: nullable(candidateDigest),
});
// What each step of a candidate can refuse. An operation declares the steps that
// it runs: a refusal that no step of it raises would be a false promise.
// The capture of the validated revision, and of the host's configuration.
const CANDIDATE_CAPTURE = contract(
  'unsupported-capability',
  AgentCodes.OPERATION_UNSUPPORTED,
  ['config-not-serializable', 'definition-not-serializable'],
);
// The start of a worker, which declares the compiler or checks the candidate,
// and what the owner compares when that worker ends.
const CANDIDATE_WORKER = [
  contract('stale-revision', Codes.STALE_REVISION, [
    'base-revision-advanced',
    'base-diverged',
  ]),
  contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
    'loader-hooks-unavailable',
  ]),
  contract('limit-exceeded', AgentCodes.LIMIT_EXCEEDED, [
    'check-concurrency',
    'time-limit',
    'memory-limit',
    'snapshot-limit',
  ]),
  contract('internal-error', AgentCodes.INTERNAL, [
    'worker-crashed',
    'isolation-violation',
    'provider-unsupported',
    'compiler-identity-mismatch',
  ]),
];
const CANDIDATE_CAPACITY = contract(
  'limit-exceeded',
  AgentCodes.LIMIT_EXCEEDED,
  ['candidate-capacity'],
);
const UNKNOWN_CANDIDATE = contract(
  'invalid-input',
  AgentCodes.INVALID_REQUEST,
  ['unknown-candidate'],
);
// Positions that only the text of the file can refute.
const INVALID_EDITS = contract('invalid-input', AgentCodes.INVALID_REQUEST, [
  'invalid-edits',
]);
// The verdict of a completed check, or why it has none.
const CANDIDATE_VERDICT = [
  contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
    'candidate-invalid',
    'candidate-incomplete',
  ]),
  contract('limit-exceeded', AgentCodes.LIMIT_EXCEEDED, ['result-limit']),
];
// The definition is not a candidate input: no verdict covers its files.
const DEFINITION_SOURCE = contract(
  'constraint-violation',
  AgentCodes.CANDIDATE_REJECTED,
  ['definition-source'],
);
const IN_FLIGHT_CANCELLED = contract('cancelled', AgentCodes.CANCELLED, [
  'cancelled',
]);
// `repair.simulate`, `extend.check` and `migration.plan` run every step on a
// candidate of their own, then keep its record for the operation that writes.
const CHECKED_RECORD = [
  CANDIDATE_CAPTURE,
  ...CANDIDATE_WORKER,
  CANDIDATE_CAPACITY,
  UNKNOWN_CANDIDATE,
  ...CANDIDATE_VERDICT,
  contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
    'unsupported-source-edit',
    'ambiguous-candidate-evidence',
  ]),
  contract('limit-exceeded', AgentCodes.LIMIT_EXCEEDED, [
    'retained-candidate-capacity',
  ]),
  IN_FLIGHT_CANCELLED,
];
// A continuation carries the scope, so the scope bounds every frame.
const REPAIR_SCOPE = arr(str(512, { minLength: 1 }), 8);
// What a source transaction left, file by file. The earlier one of `previous`
// can be of any operation.
const sourceState = (maxFiles) => ({
  state: enumOf(['applied', 'not-applied', 'interrupted']),
  files: arr(
    obj({
      path: str(512),
      state: enumOf(['written', 'not-written', 'changed', 'missing']),
    }),
    maxFiles,
  ),
});
const sourceReceipt = (maxFiles) => ({
  ...sourceState(maxFiles),
  revision: nullable(REVISION_OUTPUT),
  verdict: nullable(obj({ ok: bool })),
  publication: obj({
    status: enumOf(['published', 'not-published', 'not-observed']),
    generationId: nullable(int(1)),
  }),
  previous: nullable(obj(sourceState(MAX_SOURCE_FILES))),
  next: arr(obj({ step: str(64) }), 4),
});
const SOURCE_RECEIPT = sourceReceipt(8);
// What the source transaction refuses for the three operations that write.
const SOURCE_APPLY_ERRORS = [
  contract('stale-revision', Codes.STALE_REVISION, [
    'base-diverged',
    'compiler-identity-mismatch',
  ]),
  contract(
    'constraint-violation',
    AgentCodes.CANDIDATE_REJECTED,
    [
      'conflict',
      'recovery-required',
      'journal-invalid',
      'unsupported-source-edit',
      'revision-invalid',
      'not-published',
      'publication-not-observed',
    ],
    ['effect:writes-sources'],
  ),
  contract('limit-exceeded', AgentCodes.LIMIT_EXCEEDED, [
    'writer-busy',
    'source-store-timeout',
  ]),
  contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
    'source-apply-unavailable',
  ]),
  contract('internal-error', AgentCodes.INTERNAL, [
    'source-store-failed',
    'host-unavailable',
  ]),
];
// `repair.apply` and `extend.apply` name the revision and the record. A plan
// of `migration.apply` holds its revision, and answers `plan-stale` for it.
const NAMED_RECORD = [
  ...REVISION_IDENTITY_ERRORS,
  NOT_VALIDATED,
  DESIGN_SYSTEM_UNAVAILABLE,
  UNKNOWN_CANDIDATE,
];
// Which files an edit of the consumer sources can write.
const EDIT_SCOPE = contract(
  'constraint-violation',
  AgentCodes.CANDIDATE_REJECTED,
  ['out-of-scope', 'outside-source-roots'],
);
// The scope of one migration batch, which the source journal bounds.
const MIGRATION_SCOPE = arr(str(512, { minLength: 1 }), MAX_SOURCE_FILES);
const MEASUREMENT_METRICS = [
  'compiler-cost',
  'tool-cost',
  'artifact-size',
  'diagnostics',
  'gaps',
];
const MEASUREMENT_STATUS = enumOf(['measured', 'unmeasured']);
const UNMEASURED_REASONS = [
  'not-validated',
  'not-recorded',
  'not-published',
  'private-evidence',
  'no-migration-plan',
  'no-check-evidence',
  'no-check-verdict',
  'stale-check-evidence',
  'missing-grant',
];
const CHECK_OUTPUT = nullable(obj({ bytes: int(0), truncated: bool }));
const REPAIR_SELECTION = obj({
  diagnostic: int(0),
  alternativeId: { type: 'string', format: 'sha256' },
});
const candidatePath = { type: 'string', format: 'project-relative-path' };
// The digests of the file are for the grant that edits it. They cover private
// values, so extend.result has none.
const EXTENSION_FILE = obj({
  path: candidatePath,
  before: candidateDigest,
  after: candidateDigest,
});
const candidateChanges = arr(
  oneOf(
    obj({ kind: constant('create'), path: candidatePath, text: str(262144) }),
    obj({
      kind: constant('delete'),
      path: candidatePath,
      expectedSha256: candidateDigest,
    }),
    obj({
      kind: constant('edit'),
      path: candidatePath,
      expectedSha256: candidateDigest,
      edits: arr(obj({ start: int(0), end: int(0), text: str(262144) }), 512),
    }),
  ),
  64,
);
const candidateStatus = obj(
  {
    receipt: candidateReceipt,
    failure: nullable(str(64)),
    verdict: nullable(obj({ ok: bool, complete: bool })),
    counts: obj({
      diagnostics: int(0),
      modules: int(0),
      artifacts: int(0),
      unconsumedChanges: int(0),
      undeclared: int(0),
      outsideRoot: int(0),
    }),
    records: arr(RECORD, 256),
  },
  ['receipt', 'failure', 'verdict', 'counts'],
);
const candidateEffect = (detail) => ({ kind: 'candidate-state', detail });
const CANDIDATE_OPERATIONS = [
  sessionEntry({
    name: 'candidate.create',
    owner: 'AG-07.1',
    status: 'implemented',
    summary:
      'Captures a candidate using the exact validated owner revision and an immutable list of source changes.',
    requires: { grant: 'simulate', binding: 'session', revision: 'current' },
    effects: [
      { kind: 'computes' },
      { kind: 'reads-sources' },
      candidateEffect('creates-candidate'),
    ],
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    input: obj({ rev: REVISION_INPUT, changes: candidateChanges }),
    output: obj({
      receipt: candidateReceipt,
      limits: obj({
        capacity: int(1),
        concurrency: int(1),
        timeoutMs: int(1),
        heapMb: int(1),
        snapshotBytes: int(1),
        resultBytes: int(1),
        idleMs: int(1),
      }),
    }),
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      CANDIDATE_CAPTURE,
      ...CANDIDATE_WORKER,
      CANDIDATE_CAPACITY,
      INVALID_EDITS,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'invalid-changes',
        'invalid-change-path',
      ]),
      IN_FLIGHT_CANCELLED,
    ],
    cancellation: 'in-flight',
    retry: { idempotent: false, policy: 'safe' },
  }),
  ...['check', 'read', 'cancel', 'discard'].map((action) =>
    sessionEntry({
      name: `candidate.${action}`,
      owner: 'AG-07.1',
      status: 'implemented',
      summary: {
        check:
          'Runs the canonical compiler in the sealed candidate worker and records a revision-bound verdict.',
        read: 'Reads a candidate receipt and pages its retained diagnostics, module paths or artifact kinds. Digests over private declarations are null.',
        cancel: 'Stops an in-flight candidate check and waits for worker exit.',
        discard: 'Stops and forgets a candidate and its retained result.',
      }[action],
      requires: { grant: 'simulate', binding: 'session', revision: 'none' },
      effects: {
        check: [
          { kind: 'computes' },
          { kind: 'reads-sources' },
          candidateEffect('runs-candidate-worker'),
          candidateEffect('records-candidate-result'),
        ],
        read: [{ kind: 'computes' }],
        cancel: [candidateEffect('stops-candidate-worker')],
        discard: [
          candidateEffect('stops-candidate-worker'),
          candidateEffect('discards-candidate'),
        ],
      }[action],
      input: {
        check: obj({ candidateId, changeHash: candidateDigest }),
        read: obj(
          {
            candidateId,
            part: enumOf([
              'summary',
              'diagnostics',
              'modules',
              'artifact',
              'unconsumedChanges',
              'undeclared',
            ]),
            page: PAGE_INPUT,
          },
          ['candidateId', 'part'],
        ),
        cancel: obj({ candidateId }),
        discard: obj({ candidateId }),
      }[action],
      output: {
        check: candidateStatus,
        read: candidateStatus,
        cancel: obj({ state: candidateState }),
        discard: obj({ discarded: constant(true) }),
      }[action],
      ...(action === 'read'
        ? { pagination: { kind: 'offset', boundTo: 'candidate' } }
        : {}),
      cancellation:
        action === 'check'
          ? 'in-flight'
          : action === 'read'
            ? 'before-start'
            : 'none',
      errors: [
        UNKNOWN_CANDIDATE,
        ...{
          check: [
            ...CANDIDATE_WORKER,
            ...CANDIDATE_VERDICT,
            DEFINITION_SOURCE,
            INVALID_EDITS,
            contract('invalid-input', AgentCodes.INVALID_REQUEST, [
              'change-mismatch',
              'already-checked',
            ]),
            IN_FLIGHT_CANCELLED,
          ],
          read: [
            contract('invalid-input', AgentCodes.INVALID_REQUEST, [
              'no-result',
              'index-out-of-range',
            ]),
          ],
          cancel: [],
          discard: [],
        }[action],
      ],
      retry: action === 'read' || action === 'cancel' ? SAFE : NEVER,
    }),
  ),
];

// The operations that `audit.plan` lists, in workflow order.
const AUDIT_OPERATIONS = [
  sessionEntry({
    name: 'audit.read',
    status: 'implemented',
    owner: 'AG-01.2 #9',
    summary:
      'Consults both coverage audit locations of the validated current revision. Refuses the whole result when either location requires private evidence. Use audit.read.evidence for a per-location result.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [{ id: 'revision-validated', outcome: 'invalid-input' }],
    effects: [{ kind: 'reads-generated' }, { kind: 'computes' }],
    input: obj({ rev: REVISION_INPUT }),
    output: obj({
      canonical: CANONICAL_AUDIT,
      artifacts: arr(AUDIT_ARTIFACT, 2),
    }),
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'private-evidence',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'audit.read.evidence',
    status: 'implemented',
    owner: 'AG-06.1 #22',
    summary:
      'Consults the two anchored coverage audit locations. Reports public filesystem facts and revision-invalid. When confirming freshness needs private evidence, the location is indeterminate.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [{ id: 'revision-validated', outcome: 'invalid-input' }],
    effects: [{ kind: 'reads-generated' }, { kind: 'computes' }],
    input: obj({ rev: REVISION_INPUT }),
    output: obj({
      canonical: CANONICAL_AUDIT_EVIDENCE,
      artifacts: arr(AUDIT_ARTIFACT_EVIDENCE, 2),
    }),
    errors: [...REVISION_IDENTITY_ERRORS, NOT_VALIDATED],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'audit.compute',
    status: 'implemented',
    owner: 'AG-01.2 #9',
    summary:
      'Computes the coverage audit of the validated current revision in memory, valid or invalid: stage, completeness, closed limitations and public canonical metadata at offset 0, then pages of audit entries. Files the revision did not analyse are unknown records. Stages nothing.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [{ id: 'revision-validated', outcome: 'invalid-input' }],
    effects: [{ kind: 'computes' }],
    input: obj({ rev: REVISION_INPUT, page: PAGE_INPUT }, ['rev']),
    output: obj({ audit: AUDIT_OUTPUT, page: AGENT_PAGE }, ['page']),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [...REVISION_IDENTITY_ERRORS, NOT_VALIDATED],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'audit.materialize',
    status: 'implemented',
    owner: 'AG-01.2 #9',
    summary:
      'Writes the canonical coverage audit of the valid current revision to the audit directory for the expected generation (null before publication), verifies it, and returns a receipt with path, bytes, digest and identities. Never stages, never revokes a ticket.',
    requires: {
      grant: 'materialize-audit',
      binding: 'session',
      revision: 'current',
    },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'revision-valid', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'computes' }, { kind: 'writes-audit' }],
    input: obj({ rev: REVISION_INPUT, expectedGenerationId: nullable(int(1)) }),
    output: AUDIT_RECEIPT,
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      contract(
        'constraint-violation',
        Codes.INVALID_REVISION,
        ['revision-invalid'],
        ['precondition:revision-valid'],
      ),
      contract('stale-revision', Codes.STALE_REVISION, ['generation-changed']),
      contract(
        'constraint-violation',
        Codes.UNSAFE_AUDIT_PATH,
        ['unsafe-audit-path'],
        ['effect:writes-audit'],
      ),
      contract(
        'unsupported-capability',
        Codes.UNSAFE_AUDIT_PATH,
        ['anchoring-unavailable'],
        ['effect:writes-audit'],
      ),
      contract(
        'internal-error',
        Codes.UNSAFE_AUDIT_PATH,
        ['audit-write-failed'],
        ['effect:writes-audit'],
      ),
    ],
    retry: Object.freeze({
      ...SAFE,
      evidence:
        'agent-long-session-test.js: audit.materialize, repeated, writes the same document and gives the same receipt',
    }),
  }),
];
export const AUDIT_STEPS = Object.freeze(
  AUDIT_OPERATIONS.filter(isAuditStep).map(({ name }) => name),
);

// ------------------------------------------------------------- entries ----

const ENTRIES = [
  ...CANDIDATE_OPERATIONS,
  define({
    name: 'protocol.operations',
    status: 'implemented',
    owner: 'AG-01.1',
    summary:
      'Negotiates the protocol version and describes every registered operation: status, grant, effects, error contracts, cancellation and retry; the detail view adds input and output schemas. With a capability, reports what it grants.',
    requires: { grant: null, binding: 'none', revision: 'none' },
    effects: [{ kind: 'reads-registry' }],
    input: obj(
      {
        protocolVersions: arr(int(1, 1024), 16),
        names: arr(str(BOUNDS.operationName), 64),
        page: PAGE_INPUT,
      },
      [],
    ),
    output: obj(
      {
        protocol: constant(AGENT_PROTOCOL),
        protocolVersion: constant(AGENT_PROTOCOL_VERSION),
        views: arr(enumOf(VIEWS), 2),
        limits: obj({
          stringLengthUnit: constant('json-utf8-bytes'),
          request: obj({
            maxRequestBytes: int(1),
            maxDepth: int(1),
            maxStringBytes: int(1),
            maxArrayItems: int(1),
          }),
          compact: VIEW_LIMITS,
          detail: VIEW_LIMITS,
        }),
        vocabularies: obj({
          grants: arr(enumOf(GRANTS), 16),
          effects: arr(enumOf(EFFECT_KINDS), 16),
          outcomes: arr(enumOf(OUTCOMES), 16),
          stages: arr(enumOf(STAGES), 8),
          retry: arr(enumOf(RETRY_HINTS), 8),
        }),
        granted: nullable(arr(enumOf(GRANTS), 16)),
        page: AGENT_PAGE,
      },
      [
        'protocol',
        'protocolVersion',
        'views',
        'limits',
        'vocabularies',
        'granted',
        'page',
      ],
    ),
    cancellation: 'none',
    pagination: { kind: 'offset', boundTo: 'registry' },
    errors: [
      contract('invalid-input', AgentCodes.UNKNOWN_OPERATION, [
        'unknown-operation',
      ]),
      // Local registry reads are non-cancellable. An attached workspace
      // instead forwards this request under the bridge's transport rules.
      contract('cancelled', AgentCodes.CANCELLED, ['before-start']),
      // A disposed workspace forwards nothing, so none is `revoked`.
      contract(
        'denied-access',
        AgentCodes.ACCESS_DENIED,
        DENIAL_REASONS.filter((reason) => reason !== 'revoked'),
      ),
      contract('owner-required', AgentCodes.OWNER_REQUIRED, ['owner-closed']),
      contract('internal-error', AgentCodes.INTERNAL, ['owner-protocol-error']),
    ],
    retry: SAFE,
  }),
  define({
    name: 'session.status',
    status: 'implemented',
    owner: 'AG-01.1',
    summary:
      'Reports independent facts of the bound session: its owner, the last checked candidate, the last published generation with the revision that published it, the current revision with its validity, and `hostFailure`, what its development host lost or refused to serve. A binding whose bootstrap failed returns that failure, as every operation does.',
    requires: { grant: 'consult', binding: 'session', revision: 'none' },
    effects: [{ kind: 'reads-registry' }],
    input: obj({}, []),
    output: obj({
      initialized: bool,
      owner: obj({
        kind: enumOf(['attached', 'standalone']),
        host: nullable(enumOf(HOSTS)),
      }),
      validity: enumOf(['valid', 'invalid', 'not-validated']),
      generationId: nullable(int(0)),
      publishedRevision: nullable(REVISION_OUTPUT),
      candidate: nullable(
        obj({
          candidateId: nullable(candidateId),
          revision: REVISION_OUTPUT,
          verdict: obj({ ok: bool, complete: bool }),
        }),
      ),
      hostFailure: nullable(
        obj({
          code: str(BOUNDS.code),
          rule: str(64),
          reason: enumOf(HOST_FAILURE_REASONS),
          causeCode: nullable(str(BOUNDS.code)),
        }),
      ),
    }),
    errors: [],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'check',
    status: 'implemented',
    owner: 'AG-01.1',
    summary:
      'Returns the validation verdict of the exact current revision as a protocol v1 document at offset 0, or an agent page of its diagnostics after. Reuses an existing verdict, so it never revokes a prepared publication.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    effects: [
      { kind: 'computes' },
      { kind: 'reads-sources' },
      { kind: 'session-state', detail: 'records-validation-verdict' },
    ],
    input: obj({ rev: REVISION_INPUT, page: PAGE_INPUT }, ['rev']),
    output: obj({ document: V1_DOCUMENT, page: AGENT_PAGE }, []),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      contract('constraint-violation', null, [
        'validation-errors',
        'incomplete-validation',
        'design-system-unavailable',
      ]),
      contract('internal-error', null, ['compiler-fault']),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'diagnostics.candidates',
    status: 'implemented',
    owner: 'AG-01.1',
    summary:
      "Pages a current diagnostic's substitution or discovery domain, or a token category selected by index, name or a diagnostic's expected category.",
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'reads-registry' }],
    input: obj(
      { rev: REVISION_INPUT, domain: CANDIDATE_DOMAIN, page: PAGE_INPUT },
      ['rev', 'domain'],
    ),
    output: obj({
      page: AGENT_PAGE,
      categoriesTotal: int(0),
      categoryIndex: nullable(int(0)),
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'index-out-of-range',
        'no-candidate-domain',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'diagnostics.compare',
    status: 'implemented',
    owner: 'AG-06.1',
    summary:
      'Compares a caller baseline to the validated current revision using compiler evidence.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [{ id: 'revision-validated', outcome: 'invalid-input' }],
    effects: [{ kind: 'computes' }],
    input: obj(
      {
        rev: REVISION_INPUT,
        baseline: obj({
          origin: REVISION_INPUT,
          entries: arr(
            obj({
              id: { type: 'string', format: 'sha256' },
              site: { type: 'string', format: 'sha256' },
              code: str(96),
              rule: str(128),
              anchor: enumOf([
                'structural',
                'position',
                'entity',
                'private-entity',
              ]),
              scope: oneOf(
                obj({
                  kind: constant('file'),
                  file: str(1024, { minLength: 1 }),
                }),
                obj({ kind: constant('definition') }),
                obj({ kind: constant('configuration') }),
              ),
              sourceDigest: nullable({ type: 'string', format: 'sha256' }),
            }),
            256,
          ),
        }),
        page: PAGE_INPUT,
      },
      ['rev', 'baseline'],
    ),
    output: obj({
      page: AGENT_PAGE,
      from: REVISION_INPUT,
      to: REVISION_OUTPUT,
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [...REVISION_IDENTITY_ERRORS, NOT_VALIDATED],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'diagnostics.affected',
    status: 'implemented',
    owner: 'AG-01.1',
    summary:
      'Pages the complete sorted affected list of the validated current revision, recomputed on demand: every touched, added and removed file with its role and analysis state.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [{ id: 'revision-validated', outcome: 'invalid-input' }],
    effects: [{ kind: 'computes' }],
    input: obj({ rev: REVISION_INPUT, page: PAGE_INPUT }, ['rev']),
    output: obj({ page: AGENT_PAGE }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [...REVISION_IDENTITY_ERRORS, NOT_VALIDATED],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'records.read',
    status: 'implemented',
    owner: 'AG-01.1',
    summary:
      'Reads one compiler record in byte chunks of its canonical serialization (JSON, non-ASCII escaped). Use a record address at the current revision or a bootstrap diagnostic address with rev null.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    effects: [{ kind: 'computes' }],
    input: obj({
      rev: nullable(REVISION_INPUT),
      address: RECORD_ADDRESS,
      page: CHUNK_PAGE_INPUT,
    }),
    output: obj({
      chunk: { type: 'string', format: 'chunk' },
      offset: int(0),
      returned: int(0),
      nextOffset: nullable(int(0)),
      bytes: int(0),
      sha256: { type: 'string', format: 'sha256' },
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      QUERY_INPUT_ERRORS,
      USAGE_UNAVAILABLE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'index-out-of-range',
        'no-candidate-domain',
        'missing-revision',
        'unexpected-revision',
        'no-bootstrap-failure',
      ]),
    ],
    retry: SAFE,
  }),

  sessionEntry({
    name: 'publish',
    status: 'implemented',
    owner: 'AG-13.2 #32',
    summary:
      'Publishes the exact current revision of a standalone session, for a project without a host, and returns the receipt. Validates the revision first when it has no verdict. The generation contains the complete coverage document. An unchanged project keeps its generation. A session of a development server or a build refuses it: that host publishes.',
    requires: { grant: 'publish', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'revision-valid', outcome: 'constraint-violation' },
      { id: 'output-lease-held', outcome: 'denied-access' },
    ],
    effects: [
      { kind: 'computes' },
      { kind: 'reads-sources' },
      { kind: 'session-state', detail: 'records-validation-verdict' },
      { kind: 'writes-generated' },
      { kind: 'session-state', detail: 'revokes-publication-tickets' },
    ],
    input: obj({ rev: REVISION_INPUT }),
    output: obj({
      generationId: int(1),
      artifactDigest: { type: 'string', format: 'hex-digest' },
      identities: RECEIPT_IDENTITIES,
    }),
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      contract(
        'constraint-violation',
        Codes.INVALID_REVISION,
        ['revision-invalid'],
        ['precondition:revision-valid'],
      ),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'host-session',
      ]),
      contract(
        'internal-error',
        AgentCodes.INTERNAL,
        ['publication-failed'],
        ['effect:writes-generated'],
      ),
      contract(
        'denied-access',
        Codes.INVALID_REVISION,
        ['output-owned'],
        ['precondition:output-lease-held'],
      ),
    ],
    retry: NEVER,
  }),
  define({
    name: 'discover',
    status: 'implemented',
    owner: 'AG-02.1 #11',
    summary:
      'Reports what a workspace binding can observe without executing anything, each fact with its label: installed versions, hosts, config files (path, size and SHA-256; never interpreted), the default output directory and its state file with unverified freshness, and advertised owners (unverified; nothing is connected to). Roots are unknown without the configuration. Live facts come from session-bound operations.',
    requires: { grant: 'consult', binding: 'none', revision: 'none' },
    effects: [
      { kind: 'reads-sources' },
      { kind: 'reads-generated' },
      { kind: 'computes' },
      { kind: 'reads-owner-descriptors' },
    ],
    input: obj({
      include: arr(enumOf(DISCOVER_FACTS), DISCOVER_FACTS.length),
    }),
    output: DISCOVER_OUTPUT,
    errors: [
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'binding',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'query',
    status: 'implemented',
    owner: 'AG-04.1 #19',
    summary:
      'Discovers consumer vocabulary at the current revision using exact filters and lexical terms, with compatibility, match reasons and declared suggestions.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'reads-registry' }, { kind: 'computes' }],
    input: obj(
      {
        rev: REVISION_INPUT,
        ...QUERY_SELECTORS,
        page: PAGE_INPUT,
      },
      ['rev'],
    ),
    output: obj({ page: AGENT_PAGE, summary: QUERY_SUMMARY }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      DESIGN_SYSTEM_UNAVAILABLE,
      QUERY_INPUT_ERRORS,
      NOT_VALIDATED,
      USAGE_UNAVAILABLE,
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'query.usages',
    status: 'implemented',
    owner: 'AG-04.1 #19',
    summary:
      'Pages the files observed using one consumer entity in the validated current revision, with the usage state and analysis coverage.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'design-system-current', outcome: 'constraint-violation' },
      { id: 'revision-validated', outcome: 'invalid-input' },
    ],
    effects: [{ kind: 'reads-registry' }, { kind: 'computes' }],
    input: obj(
      { rev: REVISION_INPUT, entity: ENTITY_SELECTOR, page: PAGE_INPUT },
      ['rev', 'entity'],
    ),
    output: obj({
      page: AGENT_PAGE,
      entityIndex: int(0),
      support: enumOf(['file', 'unsupported']),
      state: USAGE_STATE,
      coverage: USAGE_COVERAGE,
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      DESIGN_SYSTEM_UNAVAILABLE,
      NOT_VALIDATED,
      USAGE_UNAVAILABLE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, ['unknown-entity']),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'describe',
    status: 'implemented',
    owner: 'AG-03.2 #13',
    summary:
      'Returns the contract of one design-system entity of the current revision.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'reads-registry' }],
    input: obj(
      { rev: REVISION_INPUT, entity: ENTITY_SELECTOR, page: PAGE_INPUT },
      ['rev', 'entity'],
    ),
    output: obj({
      page: AGENT_PAGE,
      entityIndex: int(0),
      entitiesTotal: int(1),
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      DESIGN_SYSTEM_UNAVAILABLE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'unknown-entity',
        'index-out-of-range',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'context',
    status: 'implemented',
    owner: 'AG-05.1 #20',
    summary:
      'Returns the violations, consumer contracts, observed imports and file usage of a task at one revision, with exact budgets and explicit essential coverage. With `since`, returns what changed in a context the caller holds, or the whole context when it is no longer retained.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'reads-registry' }, { kind: 'computes' }],
    input: CONTEXT_INPUT,
    reference: CONTEXT_REFERENCE,
    output: obj({ page: AGENT_PAGE, summary: CONTEXT_SUMMARY }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      DESIGN_SYSTEM_UNAVAILABLE,
      NOT_VALIDATED,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'empty-task',
        'index-out-of-range',
        'invalid-region',
        'too-many-terms',
        'ill-formed-text',
        'text-not-normalized',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'impact',
    status: 'implemented',
    owner: 'AG-09.1 #27',
    summary:
      'Pages compiler-resolved source sites and, in shared-definition scope, their transitive definition dependencies and coverage limits.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [
      { kind: 'reads-registry' },
      { kind: 'reads-sources' },
      { kind: 'computes' },
    ],
    input: obj(
      {
        rev: REVISION_INPUT,
        entity: ENTITY_SELECTOR,
        scope: IMPACT_SCOPE,
        page: PAGE_INPUT,
      },
      ['rev', 'entity'],
    ),
    output: obj({
      page: AGENT_PAGE,
      entityIndex: int(0),
      entityDigest: { type: 'string', format: 'sha256' },
      origin: enumOf(['definition', 'compiler']),
      scope: IMPACT_SCOPE,
      completeness: enumOf(['complete', 'partial', 'unknown']),
      limitations: arr(
        enumOf([
          'untracked-entity-kind',
          'analysis-not-run',
          'closure-incomplete',
          'files-not-analysed',
          'failed-files',
          'unmapped-sites',
          'unresolved-references',
          'conditions-not-followed',
          'property-domains-not-followed',
          'css-cascade-not-followed',
          'local-composition-not-followed',
          'bundler-not-followed',
          'runtime-selection-not-followed',
          'non-consumer-definitions-not-followed',
        ]),
        14,
      ),
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'unknown-entity',
        'index-out-of-range',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'css.capabilities',
    status: 'implemented',
    owner: 'AG-09.1 #27',
    summary:
      'Pages target qualification facts for all the CSS that the validated revision emits, optionally for one feature key. No row names the definition that emits it. Missing evaluation and an unobserved feature are distinct states.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'reads-registry' }, { kind: 'computes' }],
    input: obj(
      {
        rev: REVISION_INPUT,
        feature: str(512, { minLength: 1 }),
        page: PAGE_INPUT,
      },
      ['rev'],
    ),
    output: obj({
      page: AGENT_PAGE,
      evaluation: enumOf(['evaluated', 'not-evaluated', 'not-observed']),
      limitations: arr(enumOf(['definition-origin-not-reported']), 1),
      factsDigest: nullable(str(71, { minLength: 71 })),
      resolutionDigest: str(71, { minLength: 71 }),
      enforcement: enumOf(['advisory', 'enforced']),
      compatDataVersion: str(32),
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'repair.propose',
    status: 'implemented',
    owner: 'AG-07.2 #24',
    summary:
      'Proposes local edits for the named diagnostics of the validated current revision, or states why there is none: ambiguous, unsupported or the consequence of another one. Unverified: starts no worker, creates no candidate and writes nothing.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'computes' }, { kind: 'reads-sources' }],
    input: obj(
      {
        rev: REVISION_INPUT,
        diagnostics: arr(int(0), 64),
        scope: REPAIR_SCOPE,
        page: PAGE_INPUT,
      },
      ['rev', 'diagnostics'],
    ),
    output: obj({
      totals: obj({
        proposed: int(0),
        ambiguous: int(0),
        unsupported: int(0),
        consequence: int(0),
      }),
      page: AGENT_PAGE,
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      CANDIDATE_CAPTURE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'index-out-of-range',
      ]),
      contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
        'no-applicable-repair',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'repair.simulate',
    status: 'implemented',
    owner: 'AG-07.2 #24',
    summary:
      'Checks one proposal of repair.propose as an isolated candidate. Keeps a record of it, under an opaque id, only when the evidence is complete and the target is resolved. States the effect on the other diagnostics and what the check does not establish. Writes no source and publishes nothing.',
    requires: { grant: 'simulate', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [
      { kind: 'computes' },
      { kind: 'reads-sources' },
      ...EFFECT_DETAILS['candidate-state'].map(candidateEffect),
    ],
    input: obj(
      {
        rev: REVISION_INPUT,
        selection: REPAIR_SELECTION,
        changeHash: candidateDigest,
        scope: REPAIR_SCOPE,
      },
      ['rev', 'selection', 'changeHash'],
    ),
    output: obj({
      proposalId: nullable({ type: 'string', format: 'uuid' }),
      selection: REPAIR_SELECTION,
      changeHash: candidateDigest,
      target: nullable(
        obj({
          id: { type: 'string', format: 'sha256' },
          site: { type: 'string', format: 'sha256' },
        }),
      ),
      verdict: nullable(obj({ ok: bool, complete: bool })),
      effects: nullable(
        obj({
          target: obj({
            state: enumOf(['resolved', 'unknown', 'persisting', 'superseded']),
            evidence: str(64),
          }),
          other: nullable(
            obj({
              resolved: int(0),
              unknown: int(0),
              persisting: int(0),
              superseded: int(0),
            }),
          ),
          revealedOrIntroduced: nullable(
            obj({
              total: int(0),
              entries: arr(
                obj({
                  code: str(BOUNDS.code),
                  continuity: enumOf(['unknown', 'unmatched']),
                  cause: obj({
                    class: nullable(str(64)),
                    confidence: str(32),
                    alternatives: arr(str(64), 8),
                  }),
                }),
                8,
              ),
            }),
          ),
        }),
      ),
      attempt: nullable(obj({ continuity: str(32), recorded: bool })),
      decision: constant('caller'),
      equivalence: constant('none'),
      notEstablished: arr(str(64), 8),
      unreleasedCandidate: nullable({ type: 'string', format: 'uuid' }),
      next: arr(obj({ step: str(64) }), 4),
    }),
    cancellation: 'in-flight',
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      ...CHECKED_RECORD,
      DEFINITION_SOURCE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'change-mismatch',
        'index-out-of-range',
        'unknown-alternative',
      ]),
      contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
        'out-of-scope',
        'target-not-resolved',
        'repair-attempt-repeated',
        'ambiguous-diagnostic-evidence',
      ]),
      contract('limit-exceeded', AgentCodes.LIMIT_EXCEEDED, [
        'repair-attempt-in-progress',
        'repair-attempt-limit',
      ]),
    ],
    retry: { idempotent: false, policy: 'safe' },
  }),
  sessionEntry({
    name: 'repair.apply',
    status: 'implemented',
    owner: 'AG-07.3 #25',
    summary:
      'Writes the checked bytes of a proposal that repair.simulate retained, once, on current files inside the source roots. The development server then validates the new revision and publishes it as for any saved source. Returns the files, the revision, its verdict and the publication. A repeated request returns the same receipt and writes nothing.',
    requires: {
      grant: 'mutate-sources',
      binding: 'session',
      revision: 'current',
    },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [
      { kind: 'reads-sources' },
      { kind: 'writes-sources' },
      { kind: 'session-state', detail: 'advances-revision' },
      { kind: 'session-state', detail: 'revokes-publication-tickets' },
    ],
    input: obj(
      {
        rev: REVISION_INPUT,
        proposalId: { type: 'string', format: 'uuid' },
        scope: REPAIR_SCOPE,
      },
      ['rev', 'proposalId'],
    ),
    output: obj({
      proposalId: { type: 'string', format: 'uuid' },
      ...SOURCE_RECEIPT,
    }),
    errors: [
      ...NAMED_RECORD,
      ...SOURCE_APPLY_ERRORS,
      EDIT_SCOPE,
      // A simulation is kept while another file stays refused.
      contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
        'candidate-invalid',
      ]),
    ],
    retry: {
      idempotent: true,
      policy: 'safe',
      evidence:
        'repair-apply-operation-test.js: a repeated request returns the same receipt and writes nothing',
    },
  }),
  define({
    name: 'checks.list',
    status: 'implemented',
    owner: 'AG-09.2 #28',
    summary:
      'Lists the IDs and kinds of the application checks that the project declares on its development server. It never gives their commands. `check` is another operation: the validation of the compiler.',
    requires: { grant: 'run-checks', binding: 'session', revision: 'none' },
    effects: [{ kind: 'reads-registry' }],
    input: obj({ kind: enumOf(CHECK_KINDS) }, []),
    output: obj({
      checks: arr(
        obj({ id: str(64, { minLength: 1 }), kind: enumOf(CHECK_KINDS) }),
        64,
      ),
    }),
    retry: SAFE,
  }),
  sessionEntry({
    name: 'checks.run',
    status: 'implemented',
    owner: 'AG-09.2 #28',
    summary:
      'Runs one application check that the project declares, on the accepted publication of the current revision. It succeeds only with the verdict pass, for the kind of that check alone. Any other answer has a closed reason. The output of the tool stays with the project.',
    requires: { grant: 'run-checks', binding: 'session', revision: 'current' },
    effects: [
      { kind: 'reads-sources' },
      { kind: 'reads-generated' },
      { kind: 'executes-check' },
    ],
    input: obj({ rev: REVISION_INPUT, checkId: str(64, { minLength: 1 }) }),
    output: obj({
      checkId: str(64),
      kind: nullable(enumOf(CHECK_KINDS)),
      status: enumOf(CHECK_STATUSES),
      reason: nullable(enumOf(CHECK_REASONS)),
      verdict: nullable(enumOf(['pass', 'fail'])),
      freshness: enumOf(['matching', 'stale', 'unverified']),
      exitCode: nullable(int(0)),
      identities: nullable(
        obj({
          revision: REVISION_OUTPUT,
          generationId: int(1),
          inputDigest: nullable({ type: 'string', format: 'sha256' }),
          environmentDigest: nullable({ type: 'string', format: 'sha256' }),
          browser: nullable(enumOf(['used', 'none'])),
        }),
      ),
      outputs: obj({
        stdout: CHECK_OUTPUT,
        stderr: CHECK_OUTPUT,
        artifact: CHECK_OUTPUT,
      }),
      next: arr(obj({ step: str(64) }), 4),
    }),
    cancellation: 'in-flight',
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'check-not-declared',
      ]),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'checks-not-configured',
      ]),
      contract('stale-revision', Codes.STALE_REVISION, [
        'stale-revision',
        'stale-generation',
        'stale-inputs',
        'stale-environment',
      ]),
      contract('limit-exceeded', AgentCodes.LIMIT_EXCEEDED, [
        'check-busy',
        'check-deadline',
      ]),
      contract(
        'constraint-violation',
        AgentCodes.CHECK_NOT_PASSED,
        [
          'check-failed',
          'no-verdict',
          'contradictory-report',
          'report-not-completed',
          'report-missing',
          'report-invalid',
          'artifact-missing',
          'tool-missing',
          'tool-start-failed',
          'tool-terminated',
          'evidence-unverified',
          'check-inputs-unverified',
          'accepted-snapshot-unavailable',
        ],
        ['effect:executes-check'],
      ),
      contract('cancelled', AgentCodes.CANCELLED, ['cancelled']),
    ],
    retry: NEVER,
  }),
  sessionEntry({
    name: 'extend.request',
    status: 'implemented',
    owner: 'AG-08.1 #26',
    summary:
      'Checks a structured request for an additive design-system extension against the current consumer vocabulary. Returns a revision-bound request digest and readiness or an unresolved reason. Writes nothing.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'computes' }, { kind: 'reads-registry' }],
    input: obj({ rev: REVISION_INPUT, request: EXTENSION_REQUEST }),
    output: obj({
      requestDigest: EXTENSION_DIGEST,
      decision: oneOf(obj({ status: constant('ready') }), EXTENSION_UNRESOLVED),
    }),
    errors: [...REVISION_IDENTITY_ERRORS, DESIGN_SYSTEM_UNAVAILABLE],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'extend.propose',
    status: 'implemented',
    owner: 'AG-08.1 #26',
    summary:
      'Rechecks the exact extension request and proposes it as an unverified design change, or records why it remains unresolved. Writes nothing.',
    requires: {
      grant: 'extend-design-system',
      binding: 'session',
      revision: 'current',
    },
    preconditions: [
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [{ kind: 'computes' }, { kind: 'reads-registry' }],
    input: obj({
      rev: REVISION_INPUT,
      request: EXTENSION_REQUEST,
      requestDigest: EXTENSION_DIGEST,
      unresolvedReason: EXTENSION_REVIEW_REASON,
    }),
    output: obj({
      requestDigest: EXTENSION_DIGEST,
      decision: oneOf(
        obj({
          status: constant('proposed'),
          proposalDigest: EXTENSION_DIGEST,
          verification: constant('pending'),
        }),
        EXTENSION_UNRESOLVED,
      ),
    }),
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      DESIGN_SYSTEM_UNAVAILABLE,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'extension-request-mismatch',
        'blank-review-reason',
      ]),
    ],
    retry: SAFE,
  }),
  sessionEntry({
    name: 'extend.check',
    status: 'implemented',
    owner: 'AG-08.1 #26',
    summary:
      'Checks an edit of the definition file for a proposed extension as an isolated candidate, which reads the new definition as data. States the public vocabulary that it adds, changes and removes with the sites that use it, and the verdict of every page. Keeps a record, under an opaque id, only when the result is valid and declares the requested target. Writes no source and publishes nothing.',
    requires: {
      grant: 'extend-design-system',
      binding: 'session',
      revision: 'current',
    },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [
      { kind: 'computes' },
      { kind: 'reads-registry' },
      { kind: 'reads-sources' },
      ...EFFECT_DETAILS['candidate-state'].map((detail) => ({
        ...candidateEffect(detail),
        grant: 'simulate',
      })),
    ],
    input: obj({
      rev: REVISION_INPUT,
      request: EXTENSION_REQUEST,
      requestDigest: EXTENSION_DIGEST,
      proposalDigest: EXTENSION_DIGEST,
      edit: obj({
        path: candidatePath,
        expectedSha256: candidateDigest,
        edits: arr(obj({ start: int(0), end: int(0), text: str(262144) }), 512),
      }),
    }),
    output: obj({
      checkId: nullable({ type: 'string', format: 'uuid' }),
      requestDigest: EXTENSION_DIGEST,
      proposalDigest: EXTENSION_DIGEST,
      baseRevision: REVISION_OUTPUT,
      definition: EXTENSION_FILE,
      verdict: obj({ ok: bool }),
      diagnostics: obj({ total: int(0), entries: arr(RECORD, 8) }),
      vocabulary: EXTENSION_VOCABULARY,
      page: AGENT_PAGE,
      next: arr(obj({ step: str(64) }), 4),
    }),
    cancellation: 'in-flight',
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      ...CHECKED_RECORD,
      INVALID_EDITS,
      contract('denied-access', AgentCodes.ACCESS_DENIED, ['missing-grant']),
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'extension-request-mismatch',
        'extension-proposal-mismatch',
        'unknown-proposal',
        'not-definition-file',
      ]),
      contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
        'request-unresolved',
        'definition-not-static',
        'definition-differs',
        'target-not-declared',
      ]),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'definition-unavailable',
      ]),
    ],
    retry: { idempotent: false, policy: 'safe' },
  }),
  sessionEntry({
    name: 'extend.apply',
    status: 'implemented',
    owner: 'AG-08.1 #26',
    summary:
      'Writes the edit of the definition that extend.check found valid, once, on the current file. The development server then loads the definition, validates the new revision and publishes it as for any saved source. Returns the linked identities, the file, the revision, its verdict and the publication. A repeated request returns the same receipt and writes nothing.',
    requires: {
      grant: 'extend-design-system',
      binding: 'session',
      revision: 'current',
    },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [
      { kind: 'reads-sources' },
      { kind: 'writes-sources', grant: 'mutate-sources' },
      { kind: 'session-state', detail: 'advances-revision' },
      { kind: 'session-state', detail: 'revokes-publication-tickets' },
    ],
    input: obj({
      rev: REVISION_INPUT,
      checkId: { type: 'string', format: 'uuid' },
    }),
    output: obj({
      checkId: { type: 'string', format: 'uuid' },
      requestDigest: nullable(EXTENSION_DIGEST),
      proposalDigest: nullable(EXTENSION_DIGEST),
      baseRevision: nullable(REVISION_OUTPUT),
      definition: nullable(EXTENSION_FILE),
      vocabulary: EXTENSION_VOCABULARY,
      ...SOURCE_RECEIPT,
    }),
    errors: [
      ...NAMED_RECORD,
      ...SOURCE_APPLY_ERRORS,
      contract('denied-access', AgentCodes.ACCESS_DENIED, ['missing-grant']),
      contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
        'definition-differs',
      ]),
    ],
    retry: {
      idempotent: true,
      policy: 'safe',
      evidence:
        'extend-apply-operation-test.js: a repeated request returns the same receipt and writes nothing',
    },
  }),
  define({
    name: 'extend.result',
    status: 'implemented',
    owner: 'AG-08.1 #26',
    summary:
      'Returns what became of an extension request, by the digest that extend.request gave: the decision with its reason and alternatives, then the check, the new revision, the publication and the change of the public vocabulary. The owner keeps the last 32 requests in memory.',
    requires: { grant: 'consult', binding: 'session', revision: 'none' },
    effects: [{ kind: 'reads-registry' }],
    input: obj({ requestDigest: EXTENSION_DIGEST, page: PAGE_INPUT }, [
      'requestDigest',
    ]),
    output: obj({
      requestDigest: EXTENSION_DIGEST,
      proposalDigest: nullable(EXTENSION_DIGEST),
      status: enumOf([
        'unresolved',
        'proposed',
        'check-refused',
        'checked',
        'applied',
        'not-applied',
        'interrupted',
        'stale',
      ]),
      reason: nullable(str(BOUNDS.reason)),
      reviewReason: EXTENSION_REVIEW_REASON,
      alternatives: arr(RECORD, 8),
      baseRevision: REVISION_OUTPUT,
      revision: nullable(REVISION_OUTPUT),
      verdict: nullable(obj({ ok: bool })),
      publication: nullable(SOURCE_RECEIPT.publication),
      vocabulary: EXTENSION_VOCABULARY,
      page: AGENT_PAGE,
      next: arr(obj({ step: str(64) }), 4),
    }),
    pagination: { kind: 'offset', boundTo: 'revision' },
    errors: [
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'unknown-request',
      ]),
    ],
    retry: SAFE,
  }),
  define({
    name: 'session.open',
    status: 'implemented',
    owner: 'AG-02.1 #11',
    summary:
      "Opens a standalone session in the workspace binding's own process and returns its identities or a structured bootstrap failure. The project comes from a config file or, without one, from the host configuration; the load-config grant covers its execution. The output lease decides ownership; an attachable owner is never doubled. Session-bound operations are then served by it. Replacing a live standalone owner of the workspace closes it and releases its lease, and needs the manage-session grant too.",
    requires: { grant: 'load-config', binding: 'none', revision: 'none' },
    effects: [
      { kind: 'executes-config' },
      { kind: 'reads-sources' },
      { kind: 'reads-owner-descriptors' },
      { kind: 'session-lifecycle', detail: 'opens-session' },
      { kind: 'session-lifecycle', detail: 'acquires-output-lease' },
      ...REPLACES_STANDALONE_OWNER,
    ],
    // Without `config`, the host configuration names the project (#444).
    input: obj(
      {
        config: { type: 'string', format: 'project-relative-path' },
        mode: enumOf(['standalone']),
      },
      ['mode'],
    ),
    output: obj({ identities: RECEIPT_IDENTITIES }),
    errors: [
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'config-not-found',
        'config-is-definition',
        'host-config-absent',
        'host-config-ambiguous',
      ]),
      contract(
        'constraint-violation',
        AgentCodes.CONFIG_LOAD,
        [
          'config-threw',
          'config-not-object',
          'config-invalid',
          'host-config-unusable',
        ],
        ['effect:executes-config'],
      ),
      contract(
        'denied-access',
        Codes.INVALID_REVISION,
        ['output-owned'],
        ['effect:session-lifecycle'],
      ),
      contract('denied-access', AgentCodes.ACCESS_DENIED, ['owner-present']),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'binding',
        'anchoring-unavailable',
        'compiler-version-mismatch',
      ]),
      // The bootstrap of the session it creates (AG-01.1 §3.7).
      contract('constraint-violation', null, ['validation-errors']),
      contract('internal-error', 'PMS_SESSION_INTERNAL', ['compiler-fault']),
      contract('internal-error', Codes.ABI_MISMATCH, ['compiler-fault']),
      contract('internal-error', Codes.GENERATED_ARTIFACT_MISMATCH, [
        'compiler-fault',
      ]),
      // The workspace binding was disposed while the session opened.
      contract('owner-required', AgentCodes.OWNER_REQUIRED, ['owner-closed']),
      contract('internal-error', AgentCodes.INTERNAL, OWNER_CLOSE_FAILED, [
        'effect:session-lifecycle',
      ]),
    ],
    retry: NEVER,
  }),
  define({
    name: 'session.attach',
    status: 'implemented',
    owner: 'AG-02.1 #11',
    summary:
      'Attaches a workspace binding to the authenticated owner of its project through the owner bridge, and returns the owner identities and the granted capabilities. Session-bound operations are then served by that owner. Replacing a live standalone owner of the workspace closes it and releases its lease, and needs the manage-session grant too.',
    requires: { grant: 'consult', binding: 'none', revision: 'none' },
    effects: [
      { kind: 'session-state', detail: 'binds-client' },
      { kind: 'reads-owner-descriptors' },
      ...REPLACES_STANDALONE_OWNER,
    ],
    input: obj(
      {
        projectId: str(BOUNDS.projectId),
        outDir: { type: 'string', format: 'project-relative-path' },
        protocolVersions: arr(int(1, 1024), 16),
      },
      ['protocolVersions'],
    ),
    output: obj({
      identities: IDENTITIES_OUTPUT,
      granted: arr(enumOf(GRANTS), GRANTS.length),
      previousSessionId: nullable({ type: 'string', format: 'uuid' }),
    }),
    errors: [
      contract('owner-required', AgentCodes.OWNER_REQUIRED, [
        'owner-absent',
        'owner-unreachable',
        'descriptor-invalid',
        'owner-closed',
        'owner-busy',
        'runtime-dir-unusable',
      ]),
      contract('stale-revision', Codes.STALE_REVISION, ['descriptor-stale']),
      contract('denied-access', AgentCodes.ACCESS_DENIED, [
        'authentication-failed',
        'endpoint-unauthenticated',
      ]),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'binding',
        'anchoring-unavailable',
        // AG-02.1 fix round 1: the owner announced limits above the client's.
        'limits',
      ]),
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'owner-ambiguous',
      ]),
      contract('internal-error', AgentCodes.INTERNAL, ['owner-protocol-error']),
      contract('internal-error', AgentCodes.INTERNAL, OWNER_CLOSE_FAILED, [
        'effect:session-lifecycle',
      ]),
    ],
    // The lifecycle effect happens at most once: a repeated attach finds the
    // workspace attached to the same owner and closes nothing.
    retry: Object.freeze({
      ...SAFE,
      evidence:
        'agent-standalone-test.js: standalone to attached, with manage-session (the repeated attach)',
    }),
  }),
  define({
    name: 'session.close',
    status: 'implemented',
    owner: 'AG-10.1 #29',
    summary:
      'Closes a standalone session that this workspace binding opened, and releases its output lease. A repeated call gives the same answer. The session of a development server or a build belongs to its host and is never closed.',
    requires: { grant: 'manage-session', binding: 'none', revision: 'none' },
    effects: [
      { kind: 'session-lifecycle', detail: 'closes-session' },
      { kind: 'session-lifecycle', detail: 'releases-output-lease' },
    ],
    input: obj({ sessionId: { type: 'string', format: 'uuid' } }),
    output: obj({
      sessionId: { type: 'string', format: 'uuid' },
      closed: constant(true),
    }),
    errors: [
      contract('denied-access', AgentCodes.ACCESS_DENIED, ['host-session']),
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'unknown-session',
      ]),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'binding',
      ]),
      contract('internal-error', AgentCodes.INTERNAL, OWNER_CLOSE_FAILED, [
        'effect:session-lifecycle',
      ]),
    ],
    retry: Object.freeze({
      ...SAFE,
      evidence:
        'agent-long-session-test.js: session.close, repeated, gives the same answer',
    }),
  }),
  sessionEntry({
    name: 'session.apply-changes',
    status: 'planned',
    owner: 'AG-10.1 #29',
    summary:
      'Declares changes already on disk and advances the revision. Writes nothing; it needs mutate-sources because it advances the revision and revokes tickets.',
    requires: {
      grant: 'mutate-sources',
      binding: 'session',
      revision: 'current',
    },
    effects: [
      { kind: 'reads-sources' },
      { kind: 'session-state', detail: 'advances-revision' },
      { kind: 'session-state', detail: 'revokes-publication-tickets' },
    ],
    input: obj({
      baseRevision: REVISION_INPUT,
      mode: enumOf(['full-discovery', 'verified-explicit']),
      changed: SCOPE,
      added: SCOPE,
      removed: SCOPE,
      renamed: arr(
        obj({
          from: { type: 'string', format: 'project-relative-path' },
          to: { type: 'string', format: 'project-relative-path' },
        }),
        512,
      ),
    }),
    output: obj({ revision: REVISION_OUTPUT }),
    errors: [
      contract('stale-revision', Codes.STALE_REVISION, ['revision-mismatch']),
      contract('invalid-input', AgentCodes.INVALID_REQUEST, [
        'path-outside-root',
      ]),
    ],
    retry: NEVER,
  }),
  define({
    name: 'audit.plan',
    status: 'implemented',
    owner: 'AG-11.1 #30',
    summary:
      'Observes candidate configuration files and unverified advertised owners without connecting or loading config. Empty findings prove no absence. Lists the coverage audit operations with their registry contracts, and reports unconfigured and unsupported selections. Dispatches none of them.',
    requires: { grant: 'consult', binding: 'none', revision: 'none' },
    effects: [
      { kind: 'reads-sources' },
      { kind: 'reads-owner-descriptors' },
      { kind: 'reads-registry' },
      { kind: 'computes' },
    ],
    input: obj(
      { steps: arr(AUDIT_STEP_SELECTOR, AUDIT_PLAN_MAX_SELECTIONS) },
      [],
    ),
    output: obj({
      discovery: obj({
        'config-files': obj({
          ...DISCOVER_OUTPUT.properties['config-files'].properties,
          absenceProvesNoConfig: constant(false),
        }),
        owners: DISCOVER_OUTPUT.properties.owners,
      }),
      steps: arr(
        obj({
          operation: enumOf(AUDIT_STEPS),
          selection: enumOf(['selected', 'unconfigured']),
          grant: enumOf(GRANTS),
          effects: arr(
            obj(
              {
                kind: enumOf(EFFECT_KINDS),
                detail: enumOf(Object.values(EFFECT_DETAILS).flat()),
                grant: enumOf(GRANTS),
              },
              ['kind'],
            ),
            EFFECT_KINDS.length,
          ),
          preconditions: arr(
            enumOf(Object.keys(PRECONDITIONS)),
            Object.keys(PRECONDITIONS).length,
          ),
        }),
        AUDIT_STEPS.length,
      ),
      unsupportedSteps: arr(AUDIT_STEP_SELECTOR, AUDIT_PLAN_MAX_SELECTIONS),
    }),
    errors: [
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'binding',
      ]),
    ],
    retry: SAFE,
  }),
  ...AUDIT_OPERATIONS,
  define({
    name: 'install.plan',
    status: 'implemented',
    owner: 'AG-11.1 #30',
    summary:
      'Inspects a project configured for the qualified Vite build and plans creation of its missing host config. Returns installation input identity, planned writes and the declared build script, or an explicit configuration gap. Loads no modules and writes nothing.',
    requires: { grant: 'consult', binding: 'none', revision: 'none' },
    effects: [{ kind: 'reads-sources' }, { kind: 'computes' }],
    input: obj({
      host: enumOf(['vite', 'rsbuild', 'next-webpack', 'next-turbopack']),
      mode: enumOf(['dev', 'build']),
    }),
    output: obj({
      plan: oneOf(
        obj({
          state: constant('ready'),
          ...INSTALL_PLAN_IDENTITY,
          plannedWrites: arr(constant('vite.config.mjs'), 1),
          stagingFile: { type: 'string', format: 'project-relative-path' },
          buildScript: constant('build'),
        }),
        obj({
          state: constant('integrated'),
          ...INSTALL_PLAN_IDENTITY,
          plannedWrites: arr(constant('vite.config.mjs'), 0),
          stagingFile: constant(null),
          buildScript: constant('build'),
        }),
        obj({
          state: constant('unconfigured'),
          reason: enumOf([
            'build-script-unconfigured',
            'lockfile-unconfigured',
            'dependencies-unconfigured',
            'definition-unconfigured',
            'source-root-unconfigured',
          ]),
        }),
      ),
    }),
    errors: [
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'binding',
        'host-unqualified',
        'existing-host-config',
        'anchoring-unavailable',
      ]),
      contract('internal-error', AgentCodes.INTERNAL, INSTALL_IO_FAILURES),
    ],
    retry: SAFE,
  }),
  define({
    name: 'install.apply',
    status: 'implemented',
    owner: 'AG-11.1 #30',
    summary:
      'Rechecks the installation inputs, then creates the missing Vite configuration inside the declared scope without replacing an existing file. Returns a receipt distinct from build verification.',
    requires: { grant: 'mutate-sources', binding: 'none', revision: 'none' },
    effects: [
      { kind: 'reads-sources' },
      { kind: 'computes' },
      { kind: 'writes-sources' },
    ],
    input: obj({
      ...INSTALL_PLAN_IDENTITY,
      scope: SCOPE,
    }),
    output: obj({
      state: enumOf(['applied', 'already-integrated']),
      receipt: obj({
        written: arr(constant('vite.config.mjs'), 1),
        sha256: { type: 'string', format: 'sha256' },
        planDigest: { type: 'string', format: 'sha256' },
      }),
    }),
    errors: [
      contract('stale-revision', Codes.STALE_REVISION, ['plan-stale']),
      contract(
        'constraint-violation',
        AgentCodes.ACCESS_DENIED,
        ['out-of-scope', 'staging-occupied', 'staging-changed'],
        ['effect:writes-sources'],
      ),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'binding',
        'anchoring-unavailable',
      ]),
      contract(
        'internal-error',
        AgentCodes.INTERNAL,
        [
          ...INSTALL_IO_FAILURES,
          'project-read-only',
          'storage-full',
          'hard-links-unavailable',
        ],
        ['effect:writes-sources'],
      ),
    ],
    retry: NEVER,
  }),
  sessionEntry({
    name: 'migration.plan',
    status: 'implemented',
    owner: 'AG-11.1 #30',
    summary:
      'Checks a migration batch that the caller wrote as an isolated candidate: edits by position on the validated current revision, and gaps, each with a short reason. Keeps a plan, under an opaque id and a digest, only when the result is valid. Refuses a version pair that the package does not declare. Writes no source and publishes nothing.',
    requires: { grant: 'simulate', binding: 'session', revision: 'current' },
    preconditions: [
      { id: 'revision-validated', outcome: 'invalid-input' },
      { id: 'design-system-current', outcome: 'constraint-violation' },
    ],
    effects: [
      { kind: 'computes' },
      { kind: 'reads-sources' },
      ...EFFECT_DETAILS['candidate-state'].map(candidateEffect),
    ],
    input: obj({
      rev: REVISION_INPUT,
      fromVersion: str(64, { minLength: 1 }),
      toVersion: str(64, { minLength: 1 }),
      scope: MIGRATION_SCOPE,
      changes: arr(
        obj({
          path: candidatePath,
          expectedSha256: { type: 'string', format: 'sha256' },
          edits: arr(
            obj({ start: int(0), end: int(0), text: str(262144) }),
            512,
          ),
        }),
        MAX_SOURCE_FILES,
      ),
      gaps: arr(
        obj({
          path: str(512, { minLength: 1 }),
          declaration: str(256, { minLength: 1 }),
          reason: str(256, { minLength: 1 }),
        }),
        MAX_SOURCE_FILES,
      ),
    }),
    output: obj({
      state: enumOf(['checked', 'no-edits', 'refused']),
      planId: nullable({ type: 'string', format: 'uuid' }),
      planDigest: nullable({ type: 'string', format: 'sha256' }),
      baseRevision: REVISION_OUTPUT,
      fromVersion: str(64),
      toVersion: str(64),
      files: arr(
        obj({
          path: str(512),
          before: { type: 'string', format: 'sha256' },
          after: { type: 'string', format: 'sha256' },
        }),
        MAX_SOURCE_FILES,
      ),
      gaps: obj({ total: int(0), entries: arr(RECORD, MAX_SOURCE_FILES) }),
      verdict: nullable(obj({ ok: bool, complete: bool })),
      diagnostics: obj({ total: int(0), entries: arr(RECORD, 8) }),
      next: arr(obj({ step: str(64) }), 4),
    }),
    cancellation: 'in-flight',
    errors: [
      ...REVISION_IDENTITY_ERRORS,
      NOT_VALIDATED,
      DESIGN_SYSTEM_UNAVAILABLE,
      ...CHECKED_RECORD,
      DEFINITION_SOURCE,
      INVALID_EDITS,
      contract('invalid-input', AgentCodes.INVALID_REQUEST, ['invalid-batch']),
      contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
        'out-of-scope',
        'uncovered-source',
        'unresolved-source',
      ]),
      contract('unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED, [
        'version-pair',
      ]),
    ],
    retry: { idempotent: false, policy: 'safe' },
  }),
  // The plan holds the validated revision that it was made on, so this has no
  // precondition of its own: any other revision is `plan-stale`.
  define({
    name: 'migration.apply',
    status: 'implemented',
    owner: 'AG-11.1 #30',
    summary:
      'Writes the checked edits of a plan that migration.plan kept, once, on current files inside the declared scope and the source roots. The development server then validates the new revision and publishes it as for any saved source. Returns the files, the revision, its verdict and the publication. A repeated request returns the same receipt and writes nothing.',
    requires: { grant: 'mutate-sources', binding: 'session', revision: 'none' },
    effects: [
      { kind: 'reads-sources' },
      { kind: 'writes-sources' },
      { kind: 'session-state', detail: 'advances-revision' },
      { kind: 'session-state', detail: 'revokes-publication-tickets' },
    ],
    input: obj({
      planId: { type: 'string', format: 'uuid' },
      planDigest: { type: 'string', format: 'sha256' },
      scope: MIGRATION_SCOPE,
    }),
    output: obj({
      planId: { type: 'string', format: 'uuid' },
      ...sourceReceipt(MAX_SOURCE_FILES),
    }),
    errors: [
      ...SOURCE_APPLY_ERRORS,
      EDIT_SCOPE,
      // Only a batch has several files, so only it can stop between two.
      contract('constraint-violation', AgentCodes.CANDIDATE_REJECTED, [
        'interrupted',
      ]),
      contract('invalid-input', AgentCodes.INVALID_REQUEST, ['unknown-plan']),
      contract('stale-revision', Codes.STALE_REVISION, ['plan-stale']),
    ],
    retry: {
      idempotent: true,
      policy: 'safe',
      evidence:
        'migration-operation-test.js: a repeated request returns the same receipt and writes nothing',
    },
  }),
  sessionEntry({
    name: 'measurement.collect',
    status: 'implemented',
    owner: 'AG-11.1 #30',
    summary:
      'Collects what the owner already recorded about a revision: compiler time, time of the declared checks, sizes of the last publication, diagnostics and gaps of the last migration plan. Each value has its unit, source and revision, or a reason why it is unmeasured. Verdicts of checks.run are in a separate field. Runs nothing and estimates nothing.',
    requires: { grant: 'consult', binding: 'session', revision: 'current' },
    effects: [{ kind: 'reads-registry' }, { kind: 'computes' }],
    input: obj({
      rev: REVISION_INPUT,
      metrics: arr(enumOf(MEASUREMENT_METRICS), MEASUREMENT_METRICS.length),
    }),
    output: obj({
      measurements: arr(
        obj({
          metric: enumOf(MEASUREMENT_METRICS),
          name: enumOf([
            'analysis',
            'to-diagnostics',
            'to-publication',
            'declared-checks',
            'css',
            'js',
            'types',
            'metadata',
            'errors',
            'warnings',
            'declarations',
            'files',
          ]),
          unit: enumOf(['us', 'bytes', 'count']),
          status: MEASUREMENT_STATUS,
          value: nullable(int(0)),
          reason: nullable(enumOf(UNMEASURED_REASONS)),
          source: enumOf([
            'session-clock',
            'checks.run',
            'last-publication',
            'validation',
            'migration.plan',
          ]),
          revision: REVISION_OUTPUT,
          generationId: nullable(int(1)),
        }),
        12,
      ),
      application: obj({
        status: MEASUREMENT_STATUS,
        reason: nullable(enumOf(UNMEASURED_REASONS)),
        source: constant('checks.run'),
        revision: REVISION_OUTPUT,
        checks: arr(
          obj({
            checkId: str(64),
            kind: enumOf(CHECK_KINDS),
            verdict: nullable(enumOf(['pass', 'fail'])),
            reason: nullable(enumOf(CHECK_REASONS)),
            generationId: nullable(int(1)),
          }),
          64,
        ),
      }),
    }),
    errors: [...REVISION_IDENTITY_ERRORS],
    retry: SAFE,
  }),
];

// ---------------------------------------------------------- the frame -----

const REFERENCE_TARGETS = [
  'candidate.read',
  'check',
  'describe',
  'query',
  'query.usages',
  'context',
  'impact',
  'css.capabilities',
  'audit.compute',
  'diagnostics.candidates',
  'diagnostics.affected',
  'records.read',
  'repair.propose',
  'extend.result',
  'protocol.operations',
  // AG-02.1 §3.10: `session.open` refers an attachable owner's agent to it.
  'session.attach',
];

/**
 * A reference is a request to an implemented operation: each branch carries
 * that operation's own input schema, so a continuation can hold every
 * selector of its originating request (R2), and is bounded by it.
 */
const REFERENCE = oneOf(
  ...REFERENCE_TARGETS.map((name) =>
    obj({
      operation: constant(name),
      view: enumOf(VIEWS),
      input: referenceInput(name),
    }),
  ),
);

function referenceInput(name) {
  const { input, reference } = ENTRIES.find((entry) => entry.name === name);
  return reference ?? input;
}

/**
 * The envelope as an output schema. Every frame component is bounded here;
 * list records (`record`) and chunks (`chunk`) are accounted for by the
 * packer against the record ceiling and the response budget instead.
 */
export function envelopeSchema(resultSchema, operationNames) {
  return obj(
    {
      protocol: constant(AGENT_PROTOCOL),
      protocolVersion: constant(AGENT_PROTOCOL_VERSION),
      operation: enumOf(operationNames),
      requestId: { type: 'string', format: 'request-id' },
      outcome: enumOf(OUTCOMES),
      identities: IDENTITIES_OUTPUT,
      result: nullable(resultSchema),
      diagnostics: arr({ type: 'object', format: 'record' }, 256),
      diagnosticsTotal: int(0),
      diagnosticsTruncated: bool,
      failure: nullable(
        obj({
          stage: enumOf(STAGES),
          reason: str(BOUNDS.reason),
          precondition: nullable(enumOf(Object.keys(PRECONDITIONS))),
          capability: nullable(str(BOUNDS.capability)),
          retry: enumOf(RETRY_HINTS),
        }),
      ),
      // At most three continuations (`check` at offset 0: its own page, the
      // affected list, a candidate domain) and one read per withheld record,
      // of which a response holds at most two (one per list, R3).
      references: arr(REFERENCE, 5),
      view: enumOf(VIEWS),
      page: nullable(
        obj({
          offset: int(0),
          limit: int(0),
          returned: int(0),
          nextOffset: nullable(int(0)),
          total: int(0),
          truncated: bool,
        }),
      ),
      withheld: arr(WITHHELD, 2),
      limits: obj({
        maxResponseBytes: int(1),
        responseBytes: int(0),
        floor: int(1),
        frameMax: int(1),
      }),
    },
    [
      'protocol',
      'protocolVersion',
      'outcome',
      'identities',
      'result',
      'diagnostics',
      'diagnosticsTotal',
      'diagnosticsTruncated',
      'failure',
      'references',
      'view',
      'page',
      'withheld',
      'limits',
    ],
  );
}

// ------------------------------------------------------- load checks ------

function refuse(name, message) {
  throw new TypeError(`pandamstyle agent registry: ${name}: ${message}`);
}

const ENTRY_KEYS = [
  'name',
  'status',
  'owner',
  'summary',
  'requires',
  'preconditions',
  'effects',
  'input',
  'output',
  'errors',
  'views',
  'pagination',
  'cancellation',
  'retry',
];

// Reference schemas may remove alternatives inside closed objects and arrays.
// All other constraints must be identical to those of the target input.
function referenceSubset(reference, input) {
  if (input.oneOf !== undefined) {
    return (reference.oneOf ?? [reference]).every((branch) =>
      input.oneOf.some((candidate) => referenceSubset(branch, candidate)),
    );
  }
  const { items, properties, ...bounds } = reference;
  const {
    items: inputItems,
    properties: inputProperties,
    ...inputBounds
  } = input;
  if (canonicalJson(bounds) !== canonicalJson(inputBounds)) return false;
  if (
    (items === undefined) !== (inputItems === undefined) ||
    (items !== undefined && !referenceSubset(items, inputItems))
  )
    return false;
  if (properties === undefined) return inputProperties === undefined;
  return (
    inputProperties !== undefined &&
    Object.keys(properties).length === Object.keys(inputProperties).length &&
    Object.entries(properties).every(
      ([name, schema]) =>
        Object.hasOwn(inputProperties, name) &&
        referenceSubset(schema, inputProperties[name]),
    )
  );
}

/** `grant`: the one other grant a conditional effect needs (rule 3). */
const EFFECT_KEYS = Object.freeze(['kind', 'detail', 'grant']);

function effectKey(effect) {
  return effect.detail == null
    ? effect.kind
    : `${effect.kind}:${effect.detail}`;
}

function sameContract(declared, required) {
  return (
    declared.outcome === required.outcome &&
    declared.code === required.code &&
    required.reasons.every((reason) => declared.reasons.includes(reason))
  );
}

function checkEntry(entry, handlers) {
  const name = typeof entry?.name === 'string' ? entry.name : '<unnamed>';
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.includes(key) && key !== 'reference')
      refuse(name, `field ${key} is closed`);
  }
  for (const key of ENTRY_KEYS) {
    if (!(key in entry)) refuse(name, `field ${key} is required`);
  }
  if (!/^[a-z]+(?:[.-][a-z]+)*$/.test(entry.name) || entry.name.length > 64)
    refuse(name, 'name must be kebab/dot case');
  if (!['implemented', 'planned'].includes(entry.status))
    refuse(name, 'status is closed');
  if (typeof entry.owner !== 'string' || entry.owner.length > BOUNDS.owner)
    refuse(name, 'owner must name the delivering issue');
  if (
    typeof entry.summary !== 'string' ||
    entry.summary.length > BOUNDS.summary
  )
    refuse(name, 'summary must be a bounded string');

  // Rule 2: implemented exactly when a handler exists.
  const hasHandler = Object.hasOwn(handlers, entry.name);
  if ((entry.status === 'implemented') !== hasHandler)
    refuse(name, 'status implemented holds exactly when a handler exists');

  // Rule 1: closed requirement, effect, outcome and precondition sets.
  const { grant, binding, revision } = entry.requires ?? {};
  if (
    Object.keys(entry.requires ?? {})
      .sort()
      .join() !== 'binding,grant,revision'
  )
    refuse(name, 'requires is { grant, binding, revision }');
  if (grant !== null && !GRANTS.includes(grant))
    refuse(name, 'grant is closed');
  if (!['none', 'session'].includes(binding)) refuse(name, 'binding is closed');
  if (!['none', 'current'].includes(revision))
    refuse(name, 'revision is closed');
  if (revision === 'current' && binding !== 'session')
    refuse(name, 'a revision needs a session binding');

  if (!Array.isArray(entry.effects) || entry.effects.length === 0)
    refuse(name, 'effects must be non-empty');
  for (const effect of entry.effects) {
    if (!EFFECT_KINDS.includes(effect?.kind))
      refuse(name, 'effect kind is closed');
    for (const key of Object.keys(effect)) {
      if (!EFFECT_KEYS.includes(key))
        refuse(name, `effect field ${key} is closed`);
    }
    const details = own(EFFECT_DETAILS, effect.kind);
    if (
      details == null ? effect.detail != null : !details.includes(effect.detail)
    )
      refuse(name, `effect ${effect.kind} detail is closed`);
    // Rule 3: one grant, one effect class. An effect that names a grant of
    // its own is conditional: it happens only under a capability that holds
    // that grant too, and the binding refuses the request without it.
    if (
      effect.grant !== undefined &&
      (!GRANTS.includes(effect.grant) || effect.grant === grant)
    )
      refuse(name, `effect ${effectKey(effect)} grant is closed`);
    const effectGrant = effect.grant ?? grant;
    if (!own(GRANT_EFFECTS, effectGrant ?? 'none').includes(effectKey(effect)))
      refuse(
        name,
        `effect ${effectKey(effect)} is outside grant ${effectGrant}`,
      );
  }
  if (!Array.isArray(entry.preconditions))
    refuse(name, 'preconditions is a list');
  for (const precondition of entry.preconditions) {
    if (own(PRECONDITIONS, precondition?.id) == null)
      refuse(name, 'precondition id is closed');
    if (own(PRECONDITIONS, precondition.id) !== precondition.outcome)
      refuse(name, `precondition ${precondition.id} has a fixed outcome`);
  }

  // Rule 4: schemas compile; the input is a closed object that binds the
  // revision where the operation needs one.
  compileSchema(entry.input, 'input', [name, 'input']);
  compileSchema(entry.output, 'output', [name, 'output']);
  if (Object.hasOwn(entry, 'reference')) {
    compileSchema(entry.reference, 'input', [name, 'reference']);
    if (!referenceSubset(entry.reference, entry.input))
      refuse(name, 'reference must be a subset of input');
  }
  if (entry.input.type !== 'object') refuse(name, 'input must be an object');
  if (entry.output.type !== 'object') refuse(name, 'output must be an object');
  const inputFields = Object.keys(entry.input.properties ?? {});
  // The one documented exception: the binding is the subject of the request.
  const bindingSubject = binding === 'session' && revision === 'none';
  if (
    inputFields.length === 0 &&
    !(bindingSubject && entry.name === 'session.status')
  )
    refuse(name, 'input must declare the fields the operation reads');
  if (revision === 'current') {
    const rev =
      entry.input.properties.rev ?? entry.input.properties.baseRevision;
    const field = entry.input.properties.rev != null ? 'rev' : 'baseRevision';
    if (rev == null || !(entry.input.required ?? []).includes(field))
      refuse(name, 'input must bind the revision');
  }
  if (entry.pagination != null) {
    if (
      entry.pagination.kind !== 'offset' ||
      !['revision', 'registry', 'candidate'].includes(entry.pagination.boundTo)
    )
      refuse(name, 'pagination is closed');
    if (entry.input.properties.page == null)
      refuse(name, 'a paginated input declares page');
  }

  // Rule 5: universal contracts, and a specific one per precondition and per
  // write, execution or lifecycle effect.
  if (!Array.isArray(entry.errors)) refuse(name, 'errors is a list');
  for (const error of entry.errors) {
    if (!OUTCOMES.includes(error?.outcome) || error.outcome === 'success')
      refuse(name, 'error outcome is closed');
    if (
      error.code === null
        ? !['constraint-violation', 'internal-error'].includes(error.outcome)
        : !KNOWN_CODES.has(error.code)
    )
      refuse(name, 'error code is closed');
    if (
      !Array.isArray(error.reasons) ||
      error.reasons.length === 0 ||
      !error.reasons.every(
        (reason) =>
          typeof reason === 'string' && /^[a-z]+(?:-[a-z]+)*$/.test(reason),
      )
    )
      refuse(name, 'error reasons are closed ids');
  }
  for (const required of universalErrors(entry)) {
    if (!entry.errors.some((declared) => sameContract(declared, required)))
      refuse(
        name,
        `universal contract ${required.outcome}/${required.code} is missing`,
      );
  }
  const covered = new Set(entry.errors.flatMap((error) => error.covers ?? []));
  for (const precondition of entry.preconditions) {
    if (!covered.has(`precondition:${precondition.id}`))
      refuse(name, `precondition ${precondition.id} has no error contract`);
  }
  for (const effect of entry.effects) {
    if (
      CONTRACTED_EFFECTS.includes(effect.kind) &&
      !covered.has(`effect:${effect.kind}`)
    )
      refuse(name, `effect ${effect.kind} has no error contract`);
  }

  // Rule 6: retry agrees with the effects.
  const { idempotent, policy, evidence } = entry.retry ?? {};
  if (
    typeof idempotent !== 'boolean' ||
    !['safe', 'after-refresh', 'never'].includes(policy)
  )
    refuse(name, 'retry is { idempotent, policy }');
  const unsafe = entry.effects.some(
    (effect) =>
      UNSAFE_RETRY_EFFECTS.includes(effect.kind) ||
      UNSAFE_RETRY_EFFECTS.includes(effectKey(effect)),
  );
  if (
    unsafe &&
    (idempotent || policy !== 'never') &&
    typeof evidence !== 'string'
  )
    refuse(
      name,
      'a write, execution, lifecycle or revision effect is never retried',
    );

  // Rule 7: one grant, so no field can select between consultation and
  // mutation. A grant list would be a second effect class.
  if (Array.isArray(grant)) refuse(name, 'exactly one grant');

  if (
    !Array.isArray(entry.views) ||
    entry.views.length === 0 ||
    !entry.views.every((view) => VIEWS.includes(view))
  )
    refuse(name, 'views are closed');
  if (!['none', 'before-start', 'in-flight'].includes(entry.cancellation))
    refuse(name, 'cancellation is closed');
}

function deepFreeze(value) {
  if (value != null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Builds a registry, refusing any entry that breaks a load-time rule. The
 * response limits are derived from the output schemas: `frameMax` bounds every
 * frame, and `floor` adds one record at the record ceiling.
 */
export function createRegistry(entries = ENTRIES, handlers = HANDLERS) {
  const names = new Set();
  for (const entry of entries) {
    checkEntry(entry, handlers);
    if (names.has(entry.name)) refuse(entry.name, 'duplicate name');
    // The output of `audit.plan` has the names of AUDIT_OPERATIONS only.
    if (isAuditStep(entry) && !AUDIT_STEPS.includes(entry.name))
      refuse(entry.name, 'an audit step belongs to AUDIT_OPERATIONS');
    names.add(entry.name);
  }
  for (const handlerName of Object.keys(handlers)) {
    if (!names.has(handlerName))
      refuse(handlerName, 'a handler exists for no registered entry');
  }
  for (const name of WORKSPACE_OPERATIONS) {
    const entry = entries.find((candidate) => candidate.name === name);
    if (entry == null || entry.requires.binding !== 'none')
      refuse(name, 'a workspace operation is a registered unbound entry');
  }
  const operationNames = [...names];
  const frame = Math.max(
    maxJsonBytes(
      envelopeSchema(
        {
          type: 'object',
          properties: {},
          required: [],
          additionalProperties: false,
        },
        operationNames,
      ),
    ),
    ...entries
      .filter((entry) => entry.status === 'implemented')
      .map((entry) =>
        maxJsonBytes(envelopeSchema(entry.output, operationNames)),
      ),
  );
  const views = Object.create(null);
  for (const view of VIEWS) {
    const defaults = own(VIEW_DEFAULTS, view);
    // One failure record may sit in the frame (§3.10): it is bounded by the
    // record ceiling through the `classify()` fail-safe.
    const frameMax = frame + defaults.recordCeiling;
    views[view] = {
      ...defaults,
      frameMax,
      floor: frameMax + defaults.recordCeiling,
    };
  }
  for (const view of VIEWS) {
    if (views[view].maxResponseBytes < views[view].floor)
      refuse('limits', `the ${view} ceiling is below its floor`);
    // Descriptions are compiler constants: each one fits its view's record
    // ceiling, so `protocol.operations` never withholds one.
    for (const entry of entries) {
      if (
        recordInfo(describeOperation(entry, view, 'available')).bytes >
        views[view].recordCeiling
      )
        refuse(
          entry.name,
          `its ${view} description exceeds the record ceiling`,
        );
    }
  }
  return deepFreeze({
    entries: entries.map((entry) => entry),
    byName: ownIndex(entries, (entry) => entry.name),
    names: operationNames,
    handlers,
    views,
    request: { ...DEFAULT_REQUEST_LIMITS },
  });
}

export const REGISTRY = createRegistry();

export { ENTRIES as REGISTRY_ENTRIES, VIEW_DEFAULTS };
