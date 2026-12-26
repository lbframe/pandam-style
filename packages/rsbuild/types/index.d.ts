import type {
  Definition,
  ProjectConfig,
  RevisionIdentity,
} from '@pandamstyle/compiler';
import type { RsbuildPlugin } from '@rsbuild/core';

export interface PandamStyleRsbuildEvent {
  readonly kind:
    | 'revision'
    | 'transform'
    | 'settled'
    | 'reload'
    | 'rejected'
    | 'closed';
  readonly revision: RevisionIdentity | null;
  readonly [key: string]: unknown;
}

export type PandamStyleRsbuildOptions = Omit<
  ProjectConfig,
  'rootDir' | 'definition' | 'acceptedSnapshotRetention'
> & {
  /** Definition value or an ESM module path relative to Rsbuild rootPath. */
  readonly definition: Definition | string;
  readonly roots: readonly string[];
  /** Pass host-loaded local modules through unchanged when the compiler has no artifact for them. */
  readonly passthroughUncovered?: boolean;
  /** Advertise the host session to local agents. Defaults to consult. */
  readonly agent?:
    | false
    | {
        /**
         * Must include consult. Only the development server uses the last three.
         * mutate-sources needs simulate, and lets an agent apply a checked repair
         * to the sources. extend-design-system needs both, and lets an agent apply
         * a checked edit to the definition file.
         */
        readonly grants: readonly (
          | 'consult'
          | 'materialize-audit'
          | 'simulate'
          | 'mutate-sources'
          | 'extend-design-system'
        )[];
      };
  /** Observations only. Callback failures cannot alter compiler decisions. */
  readonly onEvent?: (event: PandamStyleRsbuildEvent) => void;
};

export declare function pandamstyle(
  options: PandamStyleRsbuildOptions,
): RsbuildPlugin;
export default pandamstyle;
