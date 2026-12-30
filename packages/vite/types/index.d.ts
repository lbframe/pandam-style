import type { Definition, ProjectConfig } from '@pandamstyle/compiler';
import type {
  ApplicationCheckEvidenceRecord,
  DeclaredApplicationCheck,
} from '@pandamstyle/compiler/agent';
import type { Plugin } from 'vite';

export type PandamStyleOptions = Omit<
  ProjectConfig,
  | 'rootDir'
  | 'definition'
  | 'definitionFile'
  | 'publication'
  | 'acceptedSnapshotRetention'
> & {
  /** Design-system definition or a module path relative to Vite's resolved root. */
  readonly definition: Definition | string;
  /** Source roots that contain all app-local PandamStyle authoring modules. */
  readonly roots: readonly string[];
  /** Defaults to consult. Set false to disable owner registration. */
  readonly agent?:
    | false
    | {
        /**
         * Must include consult. Only the development server uses the last four.
         * mutate-sources needs simulate, and lets an agent apply a checked repair
         * to the sources. extend-design-system needs both, and lets an agent apply
         * a checked edit to the definition file. run-checks lets an agent start
         * the declared checks.
         */
        readonly grants: readonly (
          | 'consult'
          | 'materialize-audit'
          | 'simulate'
          | 'mutate-sources'
          | 'extend-design-system'
          | 'run-checks'
        )[];
        /**
         * The checks that an agent can start by ID with run-checks. The
         * commands run as the user of the server, without a shell.
         */
        readonly checks?: readonly DeclaredApplicationCheck[];
        /** Gets the whole evidence of each check that started. */
        readonly onCheckEvidence?: (
          record: ApplicationCheckEvidenceRecord,
        ) => void;
      };
};

/** Create a Vite plugin backed by one canonical PandamStyle Project Service. */
export declare function pandamstyle(options: PandamStyleOptions): Plugin;

export default pandamstyle;
