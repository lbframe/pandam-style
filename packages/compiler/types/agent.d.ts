import type {
  AcceptedSnapshot,
  ProjectSession,
  RevisionIdentity,
} from './index.js';

/**
 * What a check measures. A verdict covers its own kind only.
 *
 * `screenshot` and `visual-comparison` need an observed browser. `dom`,
 * `accessibility` and `behavior` accept a browser or an environment without
 * one, such as an emulated DOM. Without one, the measurement says nothing about
 * a real browser.
 */
export type ApplicationCheckKind =
  | 'compilation'
  | 'typecheck'
  | 'dom'
  | 'accessibility'
  | 'screenshot'
  | 'visual-comparison'
  | 'behavior';

export interface ApplicationCheck {
  readonly id: string;
  readonly kind: ApplicationCheckKind;
}

export interface ApplicationCheckEnvironment {
  readonly digest: string;
  readonly tools: readonly {
    readonly name: string;
    readonly version: string;
  }[];
  /**
   * Null states that the check used no browser. If the browser could not be
   * observed, return a null observation instead.
   */
  readonly browser: {
    readonly product: string;
    readonly version: string;
  } | null;
}

export interface ApplicationCheckObservation {
  /** Identity of the accepted snapshot actually used by the executor. */
  readonly snapshotId: string;
  /** SHA-256 of exact extra inputs, including the declared check configuration. */
  readonly inputDigest: string;
  readonly environment: ApplicationCheckEnvironment;
}

export interface ApplicationCheckContext {
  readonly check: ApplicationCheck;
  readonly snapshot: AcceptedSnapshot;
  readonly signal: AbortSignal;
}

export interface ApplicationCheckReport {
  readonly status:
    | 'completed'
    | 'failed'
    | 'incomplete'
    | 'unavailable'
    | 'denied';
  readonly exitCode: number | null;
  readonly verdict: 'pass' | 'fail' | null;
  /**
   * Explanatory text. The evidence keeps up to 8 entries of up to 512 bytes
   * each, counted in their JSON form. Longer text ends with `…`, a last entry
   * states that others were omitted, and empty entries are dropped.
   */
  readonly limitations: readonly string[];
}

/**
 * Host code. It owns the processes it starts and must settle after `signal`
 * aborts: until then, its collector answers `collector-busy`.
 */
export interface ApplicationCheckExecutor {
  /**
   * Set when only the run can know its browser. The other two observations then
   * have a null browser, and take the one of the run.
   */
  readonly browserFrom?: 'run';
  /** Observe current inputs and environment before and after the check. */
  observe(
    context: ApplicationCheckContext,
  ):
    | Promise<ApplicationCheckObservation | null>
    | ApplicationCheckObservation
    | null;
  /** Run only the supplied declared check using the supplied accepted snapshot. */
  run(
    context: ApplicationCheckContext & {
      /** Write raw chunks. The collector retains up to 4096 bytes per channel. */
      write(channel: 'stdout' | 'stderr' | 'artifact', bytes: Uint8Array): void;
    },
  ):
    | Promise<{
        readonly observation: ApplicationCheckObservation | null;
        readonly report: ApplicationCheckReport;
      }>
    | {
        readonly observation: ApplicationCheckObservation | null;
        readonly report: ApplicationCheckReport;
      };
}

/** A check that a project declares to its development server. */
export interface DeclaredApplicationCheck {
  readonly id: string;
  readonly kind: ApplicationCheckKind;
  /** The program and its arguments. No shell reads them. */
  readonly command: readonly string[];
  /**
   * Files and directories inside the project that the result depends on, in
   * addition to the PandamStyle sources. A change makes evidence stale.
   */
  readonly inputs: readonly string[];
  /** Defaults to 30000; maximum 120000. */
  readonly timeoutMs?: number;
  /** Variables of the server that the program gets, in addition to PATH. */
  readonly env?: readonly string[];
}

/**
 * Read the declared checks of a project. Throws a `TypeError` that names the
 * position and the rule, and never a declared value.
 */
export function declareApplicationChecks(
  checks: readonly DeclaredApplicationCheck[],
): readonly Required<DeclaredApplicationCheck>[];

