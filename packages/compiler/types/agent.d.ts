import type {
  AcceptedSnapshot,
  ProjectSession,
  RevisionIdentity,
} from './index.js';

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
  readonly limitations: readonly string[];
}

export interface ApplicationCheckExecutor {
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

/** Create an in-process collector from host-configured checks and authority. */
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
  | 'simulate';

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
  /** Absolute host watch roots to keep separate from the runtime directory. */
  readonly watchRoots?: readonly string[];
}

export type OwnerBridgeResult =
  | {
      readonly started: true;
      readonly name: string;
      readonly sessionId: string;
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

/** Advertise an initialized session using the Linux owner bridge. */
export function startOwnerBridge(options: OwnerBridgeOptions): OwnerBridgeStart;
