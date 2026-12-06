import type { ProjectSession } from './index.js';

export type * from '../src/agent/generated/operations.js';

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
  | 'materialize-audit';

export interface OwnerBridgeOptions {
  readonly session: ProjectSession;
  readonly host: AgentBridgeHost;
  /** Defaults to consult. An explicit grant list must include consult. */
  readonly grants?: readonly AgentBridgeGrant[];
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
