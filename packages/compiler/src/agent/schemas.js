/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-01.1 shared schema fragments. Every string carries its source bound
 * (§3.10): identities are bounded where they enter (`createAgentBinding`, the
 * `systemId` guard), and lengths are JSON-serialized UTF-8 bytes (`schema.js`).
 */

export const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/** Serialized bounds of the identities that reach a response frame. */
export const BOUNDS = Object.freeze({
  projectId: 1024,
  rootDir: 4096,
  outDir: 4096,
  // 128 raw UTF-8 bytes (the definition guard), escaped at most six-fold.
  systemId: 768,
  requestSessionId: 64,
  category: 256,
  auditPath: 4352,
  code: 64,
  reason: 64,
  operationName: 64,
  summary: 512,
  capability: 96,
  owner: 64,
});

export const RECORD_LISTS = Object.freeze([
  'diagnostics',
  'diagnostic-comparison',
  'candidates',
  'affected',
  'bootstrap',
  'operations',
  'audit-entries',
  'entities',
  'matches',
  'usages',
  'context',
  'context-changes',
  'usage-sites',
  'shared-definition-impact',
  'css-capabilities',
  'repairs',
  'vocabulary-changes',
]);

/** The hosts that can own a session behind a bridge (AG-02.1). */
export const HOSTS = Object.freeze([
  'vite',
  'rsbuild',
  'next-webpack',
  'next-turbopack',
  'test',
]);

/** The most files that one source transaction, and its receipt, can hold. */
export const MAX_SOURCE_FILES = 32;

export const VIEWS = Object.freeze(['compact', 'detail']);

/** What a development host lost, or refused to serve (AG-13.2). */
export const HOST_FAILURE_REASONS = Object.freeze([
  'refresh-failed',
  'resync-failed',
  'host-compilation',
  'mixed-host-revisions',
  'superseded-host-compilation',
  'publication',
  'reload-transport',
]);

export const str = (maxLength, extra = {}) => ({
  type: 'string',
  maxLength,
  ...extra,
});
export const int = (minimum, maximum = MAX_SAFE) => ({
  type: 'integer',
  minimum,
  maximum,
});
export const bool = Object.freeze({ type: 'boolean' });
export const constant = (value) => ({ const: value });
export const enumOf = (values) => ({ type: 'string', enum: [...values] });
export const arr = (items, maxItems) => ({ type: 'array', items, maxItems });
export const obj = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
export const nullable = (schema) => ({
  ...schema,
  type: [schema.type, 'null'],
});
export const oneOf = (...branches) => ({ oneOf: branches });
export const RECORD = Object.freeze({ type: 'object', format: 'record' });

export const REVISION_INPUT = obj({
  projectId: str(BOUNDS.projectId),
  sessionId: str(BOUNDS.requestSessionId),
  revisionId: int(1),
});

export const REVISION_OUTPUT = obj({
  projectId: str(BOUNDS.projectId),
  sessionId: { type: 'string', format: 'uuid' },
  revisionId: int(1),
});

export const DESIGN_SYSTEM_OUTPUT = obj({
  systemId: str(BOUNDS.systemId),
  registryDigest: nullable({ type: 'string', format: 'hex-digest' }),
});

/**
 * The envelope's `identities`: each key absent when unknown (§3.5). Shared by
 * the envelope and by the owner bridge's `ready` frame (AG-02.1 §3.5), whose
 * ceiling is derived from it.
 */
export const IDENTITIES_OUTPUT = obj(
  {
    projectId: str(BOUNDS.projectId),
    sessionId: { type: 'string', format: 'uuid' },
    revision: REVISION_OUTPUT,
    designSystem: DESIGN_SYSTEM_OUTPUT,
    discovery: obj({
      schemaVersion: constant(1),
      digest: { type: 'string', format: 'hex-digest' },
    }),
    lastValidDesignSystem: obj({
      systemId: str(BOUNDS.systemId),
      registryDigest: nullable({ type: 'string', format: 'hex-digest' }),
      derivedFromRevision: REVISION_OUTPUT,
    }),
  },
  [],
);

export const PAGE_INPUT = obj(
  {
    offset: int(0),
    limit: int(1, 256),
  },
  ['offset', 'limit'],
);

export const CHUNK_PAGE_INPUT = obj({
  offset: int(0),
  limit: int(1, 262144),
});

/**
 * Selects a candidate domain without depending on any other list or on an
 * unbounded key (BV-1). `category-index` addresses the revision's sorted
 * enumeration of public token categories, so every category, whatever its
 * length, is reachable whether or not a diagnostic names it.
 */
