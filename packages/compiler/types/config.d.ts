import type { Definition, DesignSystemPackage } from './index.js';

export type TokenRef<Path extends string = string> = Readonly<{
  readonly __pandamstyleAuthorToken: unique symbol;
  readonly path: Path;
}>;

export type PatternResponsive<Value> =
  | Value
  | Readonly<Partial<Record<string, Value>>>;
export type PatternSpacingValue = TokenRef<`spacing.${string}`>;
export type PatternAlignValue =
  | 'start'
  | 'end'
  | 'center'
  | 'stretch'
  | 'baseline';
export type PatternJustifyValue =
  | 'start'
  | 'end'
  | 'center'
  | 'between'
  | 'around';
export type PatternColumnCount = 1 | 2 | 3 | 4 | 5 | 6;

export interface PatternStylesParameters {
  readonly stack: Readonly<{
    gap?: PatternResponsive<PatternSpacingValue>;
    align?: PatternResponsive<PatternAlignValue>;
    justify?: PatternResponsive<PatternJustifyValue>;
  }>;
  readonly inline: PatternStylesParameters['stack'];
  readonly center: Readonly<{ inline?: boolean }>;
  readonly grid: Readonly<{
    columns?: PatternResponsive<PatternColumnCount>;
    gap?: PatternResponsive<PatternSpacingValue>;
    align?: PatternResponsive<PatternAlignValue>;
  }>;
  readonly box: Readonly<{
    padding?: PatternResponsive<PatternSpacingValue>;
    paddingInline?: PatternResponsive<PatternSpacingValue>;
    paddingBlock?: PatternResponsive<PatternSpacingValue>;
  }>;
}

/** The patterns that a definition asks for in `patterns` (CE-10.2). */
export interface OptionalPatternParameters {
  readonly linkOverlay: Readonly<{ part?: 'root' | 'link' | 'above' }>;
  readonly container: Readonly<{
    size?: PatternResponsive<TokenRef<`sizes.${string}`>>;
    gutter?: PatternResponsive<PatternSpacingValue>;
  }>;
  /** `name`: a name that a `@container` condition queries. */
  readonly queryContainer: Readonly<{ name?: string }>;
  readonly divider: Readonly<{
    orientation?: PatternResponsive<'horizontal' | 'vertical'>;
    thickness?: PatternResponsive<TokenRef<`borderWidths.${string}`>>;
    color?: PatternResponsive<TokenRef<`colors.${string}`>>;
  }>;
  readonly float: Readonly<{
    placement?: PatternResponsive<`${'top' | 'middle' | 'bottom'}-${'start' | 'center' | 'end'}`>;
    offsetBlock?: PatternSpacingValue;
    offsetInline?: PatternSpacingValue;
  }>;
  readonly bleed: Readonly<{
    inline?: PatternResponsive<PatternSpacingValue>;
    block?: PatternResponsive<PatternSpacingValue>;
  }>;
  /** `when`: a declared condition under which the element is hidden. */
  readonly visuallyHidden: Readonly<{ when?: string }>;
}

export type OptionalPatternId = keyof OptionalPatternParameters;
export type PatternStylesId = keyof PatternStylesParameters | OptionalPatternId;

export function token<const Path extends string>(path: Path): TokenRef<Path>;
export function patternStyles<Pattern extends PatternStylesId>(
  patternId: Pattern,
  parameters?: (PatternStylesParameters & OptionalPatternParameters)[Pattern],
): Readonly<Record<string, unknown>>;
/** CE-10.3: the default export of the module of a design-system package. */
export function definePackage<const T extends DesignSystemPackage>(input: T): T;
export function defineConfig<const T extends Definition>(config: T): T;
