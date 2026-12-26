import type { Definition, ProjectConfig } from '@pandamstyle/compiler';
import type { Plugin } from 'vite';

export type PandamStyleOptions = Omit<
  ProjectConfig,
  'rootDir' | 'definition' | 'acceptedSnapshotRetention'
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
};

/** Create a Vite plugin backed by one canonical PandamStyle Project Service. */
export declare function pandamstyle(options: PandamStyleOptions): Plugin;

export default pandamstyle;