const CATEGORY_INDEX = obj({
  kind: constant('category-index'),
  index: int(0),
});
const CATEGORY_NAME = obj({
  kind: constant('category'),
  category: str(BOUNDS.category, { minLength: 1 }),
});
export const CANDIDATE_DOMAIN = oneOf(
  CATEGORY_INDEX,
  CATEGORY_NAME,
  obj(
    {
      kind: constant('from-diagnostic'),
      index: int(0),
      list: enumOf(['expected', 'fix']),
      fix: constant(0),
    },
    ['kind', 'index'],
  ),
);

const addressPart = str(256, { minLength: 1 });
const DEFINITION_ADDRESSES = [
  obj({ token: addressPart }),
  obj({ recipe: addressPart }),
  obj({ recipe: addressPart, slot: addressPart }),
  obj({ recipe: addressPart, variant: addressPart }),
  obj({ recipe: addressPart, variant: addressPart, value: addressPart }),
  obj({ theme: addressPart }),
  obj({ condition: addressPart }),
];
const ENTITY_INDEX = obj({ kind: constant('index'), index: int(0) });
export const ENTITY_SELECTOR = oneOf(
  ENTITY_INDEX,
  obj({
    kind: constant('address'),
    address: oneOf(
      obj({ system: constant(true) }),
      ...DEFINITION_ADDRESSES,
      obj({ pattern: addressPart }),
      obj({ property: addressPart }),
    ),
  }),
);

const extensionText = str(1024, { minLength: 1 });
export const EXTENSION_DIGEST = { type: 'string', format: 'sha256' };
export const EXTENSION_REQUEST = obj({
  intent: extensionText,
  missingConcept: extensionText,
  affectedUsages: arr({ type: 'string', format: 'project-relative-path' }, 8),
  alternatives: arr(extensionText, 8),
  gapType: enumOf(['missing-vocabulary', 'ambiguous', 'incompatible']),
  proposal: nullable(
    obj({
      target: oneOf(...DEFINITION_ADDRESSES, obj({ pattern: addressPart })),
      summary: extensionText,
    }),
  ),
  expectedVerification: arr(extensionText, 8),
});

export const EXTENSION_REVIEW_REASON = nullable(extensionText);
export const EXTENSION_UNRESOLVED = obj({
  status: constant('unresolved'),
  reason: enumOf([
    'ambiguous',
    'incompatible',
    'incomplete-evidence',
    'target-already-declared',
    'parent-unavailable',
    'compiler-owned-pattern',
    'review-unresolved',
  ]),
  reviewReason: EXTENSION_REVIEW_REASON,
});
/** The public vocabulary only: no name, value or count of a private entry. */
export const EXTENSION_VOCABULARY = nullable(
  obj({
    status: enumOf(['same', 'changed']),
    added: int(0),
    changed: int(0),
    removed: int(0),
  }),
);

export const CONTEXT_SECTIONS = Object.freeze([
  'violation',
  'contract',
  'capability',
  'import',
  'verification',
  'guidance',
  'example',
  'convention',
]);
export const CONTEXT_VIAS = Object.freeze([
  'diagnostic-input',
  'scope',
  'entity-input',
  'parent',
  'always',
  'file-input',
  'file-usage',
  'objective',
  'of-selected',
  'neighbours',
]);
/** What a delta says of an item, and what kind of change caused it. */
export const CONTEXT_CHANGES = Object.freeze([
  'added',
  'updated',
  'invalidated',
  'removed',
]);
export const CONTEXT_EFFECTS = Object.freeze([
  'references',
  'metadata',
  'behaviour',
]);
export const CONTEXT_LEVELS = Object.freeze([
  'summary',
  'contract',
  'examples',
]);
const NONE = obj({ kind: constant('none') });
export const CONTEXT_REFERENCE_ENTITY = oneOf(ENTITY_INDEX, NONE);
export const CONTEXT_ENTITY = oneOf(...ENTITY_SELECTOR.oneOf, NONE);