/** The whole evidence of a check, for the project. No agent reads it. */
export type ApplicationCheckEvidenceRecord = {
  readonly checkId: string;
} & Pick<
  Extract<ApplicationCheckResult, { readonly status: 'collected' }>,
  'evidence' | 'assessment'
>;

export interface ApplicationCheckCollectorOptions {
  readonly session: ProjectSession;
  readonly checks?: readonly ApplicationCheck[];
  /** Trusted, synchronous host decision for this task and exact check. */
  readonly authorize?: (request: {
    readonly check: ApplicationCheck;
    readonly revision: RevisionIdentity;
  }) => boolean;
  readonly executor?: ApplicationCheckExecutor;
  /** Collection deadline in milliseconds. Defaults to 30000; maximum 120000. */
  readonly timeoutMs?: number;
}

export interface ApplicationCheckOutput {
  readonly bytes: number;
  readonly truncated: boolean;
  readonly base64: string;
}

type ApplicationCheckEvidenceGeneration = Pick<
  AcceptedSnapshot,
  | 'generationId'
  | 'artifactDigest'
  | 'artifactRevision'
  | 'associationRevision'
  | 'designSystem'
>;

export type ApplicationCheckResult =
  | {
      readonly status: 'unavailable';
      readonly reason:
        | 'invalid-request'
        | 'check-not-declared'
        | 'executor-not-configured'
        | 'collector-busy'
        | 'stale-revision'
        | 'accepted-snapshot-unavailable'
        | 'accepted-snapshot-stale'
        | 'check-inputs-unverified'
        /** The first observation did not settle. The check did not run. */
        | 'observation-timeout'
        /** The deadline passed elsewhere, before the check ran. */
        | 'check-timeout';
    }
  | { readonly status: 'denied'; readonly reason: 'authorization-required' }
  | {
      readonly status: 'collected';
      readonly evidence: {
        readonly binding: {
          readonly kind: ApplicationCheckKind;
          readonly revision: RevisionIdentity;
          readonly generation: ApplicationCheckEvidenceGeneration;
          readonly inputDigest: string | null;
          readonly environment: ApplicationCheckEnvironment | null;
        };
        /** The executor's claim. Only `assessment.measurement` is a result. */
        readonly report: ApplicationCheckReport;
        readonly outputs: Readonly<
          Record<
            'stdout' | 'stderr' | 'artifact',
            ApplicationCheckOutput | null
          >
        >;
      };
      /** Point-in-time assessment. Recollect to verify after a change. */
      readonly assessment: {
        readonly freshness: 'matching' | 'stale' | 'unverified';
        readonly mismatches: readonly (
          | 'kind'
          | 'revision'
          | 'generation'
          | 'inputDigest'
          | 'environment'
        )[];
        readonly measurement: Readonly<{
          kind: ApplicationCheckKind;
          verdict: 'pass' | 'fail';
        }> | null;
      };
    };

/**
 * Create an in-process collector from host-configured checks and authority.
 * Host only. An agent reaches declared checks through `checks.run` instead,
 * which gives a closed projection of the result.
 * It resolves the check ID, then the executor, then the authorization.
 */
export function createApplicationCheckCollector(
  options: ApplicationCheckCollectorOptions,
): {
  collect(request: {
    readonly checkId: string;
    readonly revision: RevisionIdentity;
  }): Promise<ApplicationCheckResult>;
};

export type * from './agent-operations.js';

export type AgentBridgeHost =
  | 'vite'
  | 'rsbuild'
  | 'next-webpack'
  | 'next-turbopack';

export type AgentBridgeGrant =
  | 'consult'
  | 'publish'
  | 'mutate-sources'
  | 'extend-design-system'
  | 'materialize-audit'
  | 'simulate'
  | 'run-checks';

