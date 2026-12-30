import type {
  AcceptedArtifactResult,
  AcceptedSnapshot,
  AcceptedSnapshotPin,
  AcceptedSnapshotPinIdentity,
  AcceptedSnapshotRetentionStats,
  ArtifactResult,
  GeneratedArtifactSet,
  ProjectSession,
  PublicationReceipt,
  PublicationTicket,
  ResourceFiles,
  RevisionIdentity,
} from './index.js';

export type {
  AcceptedArtifactResult,
  AcceptedSnapshot,
  AcceptedSnapshotPin,
  AcceptedSnapshotPinIdentity,
  AcceptedSnapshotRetentionStats,
  ArtifactResult,
  GeneratedArtifactSet,
  PublicationReceipt,
  PublicationTicket,
  ResourceFiles,
  RevisionIdentity,
};

export interface HostBridge {
  readArtifact(
    revision: RevisionIdentity,
    moduleId: string,
  ): Promise<ArtifactResult>;
  readGeneratedArtifacts(
    revision: RevisionIdentity,
  ): Promise<GeneratedArtifactSet>;
  preparePublication(revision: RevisionIdentity): Promise<PublicationTicket>;
  commitPrepared(ticket: PublicationTicket): Promise<PublicationReceipt>;
  abortPrepared(ticket: PublicationTicket): Promise<boolean>;
  pinAcceptedSnapshot(
    revision: RevisionIdentity,
    options: { readonly owner: string },
  ): Promise<AcceptedSnapshotPin>;
  readAcceptedArtifact(
    pin: AcceptedSnapshotPinIdentity,
    moduleId: string,
    sourceDigest: string,
  ): Promise<AcceptedArtifactResult>;
  releaseAcceptedSnapshot(pin: AcceptedSnapshotPinIdentity): Promise<boolean>;
  acceptedSnapshotRetentionStats(): Promise<AcceptedSnapshotRetentionStats>;
  /** The files that the host watches beside the definition (CE-09.2). */
  resourceFiles(): Promise<ResourceFiles>;
}

export function createHostBridge(project: ProjectSession): HostBridge;

/**
 * CE-10.3: the definition of a host whose packages change. Node keeps the
 * modules that a definition imports, so one that names packages is loaded once
 * more in a worker. A definition without packages is returned as it is.
 */
export interface DefinitionLoader {
  /** `definition` as the host imported it, with its packages as they are now. */
  fresh<T>(definition: T): Promise<T>;
  /** Whether one of `ResourceFiles.packageFiles` moved since the last load. */
  moved(packageFiles: readonly string[]): boolean;
}
/** `file` is the module of the definition. */
export function createDefinitionLoader(file: string): DefinitionLoader;

/** Calls `onChange` after a change of `packageFiles` or of an installation. */
export function watchPackages(
  onChange: () => void,
  options?: { readonly delayMs?: number },
): {
  follow(packageFiles: readonly string[]): void;
  close(): void;
};