export const QUERY_SELECTORS = {
  text: str(256, { minLength: 1 }),
  filter: obj(
    {
      kinds: arr(
        enumOf([
          'token',
          'recipe',
          'slot',
          'variant',
          'value',
          'condition',
          'theme',
          'pattern',
        ]),
        8,
      ),
      category: oneOf(CATEGORY_INDEX, CATEGORY_NAME),
      property: obj(
        {
          key: str(128, { minLength: 1 }),
          show: enumOf(['compatible', 'all']),
        },
        ['key'],
      ),
      role: str(64, { minLength: 1 }),
      relatedTo: ENTITY_SELECTOR,
      component: obj(
        { module: addressPart, export: str(128, { minLength: 1 }) },
        ['module'],
      ),
      deprecation: enumOf(['include', 'exclude', 'only']),
      usage: obj(
        {
          state: enumOf(['used', 'unused']),
          file: str(4096, { minLength: 1 }),
        },
        ['state'],
      ),
    },
    [],
  ),
};

const RESOLUTION = enumOf(['known', 'unknown']);
export const USAGE_COVERAGE = obj({ files: int(0), observed: int(0) });
export const USAGE_STATE = enumOf(['used', 'unused', 'unknown']);
export const QUERY_SUMMARY = obj({
  lexicalVersion: int(1),
  terms: arr(QUERY_SELECTORS.text, 16),
  unmatchedTerms: arr(int(0, 15), 16),
  counts: obj({ matches: int(0), suggestions: int(0) }),
  excluded: obj({
    kind: int(0),
    category: int(0),
    incompatible: int(0),
    notApplicable: int(0),
    role: int(0),
    relation: int(0),
    component: int(0),
    deprecated: int(0),
    usage: int(0),
    usageUnknown: int(0),
  }),
  resolution: obj(
    {
      category: RESOLUTION,
      property: RESOLUTION,
      role: RESOLUTION,
      relatedTo: RESOLUTION,
      component: RESOLUTION,
    },
    [],
  ),
  usage: oneOf(
    obj({ state: constant('not-requested') }),
    obj(
      {
        state: constant('observed'),
        coverage: USAGE_COVERAGE,
        file: enumOf(['observed', 'not-observed', 'unknown']),
      },
      ['state', 'coverage'],
    ),
  ),
});

const CONTEXT_ITEM = {
  section: enumOf(CONTEXT_SECTIONS),
  subject: oneOf(
    obj({ diagnostic: int(0) }),
    obj({ entity: int(0) }),
    obj({ step: int(0) }),
    obj({ entity: int(0), example: int(0) }),
    obj({ file: int(0) }),
    obj({ file: int(0), entity: int(0) }),
  ),
  selection: obj({
    class: enumOf(['essential', 'supporting']),
    via: enumOf(CONTEXT_VIAS),
  }),
};

export const RECORD_ADDRESS = oneOf(
  obj({ kind: constant('diagnostic'), index: int(0) }),
  obj({
    kind: constant('candidate'),
    domain: CANDIDATE_DOMAIN,
    index: int(0),
  }),
  obj({ kind: constant('affected'), index: int(0) }),
  obj({ kind: constant('bootstrap'), index: int(0) }),
  obj({ kind: constant('audit-entry'), index: int(0) }),
  obj({ kind: constant('entity'), index: int(0) }),
  obj({ kind: constant('usage'), entity: int(0), index: int(0) }),
  obj({ kind: constant('usage-site'), entityIndex: int(0), index: int(0) }),
  obj({ kind: constant('impact-record'), entityIndex: int(0), index: int(0) }),
  obj({ kind: constant('css-capability'), index: int(0) }),
  obj({ kind: constant('match'), ...QUERY_SELECTORS, index: int(0) }, [
    'kind',
    'index',
  ]),
  obj({ kind: constant('context-item'), ...CONTEXT_ITEM }),
  // One change of a delta. `base` is absent from an added item. A removal
  // holds no item, so it always fits a page and needs no address.
  obj(
    {
      kind: constant('context-change'),
      change: enumOf(CONTEXT_CHANGES.filter((change) => change !== 'removed')),
      effect: enumOf(CONTEXT_EFFECTS),
      index: int(0),
      base: int(0),
      ...CONTEXT_ITEM,
    },
    ['kind', 'change', 'effect', 'index', ...Object.keys(CONTEXT_ITEM)],
  ),
);

export const IMPACT_SCOPE = enumOf([
  'direct-compiler-sites',
  'shared-definition',
]);

export const SEVERITIES = Object.freeze(['error', 'warning', 'info']);

export const WITHHELD = obj(
  {
    address: oneOf(
      ...RECORD_ADDRESS.oneOf,
      obj({
        kind: constant('candidate-record'),
        part: enumOf([
          'diagnostics',
          'modules',
          'artifact',
          'unconsumedChanges',
          'undeclared',
        ]),
        index: int(0),
      }),
    ),
    code: str(BOUNDS.code),
    severity: enumOf(SEVERITIES),
    bytes: int(0),
    sha256: { type: 'string', format: 'sha256' },
  },
  ['address', 'bytes', 'sha256'],
);

