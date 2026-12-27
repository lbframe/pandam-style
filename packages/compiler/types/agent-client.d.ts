import type {
  AgentEnvelope,
  AgentEnvelopeFrame,
  AgentRequest,
  AgentResponse,
  OperationInputs,
  OperationResults,
  ProtocolOperationsOutput,
} from './agent-operations.js';

export type * from './agent-operations.js';

export const AGENT_PROTOCOL: 'pandamstyle-agent';
export const AGENT_PROTOCOL_VERSION: 1;
export const OUTCOMES: readonly AgentEnvelopeFrame['outcome'][];
export const REQUEST_FRAME_FIELDS: readonly (keyof Omit<
  AgentRequest,
  'input'
>)[];
export const OPERATION_BINDINGS: Readonly<
  Record<keyof OperationInputs, 'none' | 'session'>
>;
export const WORKSPACE_OPERATIONS: readonly [
  'session.attach',
  'session.open',
  'discover',
  'audit.plan',
  'install.plan',
  'install.apply',
];
export const PLANNED_OPERATIONS: readonly (keyof OperationInputs)[];
export const REVISION_OPERATIONS: readonly (keyof OperationInputs)[];
export const AUDIT_STEPS: readonly [
  'audit.read',
  'audit.read.evidence',
  'audit.compute',
  'audit.materialize',
];
export const MAX_REQUEST_BYTES: number;

export type AgentGrant =
  ProtocolOperationsOutput['vocabularies']['grants'][number];

declare const capabilityBrand: unique symbol;
export interface AgentCapability {
  readonly [capabilityBrand]: never;
}

export interface WorkspaceBinding {
  readonly projectDir: string;
  mintCapability(options: {
    readonly grants: readonly AgentGrant[];
  }): AgentCapability;
  dispatch<Request extends AgentRequest>(
    request: Request,
    options?: {
      readonly capability?: AgentCapability;
      readonly signal?: AbortSignal;
    },
  ): Promise<AgentResponse<Request['operation'] & keyof OperationResults>>;
  subject(): {
    readonly kind: 'attached' | 'standalone';
    readonly sessionId: string;
    readonly closed: boolean;
  } | null;
  dispose(): Promise<void>;
}

export function createWorkspaceBinding(options: {
  readonly projectDir: string;
}): WorkspaceBinding;
export function prepareAuditStep<
  Request extends Extract<
    AgentRequest,
    { readonly operation: (typeof AUDIT_STEPS)[number] }
  >,
>(
  workspace: WorkspaceBinding,
  request: Request,
  options?: {
    readonly capability?: AgentCapability;
    readonly signal?: AbortSignal;
  },
): Promise<{ envelope: AgentResponse<'check'>; next: Request | null }>;
export function invalidTransportRequest(
  reason: string,
  path?: readonly (string | number)[],
): AgentEnvelope<never>;
export function internalTransportError(): AgentEnvelope<never>;

/** Read inherited stdin through EOF, or resolve to null at MAX_REQUEST_BYTES + 1. */
export function readBoundedStdin(): Promise<string | null>;
