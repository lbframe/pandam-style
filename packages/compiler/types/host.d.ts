import type {
  AcceptedArtifactResult,
  AcceptedSnapshot,
  AcceptedSnapshotPin,
  AcceptedSnapshotPinIdentity,
  AcceptedSnapshotRetentionStats,
  ArtifactResult,
  GeneratedArtifactSet,
  PmsError,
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
 * CE-10.3, #564: the definition of a host whose files change. The definition is
 * all the files that its evaluation loaded. Node keeps each module that a
 * process imported, so `update` evaluates it in a worker, which leaves nothing
 * behind. A host that loads once imports the definition itself, then `fresh`.
 */
export interface DefinitionLoader {
  /** `definition` as the host imported it, with its packages as they are now. */
  fresh<T>(definition: T): Promise<T>;
  /**
   * The definition when one of its files moved since the last call, and at the
   * first call. Otherwise `undefined`, or it throws the refusal that stands.
   */
  update(packageFiles?: readonly string[]): Promise<unknown>;
  /** The session refused what the last `update` gave: it stands as a refusal. */
  refused(error: unknown): void;
  /**
   * The absolute files of the last `update`, the definition first, with the ones
   * that are missing. Files of installed packages are not in it.
   */
  files(): readonly string[];
  /**
   * Whether one of `files()` or of `ResourceFiles.packageFiles` is not the file
   * of the last load.
   */
  moved(packageFiles: readonly string[]): boolean;
}
/** `file` is the module of the definition. */
export function createDefinitionLoader(file: string): DefinitionLoader;

/** Calls `onChange` after a change of `files`, or of an installation. */
export function watchPackages(
  onChange: () => void,
  options?: { readonly delayMs?: number },
): {
  follow(files: readonly string[]): void;
  close(): void;
};

/**
 * The refusal of a `.vue`, `.svelte`, `.astro` or `.mdx` file below `roots` that
 * imports the generated module, or null. The compiler reads JavaScript and
 * TypeScript modules. It reads the text of the file alone: an alias, another module
 * that passes the import on and a computed name are not seen. Each path is absolute
 * and canonical.
 */
export function sourceFormatRefusal(options: {
  readonly root: string;
  readonly roots: readonly string[];
  readonly file: string;
  /** The text that the bundler loaded. */
  readonly source: string;
  /** The generated module, as the pages import it. */
  readonly designModule: string;
}): (PmsError & { readonly code: string }) | null;