export const AGENT_PAGE = obj({
  kind: constant('pandamstyle-agent-page'),
  list: enumOf(RECORD_LISTS),
  offset: int(0),
  records: arr(RECORD, 256),
  total: int(0),
  withheld: arr(WITHHELD, 1),
});

const V1_DESIGN_SYSTEM = obj({
  systemId: nullable(str(BOUNDS.systemId)),
  registryDigest: nullable({ type: 'string', format: 'hex-digest' }),
});

/**
 * The protocol v1 document with its frame fields closed. List items are v1
 * records, unchanged (`record`).
 */
export const V1_DOCUMENT = obj({
  documentKind: constant('pandamstyle-diagnostics-result'),
  schemaVersion: constant(1),
  revision: REVISION_OUTPUT,
  designSystem: V1_DESIGN_SYSTEM,
  abiVersion: constant(1),
  ok: bool,
  completeness: obj({
    status: enumOf(['complete', 'partial', 'unknown']),
    scope: constant('declared-project'),
    discovery: enumOf(['full-discovery', 'watcher', 'verified-explicit']),
    evidence: enumOf([
      'filesystem-scan',
      'watcher-journal',
      'host-reported-set',
    ]),
    resyncRequired: bool,
  }),
  diagnostics: arr(RECORD, 256),
  diagnosticsTotal: int(0),
  diagnosticsTruncated: bool,
  affected: obj({
    entries: arr(RECORD, 64),
    total: int(0),
    truncated: bool,
  }),
  generation: obj({
    published: bool,
    generationId: nullable(int(0)),
    artifactRevision: nullable(REVISION_OUTPUT),
    artifactDigest: nullable({ type: 'string', format: 'hex-digest' }),
    associationRevision: nullable(REVISION_OUTPUT),
  }),
  milestones: obj({
    diagnosticsReady: bool,
    generationReady: bool,
    generationCommitted: bool,
    auditReportReady: bool,
  }),
  audit: obj({
    requested: bool,
    materialized: bool,
    document: nullable(str(BOUNDS.auditPath)),
  }),
  incremental: obj({
    fullFallback: bool,
    reason: nullable(str(BOUNDS.reason)),
  }),
});

// ------------------------------------------------------- AG-01.2 audit ----

export const AUDIT_STAGES = Object.freeze([
  'none',
  'closure-partial',
  'closure',
  'analysed',
]);

/** The closed limitations of an audit (AG-01.2 §3.3), in this order. */
export const AUDIT_LIMITATIONS = Object.freeze([
  'validation-failed',
  'design-system-unavailable',
  'scan-failed',
  'closure-not-computed',
  'closure-incomplete',
  'analysis-not-run',
  'files-not-analysed',
  'failed-files-without-rules',
]);

export const AUDIT_ARTIFACT_STATUSES = Object.freeze([
  'fresh',
  'stale',
  'missing',
  'unreadable',
]);

export const AUDIT_ARTIFACT_REASONS = Object.freeze([
  'revision-invalid',
  'size-differs',
  'content-differs',
  'not-regular-file',
  'directory-not-directory',
  'read-failed',
  'anchoring-unavailable',
]);

const SHA256 = Object.freeze({ type: 'string', format: 'sha256' });

const CANONICAL_AUDIT_FIELDS = {
  documentKind: constant('pandamstyle-coverage-report'),
  schemaVersion: constant(1),
  generationId: nullable(int(1)),
};

/** Historical schema of the document `audit.materialize` would write now. */
export const CANONICAL_AUDIT = nullable(
  obj({
    ...CANONICAL_AUDIT_FIELDS,
    bytes: nullable(int(0)),
    sha256: nullable(SHA256),
  }),
);

export const CANONICAL_AUDIT_EVIDENCE = nullable(
  obj({
    ...CANONICAL_AUDIT_FIELDS,
    bytes: constant(null),
    sha256: constant(null),
  }),
);

/** `coverageSummary()` over the known entries. */
const COVERAGE_SUMMARY = obj({
  entries: int(0),
  pages: int(0),
  designSystem: int(0),
  failed: int(0),
  withDiagnostics: int(0),
  usedDesignSystem: int(0),
  usedPmsHelpers: int(0),
  ruleTotal: int(0),
  relayChainEntries: int(0),
  maxRelayChain: int(0),
});