export interface OwnerBridgeOptions {
  readonly session: ProjectSession;
  readonly host: AgentBridgeHost;
  /** Defaults to consult. An explicit grant list must include consult. */
  readonly grants?: readonly AgentBridgeGrant[];
  /** Shared owner budgets for candidate jobs and retained results.
   * Omitted keys use server defaults. A bridge restarted after close uses
   * its own limits when no other binding is using the candidate manager.
   */
  readonly candidateLimits?: {
    readonly capacity?: number;
    readonly concurrency?: number;
    readonly timeoutMs?: number;
    readonly heapMb?: number;
    readonly snapshotBytes?: number;
    readonly resultBytes?: number;
    readonly idleMs?: number;
  };
  /**
   * The development host's step for `repair.apply`, `extend.apply` and
   * `migration.apply`, which need the `mutate-sources` grant. The host calls `write` once in its own queue, then
   * takes the new revision of `files`, validates it and publishes it. `holds`
   * says whether the current revision has the bytes that are on disk, so the
   * host can skip the watcher event of that write. Without this step the owner
   * writes no source.
   */
  readonly applySources?: (
    write: () => Promise<AppliedSources>,
  ) => Promise<AppliedSourcesOutcome | null>;
  /**
   * Absolute path of the module that the host loads the definition from, and the
   * only file that `extend.check` and `extend.apply` can edit. When
   * `applySources` gets it back in `files`, the host loads the definition again.
   */
  readonly definitionFile?: string;
  /**
   * The project-declared checks that `checks.run` can start, which needs the
   * `run-checks` grant and accepted snapshot retention on the session. An agent
   * gets closed fields only.
   */
  readonly checks?: readonly DeclaredApplicationCheck[];
  /** Host code that gets the whole evidence. Its errors are ignored. */
  readonly onCheckEvidence?: (record: ApplicationCheckEvidenceRecord) => void;
  /** What the host lost or did not serve, for `session.status`, or `null`. */
  readonly hostFailure?: () => HostFailure | null;
  /** Absolute host watch roots to keep separate from the runtime directory. */
  readonly watchRoots?: readonly string[];
}

export interface HostFailure {
  readonly code: string;
  readonly rule: string;
  readonly reason:
    | 'refresh-failed'
    | 'resync-failed'
    | 'host-compilation'
    | 'mixed-host-revisions'
    | 'superseded-host-compilation'
    | 'publication'
    | 'reload-transport';
  /** The code of the cause, or `null` for a fault without one. */
  readonly causeCode: string | null;
}

export interface AppliedSources {
  /** Project-relative. Empty when nothing was written. */
  readonly files: readonly string[];
  holds(file: string): Promise<boolean>;
}

export interface AppliedSourcesOutcome {
  readonly revision: RevisionIdentity | null;
  readonly ok: boolean | null;
  readonly publication: 'published' | 'not-published' | 'not-observed';
  readonly generationId: number | null;
}

/** What the last source transaction of an earlier owner left. */
export type SourceRecovery =
  | {
      readonly state: 'applied' | 'not-applied' | 'interrupted';
      readonly files: readonly {
        readonly path: string;
        readonly state: 'written' | 'not-written' | 'changed' | 'missing';
      }[];
    }
  | { readonly reason: string };

export type OwnerBridgeResult =
  | {
      readonly started: true;
      readonly name: string;
      readonly sessionId: string;
      /** Null unless a transaction was cut. The host reports it once. */
      readonly sourceRecovery: SourceRecovery | null;
      /** Stop the bridge before closing its ProjectSession. */
      close(): Promise<void>;
    }
  | {
      readonly started: false;
      readonly reason:
        | 'anchoring-unavailable'
        | 'runtime-dir-overlap'
        | 'runtime-dir-unsafe'
        | 'withdrawn';
    };

export interface OwnerBridgeStart extends Promise<OwnerBridgeResult> {
  /** Remove this registration's entries and prevent further advertisement. */
  withdraw(): void;
}

/**
 * Puts back a source file that is missing because the server that replaced it
 * was killed. A host calls it when its definition file is not there, before it
 * reads the file again. Does nothing when no write was cut. Never rejects.
 */
export function restoreInterruptedSource(paths: {
  readonly rootDir: string;
  readonly outDir: string;
}): Promise<void>;

/** Advertise an initialized session using the Linux owner bridge. */
export function startOwnerBridge(options: OwnerBridgeOptions): OwnerBridgeStart;