export const AUDIT_OUTPUT = obj({
  kind: constant('pandamstyle-agent-audit'),
  version: constant(1),
  validation: obj({ ok: bool }),
  coverage: obj({
    stage: enumOf(AUDIT_STAGES),
    completeness: enumOf(['complete', 'partial', 'unknown']),
    coveredFiles: nullable(int(0)),
    knownEntries: int(0),
    unknownEntries: int(0),
    summary: COVERAGE_SUMMARY,
  }),
  limitations: arr(enumOf(AUDIT_LIMITATIONS), AUDIT_LIMITATIONS.length),
  canonical: CANONICAL_AUDIT,
});

const AUDIT_LOCATION_FIELDS = {
  location: enumOf(['generation', 'audit-directory']),
  path: str(BOUNDS.auditPath),
};

export const AUDIT_ARTIFACT = obj({
  ...AUDIT_LOCATION_FIELDS,
  status: enumOf(AUDIT_ARTIFACT_STATUSES),
  reason: nullable(enumOf(AUDIT_ARTIFACT_REASONS)),
  bytes: nullable(int(0)),
  sha256: nullable(SHA256),
});

const auditEvidence = (status, reason) =>
  obj({
    ...AUDIT_LOCATION_FIELDS,
    status: constant(status),
    reason,
    bytes: constant(null),
    sha256: constant(null),
  });

export const AUDIT_ARTIFACT_EVIDENCE = oneOf(
  auditEvidence('indeterminate', constant('private-evidence')),
  auditEvidence('missing', constant(null)),
  auditEvidence('stale', constant('revision-invalid')),
  auditEvidence(
    'unreadable',
    enumOf([
      'not-regular-file',
      'directory-not-directory',
      'read-failed',
      'anchoring-unavailable',
    ]),
  ),
);

/**
 * The receipt of `audit.materialize` (AG-01.2 §3.5): evidence, never
 * authority. No operation accepts one.
 */
export const AUDIT_RECEIPT = obj({
  receiptKind: constant('pandamstyle-audit-receipt'),
  receiptVersion: constant(1),
  operation: constant('audit.materialize'),
  requestId: nullable({ type: 'string', format: 'request-id' }),
  revision: REVISION_OUTPUT,
  designSystem: DESIGN_SYSTEM_OUTPUT,
  generationId: nullable(int(1)),
  location: constant('audit-directory'),
  path: str(BOUNDS.auditPath),
  documentKind: constant('pandamstyle-coverage-report'),
  schemaVersion: constant(1),
  bytes: int(0),
  sha256: SHA256,
  entryCount: int(0),
});

/** Whether `audit.plan` lists an operation: it audits a session, and exists. */
export const isAuditStep = ({ name, status, requires }) =>
  name.startsWith('audit.') &&
  requires.binding === 'session' &&
  status === 'implemented';
export const AUDIT_PLAN_MAX_SELECTIONS = 8;

// ----------------------------------------------------- AG-02.1 discover ----

/** The facts `discover` can be asked for (AG-02.1 §3.11). */
export const DISCOVER_FACTS = Object.freeze([
  'versions',
  'hosts',
  'roots',
  'config-files',
  'artifacts',
  'owners',
]);

/** The `@pandamstyle/*` packages whose installed manifest is read. */
export const DISCOVER_PACKAGES = Object.freeze([
  '@pandamstyle/core',
  '@pandamstyle/compiler',
  '@pandamstyle/vite',
  '@pandamstyle/next',
  '@pandamstyle/rsbuild',
]);

/** A host, the package that provides it and its PandamStyle adapter. */
export const DISCOVER_HOSTS = Object.freeze({
  vite: Object.freeze({ package: 'vite', adapter: '@pandamstyle/vite' }),
  rsbuild: Object.freeze({
    package: '@rsbuild/core',
    adapter: '@pandamstyle/rsbuild',
  }),
  next: Object.freeze({ package: 'next', adapter: '@pandamstyle/next' }),
});

/** `<role>.config.<extension>`: the config files looked for, a closed set. */
export const DISCOVER_CONFIG_ROLES = Object.freeze([
  'pandamstyle',
  ...Object.keys(DISCOVER_HOSTS),
]);
export const DISCOVER_CONFIG_EXTENSIONS = Object.freeze([
  'js',
  'mjs',
  'cjs',
  'ts',
  'mts',
  'cts',
]);

/** The Project Service's default `outDir`, the only one observed (§3.11). */
export const DISCOVER_DEFAULT_OUT_DIR = '.pandamstyle';

export const DISCOVER_BOUNDS = Object.freeze({
  // A package `version`, as in the owner descriptor's `compilerVersion`.
  version: 64,
  // The longest `<role>.config.<extension>`.
  configFile:
    Math.max(...DISCOVER_CONFIG_ROLES.map((role) => role.length)) +
    '.config.'.length +
    Math.max(...DISCOVER_CONFIG_EXTENSIONS.map((ext) => ext.length)),
  // Advertised owners listed in one response; `total` states the rest.
  owners: 4,
  // `Date.prototype.toISOString()`, as in the owner descriptor.
  createdAt: 24,
});

const FILE_STATUSES = ['observed', 'absent', 'unreadable'];

/**
 * The result of `discover` (§3.11). Every fact carries its label; a fact that
 * was not asked for is absent. Nothing here is a live fact of a session.
 */
export const DISCOVER_OUTPUT = obj(
  {
    kind: constant('pandamstyle-agent-discovery'),
    version: constant(1),
    versions: obj({
      label: constant('observed'),
      packages: arr(
        obj({
          name: enumOf(DISCOVER_PACKAGES),
          status: enumOf(FILE_STATUSES),
          version: nullable(str(DISCOVER_BOUNDS.version)),
          // 0: the project's own `node_modules`; n: its n-th ancestor's.
          ancestor: nullable(int(0, BOUNDS.rootDir)),
        }),
        DISCOVER_PACKAGES.length,
      ),
    }),
    hosts: obj({
      label: constant('observed'),
      manifest: enumOf(FILE_STATUSES),
      entries: arr(
        obj({
          host: enumOf(Object.keys(DISCOVER_HOSTS)),
          // `null`: the project manifest could not be read.
          dependency: nullable(bool),
          adapter: nullable(bool),
          configFiles: int(0, DISCOVER_CONFIG_EXTENSIONS.length),
        }),
        Object.keys(DISCOVER_HOSTS).length,
      ),
    }),
    roots: obj({
      label: constant('unknown'),
      reason: constant('requires-config'),
    }),
    'config-files': obj({
      label: enumOf(['observed', 'unknown']),
      reason: nullable(enumOf(['project-unreadable'])),
      interpreted: constant(false),
      files: arr(
        obj({
          path: str(DISCOVER_BOUNDS.configFile),
          role: enumOf(DISCOVER_CONFIG_ROLES),
          status: enumOf([
            'observed',
            'not-regular',
            'too-large',
            'unreadable',
          ]),
          bytes: nullable(int(0)),
          sha256: nullable({ type: 'string', format: 'sha256' }),
        }),
        DISCOVER_CONFIG_ROLES.length * DISCOVER_CONFIG_EXTENSIONS.length,
      ),
    }),
    artifacts: obj({
      label: enumOf(['observed', 'unknown']),
      // `requires-config`: no state file at the default `outDir`; the
      // configuration may name another one, and `discover` never guesses.
      reason: nullable(enumOf(['requires-config', 'state-unreadable'])),
      outDir: constant(DISCOVER_DEFAULT_OUT_DIR),
      directory: bool,
      generationId: nullable(int(0)),
      // The session that published the generation, from the state file.
      publishedBy: nullable(
        obj({
          projectId: str(BOUNDS.projectId),
          sessionId: str(BOUNDS.requestSessionId),
          revisionId: int(0),
        }),
      ),
      freshness: nullable(
        obj({
          status: constant('unverified'),
          reason: enumOf([
            'owner-absent',
            'owner-attached',
            'owner-standalone',
          ]),
          // The workspace's live owner, to compare with `publishedBy`.
          ownerSessionId: nullable({ type: 'string', format: 'uuid' }),
        }),
      ),
    }),
    owners: obj({
      label: constant('advertised'),
      verified: constant(false),
      // No advertised owner does not prove that no writer exists (§6.2).
      absenceProvesNoWriter: constant(false),
      runtimeDir: enumOf(['usable', 'absent', 'unusable', 'unsupported']),
      entries: arr(
        obj({
          // 0: the project directory; n: its n-th ancestor.
          rootDepth: int(0, BOUNDS.rootDir),
          outDir: str(BOUNDS.outDir),
          host: str(BOUNDS.owner),
          createdAt: str(DISCOVER_BOUNDS.createdAt),
        }),
        DISCOVER_BOUNDS.owners,
      ),
      total: int(0),
      truncated: bool,
      invalid: int(0),
    }),
  },
  ['kind', 'version'],
);
