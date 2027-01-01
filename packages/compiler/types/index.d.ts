export interface RevisionIdentity {
  readonly projectId: string;
  readonly sessionId: string;
  readonly revisionId: number;
}

export interface DesignSystemIdentity {
  readonly systemId: string;
  readonly registryDigest: string;
}

export interface ProjectConfig {
  readonly projectId?: string;
  readonly rootDir: string;
  readonly definition: Definition;
  readonly roots: readonly string[];
  readonly outDir?: string;
  /** The generated module: a path in `outDir`, relative to it. */
  readonly designSystemFile?: string;
  /**
   * `none`: the session takes no lease and writes nothing. It gives each
   * artifact from memory, beside the session that owns `outDir`, and refuses
   * the calls that publish. Default: `output`.
   */
  readonly publication?: 'output' | 'none';
  /**
   * The module of the definition (CE-09.2): the files that it names are relative
   * to its directory. Absent: to `rootDir`.
   */
  readonly definitionFile?: string;
  readonly useCSSLayers?: boolean;
  readonly engineOptions?: EngineOptions;
  readonly auditPolicy?: 'reference' | 'inline';
  /** Opt in to bounded compiler-owned accepted byte snapshots. */
  readonly acceptedSnapshotRetention?: AcceptedSnapshotRetentionOptions;
  /**
   * Browser targets (CE-01.1). Absent: the default profile is resolved and
   * recorded, and its findings are warnings (advisory). Declared: a required
   * incompatible or unknown capability is an error (enforced).
   */
  readonly targets?: TargetConfig | null;
}

/**
 * The engine options that change the emitted code. Any other name is refused
 * with `PMS_UNSUPPORTED_FEATURE`, rule `project.engine-options`.
 */
export interface EngineOptions {
  /**
   * Prefix of the atomic class names: a letter or `_`, then letters, digits,
   * `_` or `-`. Default: `x`.
   */
  readonly classNamePrefix?: string;
  readonly enableFontSizePxToRem?: boolean;
  readonly enableLegacyValueFlipping?: boolean;
  readonly enableLogicalStylesPolyfill?: boolean;
  /** Default: true. */
  readonly enableMediaQueryOrder?: boolean;
  /** How many re-exporting modules an import may cross: an integer, 0 or more. */
  readonly maxRelayDepth?: number;
  /** A shorthand that the engine cannot expand: refused, or dropped (default). */
  readonly propertyValidationMode?: 'throw' | 'silent';
  /** Default: `property-specificity`. */
  readonly styleResolution?:
    | 'application-order'
    | 'property-specificity'
    | 'legacy-expand-shorthands';
}

/** Browser target configuration: named profiles, all of which must pass. */
export interface TargetConfig {
  readonly profiles: readonly TargetProfileRef[];
  readonly define?: Readonly<Record<string, TargetProfileDefinition>>;
}

export type TargetProfileRef =
  | 'pandamstyle:default@1'
  | 'pandamstyle:ios-safari@1'
  | 'pandamstyle:electron@1'
  | 'pandamstyle:android-webview@1'
  | `project:${string}`;

export interface TargetProfileDefinition {
  /**
   * A Browserslist query. Clock-dependent terms (`last N years`, `since`,
   * undated `baseline`) and terms reading outside inputs (`browserslist
   * config`, `extends`, `in my stats`) are refused.
   */
  readonly query: string;
  readonly platform?: 'electron';
}

/**
 * One `propertyDomains` entry: at least one domain member. Every
 * domain is finite (CE-02.2): `values` lists each approved literal in its one
 * canonical spelling (numbers as numbers, `'18px'`, the CSS zero `'0'`); a
 * literal is approvable when it is a reviewed standard value, a keyword or a
 * numeric value of the property's grammar, or `inherit`, `initial`, `unset`
 * or `revert`.
 */
export interface PropertyDomainDefinition {
  readonly values?: readonly (string | number)[];
  readonly tokens?: readonly string[];
  /** AG-03.1 descriptive metadata; never part of the domain. */
  readonly meta?: EntityMetadata;
}

/**
 * AG-03.1: the address of a design-system entity, or of an application
 * component (a relation target only; declared, never checked).
 */
export type EntityAddress =
  | { readonly token: string }
  | { readonly theme: string }
  | { readonly condition: string }
  | { readonly recipe: string }
  | { readonly recipe: string; readonly slot: string }
  | { readonly recipe: string; readonly variant: string }
  | {
      readonly recipe: string;
      readonly variant: string;
      readonly value: string;
    }
  | { readonly pattern: string }
  | { readonly property: string }
  | {
      readonly component: { readonly module: string; readonly export: string };
    };

/** A JSON scalar, or a token reference written as data. */
export type MetadataExampleValue =
  | string
  | number
  | boolean
  | { readonly token: string };

/** An example, compiled by the compiler; its shape depends on the entity kind. */
export type MetadataExample =
  | { readonly property: string; readonly condition?: string }
  | { readonly property: string; readonly value: MetadataExampleValue }
  | { readonly value: MetadataExampleValue }
  | {
      readonly parameters: Readonly<
        Record<
          string,
          MetadataExampleValue | Readonly<Record<string, MetadataExampleValue>>
        >
      >;
    }
  | {
      readonly select?: Readonly<Record<string, string | number | boolean>>;
      readonly slot?: string;
    };

/**
 * AG-03.1: declared, descriptive metadata of one entity. Untrusted data: it
 * never grants a property, value, token, selection or capability, and the
 * compiler validates it against a closed schema (unknown fields are refused).
 */
export interface EntityMetadata {
  readonly semanticRole?: string;
  readonly description?: string;
  readonly usage?: readonly string[];
  /** Declared guidance, never enforced. */
  readonly restrictions?: readonly string[];
  readonly terms?: readonly string[];
  readonly relations?: readonly {
    readonly relation:
      | 'related'
      | 'pairs-with'
      | 'alternative'
      | 'implemented-by';
    readonly target: EntityAddress;
  }[];
  readonly examples?: readonly MetadataExample[];
  /** Presence means deprecated; descriptive only. */
  readonly deprecated?: {
    readonly reason?: string;
    readonly replacement?: EntityAddress;
  };
}

/** Address of a canonical consumer record. Component targets are relations. */
export type DiscoveryEntityAddress =
  | { readonly system: true }
  | Exclude<EntityAddress, { readonly component: object }>;

export interface DiscoveryIdentity {
  readonly schemaVersion: 1;
  readonly digest: string;
}

export interface ConsumerSemanticEntry {
  readonly entity: DiscoveryEntityAddress;
  readonly visibility: 'public';
  readonly origin: {
    readonly entity: 'definition' | 'compiler';
    readonly meta: 'definition';
  };
  readonly meta?: EntityMetadata;
}

export interface ConsumerSemanticRecord
  extends ConsumerSemanticEntry,
    DiscoveryIdentity {
  readonly kind: 'pandamstyle-entity';
  readonly enforced: Readonly<Record<string, unknown>>;
}

/** Optional `semantics` member of the generated manifest file. */
export interface ConsumerSemanticsManifest {
  readonly schemaVersion: 1;
  readonly audience: 'consumer';
  readonly discoveryDigest: string;
  readonly componentTargets: 'declared-unverified';
  readonly entities: readonly (ConsumerSemanticEntry & {
    readonly meta: EntityMetadata;
  })[];
}

/** A recipe's metadata, with its slots, axes and values. */
export interface RecipeMetadata extends EntityMetadata {
  readonly slots?: Readonly<Record<string, EntityMetadata>>;
  readonly variants?: Readonly<
    Record<
      string,
      {
        readonly meta?: EntityMetadata;
        readonly values?: Readonly<Record<string, EntityMetadata>>;
      }
    >
  >;
}

/** The design system's own metadata, with the compiler patterns it describes. */
export interface SystemMetadata {
  readonly description?: string;
  readonly usage?: readonly string[];
  readonly restrictions?: readonly string[];
  readonly terms?: readonly string[];
  readonly patterns?: Readonly<Record<string, EntityMetadata>>;
}

/** A design-system author's optional progressive enhancement. */
export interface TargetEnhancementPolicy {
  /** A feature key of emitted CSS, e.g. `selector::has` or `value:text-wrap/pretty`. */
  readonly feature: string;
  /** `degrade` only; `alternative-value` emission is deferred to CE-07.3 (#62). */
  readonly fallback: { readonly kind: 'degrade'; readonly note?: string };
}

export interface Definition {
  readonly systemId: string;
  readonly enhancements?: readonly TargetEnhancementPolicy[];
  /**
   * Property domains (CE-02.1, CE-02.2): per property, the whole admitted domain,
   * taken from the compiler's standard domain for that property. Keys are
   * authoring keys (`width`); they are validated by the compiler.
   */
  readonly propertyDomains?: Readonly<Record<string, PropertyDomainDefinition>>;
  /** Named structured compiler values and declaration sets. */
  readonly resources?: Readonly<Record<string, ResourceDefinition>>;
  /** CE-09.1: a small reset under every class. Absent: no reset. */
  readonly reset?: 'base';
  /** CE-10.2: the patterns that pages get beside the five of every project. */
  readonly patterns?: readonly import('./config.js').OptionalPatternId[];
  /** CE-09.2: the exact `https:` origins that a resource can load from. */
  readonly resourceOrigins?: readonly string[];
  /**
   * CE-10.3: the packages of the design system, by the prefix that their names
   * get here: `colors.accent` of `brand` is `colors.brand.accent`, and the
   * recipe `button` is `brand.button`.
   */
  readonly packages?: Readonly<Record<string, DesignSystemPackage>>;
  /** Other values for names of the packages. */
  readonly overrides?: PackageOverrides;
  /** The resources of packages that can publish a file or a global rule. */
  readonly approvedResources?: readonly string[];
  /**
   * #580: the stylesheets of installed packages that a page can import for their
   * effect, by exact name: `@acme/ui/styles.css`. Their content is not checked.
   */
  readonly approvedStylesheets?: readonly string[];
  /** AG-03.1: the design system's own metadata (see `SystemMetadata`). */
  readonly meta?: SystemMetadata;
  readonly [key: string]: unknown;
}

/**
 * CE-10.3: what a design-system package gives. It writes its own names, without
 * a prefix, and can only refer to them.
 */
export interface DesignSystemPackage {
  /** The version of this format. */
  readonly format: 1;
  /** `import.meta.url`: paths of files start from this module. */
  readonly url: string;
  /** What the package cannot give itself: the project approves it. */
  readonly needs?: {
    readonly propertyDomains?: Definition['propertyDomains'];
    readonly reset?: 'base';
  };
  readonly tokens?: Readonly<Record<string, unknown>>;
  readonly themes?: Readonly<Record<string, unknown>>;
  readonly conditions?: Readonly<Record<string, unknown>>;
  readonly markers?: readonly string[];
  readonly recipes?: Readonly<Record<string, unknown>>;
  readonly resources?: Readonly<Record<string, ResourceDefinition>>;
}

/** Each entry is the full name of a public one, which keeps its kind. */
export interface PackageOverrides {
  readonly tokens?: Readonly<
    Record<
      string,
      ({ readonly value: unknown } | { readonly ref: string }) & {
        /** Absent: the token keeps its description. */
        readonly meta?: EntityMetadata;
      }
    >
  >;
  readonly conditions?: Readonly<Record<string, unknown>>;
  readonly resources?: Readonly<Record<string, ResourceDefinition>>;
}

/** The identity of a package, in the manifest and in the build report. */
export interface PackageIdentity {
  readonly prefix: string;
  readonly name: string;
  readonly version: string;
  /** Of the data of the package, whatever its place. */
  readonly digest: string;
}

export type ResourceReference<Name extends string = string> = readonly [
  '$resource',
  Name,
];

type ResourceShadowLength =
  | 0
  | '0'
  | import('./config.js').TokenRef<`spacing.${string}`>;
type ResourceColor = import('./config.js').TokenRef<`colors.${string}`>;
type ShadowLayer = Readonly<{
  x: ResourceShadowLength;
  y: ResourceShadowLength;
  blur?: ResourceShadowLength;
  spread?: ResourceShadowLength;
  color: ResourceColor;
  inset?: boolean;
}>;
/** A shadow without `spread` and `inset` is also a `textShadow`. */
type PlainShadow = Omit<ShadowLayer, 'spread' | 'inset'>;
type Angle = `${number}${'deg' | 'grad' | 'rad' | 'turn'}`;
/** A CSS length or percentage such as `'8px'`, or a `spacing` token. */
type Measure =
  | 0
  | '0'
  | `${number}${string}`
  | import('./config.js').TokenRef<`spacing.${string}`>;
/** An offset is measured from the left or top edge, or from the named one. */
type LayerPosition = Readonly<{
  x?:
    | 'left'
    | 'center'
    | 'right'
    | Measure
    | Readonly<{ left: Measure }>
    | Readonly<{ right: Measure }>;
  y?:
    | 'top'
    | 'center'
    | 'bottom'
    | Measure
    | Readonly<{ top: Measure }>
    | Readonly<{ bottom: Measure }>;
}>;
type GradientStops<Position extends string> = readonly [
  GradientStop<Position>,
  GradientStop<Position>,
  ...GradientStop<Position>[],
];
type GradientStop<Position extends string> =
  | ResourceColor
  | Readonly<{
      color: ResourceColor;
      at: Position | 0 | '0' | readonly [Position, Position];
    }>;
type GradientLayer = Readonly<
  { repeating?: boolean } & (
    | {
        type?: 'linear';
        direction?:
          | 'to top'
          | 'to right'
          | 'to bottom'
          | 'to left'
          | 'to top left'
          | 'to top right'
          | 'to bottom left'
          | 'to bottom right'
          | Angle;
        colors: GradientStops<`${number}${string}`>;
      }
    | {
        type: 'radial';
        shape?: 'circle' | 'ellipse';
        extent?:
          | 'closest-side'
          | 'closest-corner'
          | 'farthest-side'
          | 'farthest-corner';
        center?: LayerPosition;
        colors: GradientStops<`${number}${string}`>;
      }
    | {
        type: 'conic';
        from?: Angle;
        center?: LayerPosition;
        colors: GradientStops<Angle | `${number}%`>;
      }
  )
>;

type LayerBox = 'border-box' | 'padding-box' | 'content-box';
type LayerTiling = 'repeat' | 'no-repeat' | 'space' | 'round';
type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';
type PaintLayer = Readonly<{
  /** One gradient, or the name of an `asset` or of a `gradient` that holds one. */
  image?: 'none' | GradientLayer | ResourceReference;
  position?: LayerPosition;
  size?:
    | 'auto'
    | 'cover'
    | 'contain'
    | Readonly<{ width?: 'auto' | Measure; height?: 'auto' | Measure }>;
  repeat?:
    | LayerTiling
    | 'repeat-x'
    | 'repeat-y'
    | Readonly<{ x?: LayerTiling; y?: LayerTiling }>;
  origin?: LayerBox;
}>;
/** The first layer is on top. Only the last one takes a `color`. */
type BackgroundLayer = PaintLayer &
  Readonly<{
    clip?: LayerBox | 'text';
    attachment?: 'scroll' | 'fixed' | 'local';
    blend?: BlendMode;
    color?: ResourceColor;
  }>;
type MaskLayer = PaintLayer &
  Readonly<{
    clip?: LayerBox | 'no-clip';
    composite?: 'add' | 'subtract' | 'intersect' | 'exclude';
  }>;
type FilterAmount = number | `${number}%`;
type FilterFunction =
  | Readonly<{ blur: Measure }>
  | Readonly<{ brightness: FilterAmount }>
  | Readonly<{ contrast: FilterAmount }>
  | Readonly<{ saturate: FilterAmount }>
  | Readonly<{ grayscale: FilterAmount }>
  | Readonly<{ invert: FilterAmount }>
  | Readonly<{ opacity: FilterAmount }>
  | Readonly<{ sepia: FilterAmount }>
  | Readonly<{ hueRotate: Angle }>
  | Readonly<{ dropShadow: PlainShadow }>;
/** `['none']` undoes the property under a condition. */
type ResourceList<Entry> =
  | ResourceReference
  | readonly ['none']
  | readonly [Entry, ...Entry[]];

/** A length or percentage such as `'8px'`, or a `spacing` token. */
type ShapeSize =
  | 0
  | '0'
  | `${number}${string}`
  | import('./config.js').TokenRef<`spacing.${string}`>;
type ShapeRadius = ShapeSize | 'closest-side' | 'farthest-side';
type ShapePoint = readonly [ShapeSize, ShapeSize];
type GeometryBox = ShapeBox | 'fill-box' | 'stroke-box' | 'view-box';
type ShapeBox = 'margin-box' | 'border-box' | 'padding-box' | 'content-box';
type Shape<Box> =
  | Readonly<{
      inset: readonly ShapeSize[];
      round?: readonly ShapeSize[];
      box?: Box;
    }>
  | Readonly<{ circle: ShapeRadius; at?: ShapePoint; box?: Box }>
  | Readonly<{
      ellipse: readonly [ShapeRadius, ShapeRadius];
      at?: ShapePoint;
      box?: Box;
    }>
  | Readonly<{
      polygon: readonly ShapePoint[];
      fillRule?: 'nonzero' | 'evenodd';
      box?: Box;
    }>
  | Readonly<{ box: Box }>
  | 'none';

/** A length or percentage such as `'8px'`, or a `spacing` token of a length. */
type TransformLength = ShapeSize;
type TransformFunction =
  | Readonly<{
      translate:
        | TransformLength
        | readonly [TransformLength, TransformLength]
        | readonly [TransformLength];
    }>
  | Readonly<{ translateX: TransformLength }>
  | Readonly<{ translateY: TransformLength }>
  | Readonly<{ translateZ: TransformLength }>
  | Readonly<{ scale: number | readonly [number, number] | readonly [number] }>
  | Readonly<{ scaleX: number }>
  | Readonly<{ scaleY: number }>
  | Readonly<{ scaleZ: number }>
  | Readonly<{ rotate: string }>
  | Readonly<{ rotateX: string }>
  | Readonly<{ rotateY: string }>
  | Readonly<{ rotateZ: string }>
  | Readonly<{ skewX: string }>
  | Readonly<{ skewY: string }>
  | Readonly<{ perspective: TransformLength }>;

/** A length or percentage such as `'232px'`, or a `sizes` or `spacing` token. */
type FixedTrackSize =
  | 0
  | '0'
  | `${number}${string}`
  | import('./config.js').TokenRef<`${'sizes' | 'spacing'}.${string}`>;
type TrackBreadth = FixedTrackSize | 'auto' | 'min-content' | 'max-content';
type TrackSize =
  | TrackBreadth
  | Readonly<{ min: TrackBreadth; max: TrackBreadth }>
  | Readonly<{ fitContent: FixedTrackSize }>;
type LineNames = Readonly<{ names: readonly string[] }>;
type TrackEntry =
  | TrackSize
  | LineNames
  | Readonly<{
      repeat: number | 'auto-fill' | 'auto-fit';
      tracks: readonly (TrackSize | LineNames)[];
    }>;

export type ResourceDefinition = Readonly<
  {
    visibility?: 'public' | 'private';
  } & (
    | {
        kind: 'shadow';
        value: ResourceList<ShadowLayer>;
      }
    | {
        kind: 'gradient';
        value: ResourceList<GradientLayer>;
      }
    | { kind: 'background'; value: ResourceList<BackgroundLayer> }
    | { kind: 'mask'; value: ResourceList<MaskLayer> }
    | { kind: 'filter'; value: ResourceList<FilterFunction> }
    | { kind: 'transform'; value: ResourceList<TransformFunction> }
    | {
        kind: 'border' | 'font' | 'animation';
        value: ResourceReference | readonly [Readonly<Record<string, unknown>>];
      }
    | {
        kind: 'declarations';
        value: ResourceReference | Readonly<Record<string, unknown>>;
      }
    | {
        kind: 'keyframes';
        value:
          | ResourceReference
          | Readonly<Record<string, Readonly<Record<string, unknown>>>>;
      }
    | {
        kind: 'tracks';
        value:
          | ResourceReference
          | readonly [TrackEntry, ...TrackEntry[]]
          | readonly [Readonly<{ subgrid: readonly (readonly string[])[] }>]
          | readonly ['none'];
      }
    | {
        kind: 'autoTracks';
        value: ResourceReference | readonly [TrackSize, ...TrackSize[]];
      }
    | {
        kind: 'areas';
        value:
          | ResourceReference
          | readonly [readonly string[], ...(readonly string[])[]]
          | readonly ['none'];
      }
    | {
        kind: 'clipShape';
        value: ResourceReference | readonly [Shape<GeometryBox>];
      }
    | {
        kind: 'floatShape';
        value: ResourceReference | readonly [Shape<ShapeBox>];
      }
    | {
        kind: 'dashArray';
        value:
          | ResourceReference
          | readonly [ShapeSize | number, ...(ShapeSize | number)[]]
          | readonly ['none'];
      }
    | { kind: 'global'; value: ResourceReference | GlobalRule }
    | { kind: 'fontFace'; value: ResourceReference | FontFamily }
    | { kind: 'counterStyle'; value: ResourceReference | CounterStyle }
    | { kind: 'asset'; value: ResourceReference | ImageAsset }
    | { kind: 'variable'; value: ResourceReference | HostVariable }
    | {
        /** `[tag, number]` pairs, as `['ss01', 1]` or `['GRAD', 88]`. */
        kind: 'fontFeatures' | 'fontVariations';
        value: ResourceList<readonly [string, number]>;
      }
    | {
        /** The opening and the closing mark of each level. */
        kind: 'quotes';
        value: ResourceList<readonly [string, string]>;
      }
    | {
        kind: 'counter';
        value: ResourceReference | Readonly<{ start?: number; step?: number }>;
      }
    | {
        kind: 'counterGroup';
        value: ResourceList<
          | ResourceReference
          | Readonly<{ counter: ResourceReference; value: number }>
        >;
      }
    | {
        /** What the browser writes where it breaks a word. */
        kind: 'hyphen';
        value: ResourceReference | readonly [string];
      }
    | {
        /** The `id` of a `<marker>` element of the page. */
        kind: 'svgMarker';
        value: ResourceReference | readonly [Readonly<{ id: string }>];
      }
    | {
        /** Two color tokens, for `scrollbarColor`. */
        kind: 'scrollbarColors';
        value:
          | ResourceReference
          | readonly [Readonly<{ thumb: ResourceColor; track: ResourceColor }>];
      }
    | {
        kind: 'content';
        value:
          | ResourceReference
          | readonly [ContentPart, ...ContentPart[]]
          | readonly [
              ContentPart,
              ...ContentPart[],
              /** What a screen reader says instead. `''` for an ornament. */
              Readonly<{ alt: string }>,
            ];
      }
  )
>;

/** CE-09.1: a style on elements. Each class wins over it. */
export type GlobalRule = Readonly<{
  /** `root`, or names of HTML elements, never a selector. */
  elements: readonly [string, ...string[]];
  style: Readonly<Record<string, unknown>>;
}>;

/** One family. A token of `fontFamilies` names it in a list of families. */
export type FontFamily = Readonly<{
  family: string;
  faces: readonly [FontFace, ...FontFace[]];
}>;
/** A keyword such as `'lower-roman'`, or a `counterStyle` resource. */
type CounterStyleName = string | ResourceReference;
export type ContentPart =
  | string
  | Readonly<{ counter: ResourceReference; style?: CounterStyleName }>
  | Readonly<{
      counters: ResourceReference;
      separator: string;
      style?: CounterStyleName;
    }>
  | Readonly<{ quote: 'open' | 'close' | 'no-open' | 'no-close' }>
  | Readonly<{ attr: string }>
  /** An `asset` resource. */
  | Readonly<{ image: ResourceReference }>;
export type FontFace = Readonly<{
  src: readonly [FontSource, ...FontSource[]];
  /** One weight, or the first and the last one of a variable font. */
  weight?: number | readonly [number, number];
  /** One width in percent, or the first and the last one of a variable font. */
  stretch?: number | readonly [number, number];
  style?: 'normal' | 'italic' | 'oblique';
  display?: 'auto' | 'block' | 'swap' | 'fallback' | 'optional';
  unicodeRange?: readonly [`U+${string}`, ...`U+${string}`[]];
}>;
export type FontSource =
  /** The name of an installed font. */
  | Readonly<{ local: string }>
  /** A woff2, woff, ttf or otf file, by its path from the definition. */
  | Readonly<{ file: string }>
  /** An `https:` address whose origin is in `resourceOrigins`. */
  | Readonly<{ url: string }>;

/** An image. An SVG is a document that can hold scripts: `svg` approves it. */
export type ImageAsset = Readonly<
  { svg?: true } & ({ file: string } | { url: string })
>;

/** A custom property that the host defines, such as the one of `next/font`. */
export type HostVariable = Readonly<{
  name: `--${string}`;
  type: 'fontFamily';
}>;

type CounterEnd = number | 'infinite';
/** `listStyleType` takes it as `['$resource', '<name>']`. */
export type CounterStyle = Readonly<
  {
    prefix?: string;
    suffix?: string;
    negative?: string;
    range?: readonly [
      readonly [CounterEnd, CounterEnd],
      ...(readonly [CounterEnd, CounterEnd])[],
    ];
    pad?: readonly [number, string];
    fallback?:
      | 'decimal'
      | 'decimal-leading-zero'
      | 'lower-alpha'
      | 'upper-alpha'
      | 'lower-roman'
      | 'upper-roman'
      | 'lower-greek'
      | 'disc'
      | 'circle'
      | 'square';
  } & (
    | {
        system: 'cyclic' | 'fixed' | 'numeric' | 'alphabetic' | 'symbolic';
        symbols: readonly [string, ...string[]];
      }
    | {
        system: 'additive';
        /** `[weight, symbol]`, the weights going down. */
        additiveSymbols: readonly [
          readonly [number, string],
          ...(readonly [number, string])[],
        ];
      }
  )
>;

export interface MutationTransaction {
  readonly baseRevision: RevisionIdentity;
  readonly mode: 'verified-explicit' | 'watcher' | 'full-discovery';
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly renamed: readonly { readonly from: string; readonly to: string }[];
  /**
   * Optional host-provided source bytes for changed/added paths. The compiler
   * treats these bytes as the source input for this revision and retains them
   * only in the owning project session until that path is changed again.
   */
  readonly sourceOverlays?: readonly SourceOverlay[];
  readonly definition?: Definition;
  readonly config?: ProjectConfigChanges;
  readonly forceFullDiscovery?: boolean;
}

export interface SourceOverlay {
  /** Project-relative POSIX path, also present in changed/added/renamed.to. */
  readonly file: string;
  /** Exact source text supplied by the host for this revision. */
  readonly source: string;
}

export interface ProjectConfigChanges {
  readonly roots?: readonly string[];
  readonly definition?: Definition;
  readonly designSystemFile?: string;
  readonly engineOptions?: EngineOptions;
  readonly useCSSLayers?: boolean;
  readonly auditPolicy?: 'reference' | 'inline';
  readonly targets?: TargetConfig | null;
}

export interface ProjectRevisionResult {
  readonly revision: RevisionIdentity;
  readonly [key: string]: unknown;
}

export interface ProjectGeneration {
  readonly generationId: number;
  readonly artifactRevision: RevisionIdentity | null;
  readonly associationRevision: RevisionIdentity | null;
  readonly artifactDigest: string;
  readonly designSystem: Readonly<{
    systemId: string;
    registryDigest: string | null;
  }> | null;
  readonly publication: Readonly<Record<string, unknown>> | null;
}

export interface ProjectCurrent {
  readonly revision: RevisionIdentity | null;
  readonly generation: ProjectGeneration | null;
}

export interface WatchTransaction {
  readonly mode: 'watcher';
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly renamed: readonly { readonly from: string; readonly to: string }[];
  readonly forceFullDiscovery: boolean;
}

export interface WatcherHandle {
  readonly name: string;
  readonly mode: 'watcher';
  readonly established: boolean;
  readonly startFailures: readonly Readonly<{ root: string; code: string }>[];
  flush(): Promise<ProjectRevisionResult | null>;
  stats(): Readonly<Record<string, number | boolean>>;
  close(): void;
}

export interface WatchOptions {
  readonly debounceMs?: number;
  readonly maxPending?: number;
  readonly onRevision?: (result: ProjectRevisionResult) => void;
  readonly onError?: (error: unknown) => void;
  readonly onResync?: (reason: string, result: ProjectRevisionResult) => void;
}

export interface DiagnosticSource {
  readonly file: string | null;
  readonly line: number | null;
  readonly column: number | null;
  readonly endLine: number | null;
  readonly endColumn: number | null;
  readonly label: string | null;
}

export interface DiagnosticIdentity {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly site: string;
  readonly group: string | null;
  readonly anchor: 'structural' | 'position' | 'entity' | 'private-entity';
  readonly scope: Readonly<
    | { kind: 'file'; file: string }
    | { kind: 'definition' }
    | { kind: 'configuration' }
  >;
  readonly sourceDigest: string | null;
}

export interface DiagnosticDomain {
  readonly domain: Readonly<{
    kind: 'from-diagnostic';
    index: number;
    list: 'fix' | 'expected';
  }>;
  readonly kind:
    | 'value'
    | 'condition'
    | 'pattern'
    | 'pattern-parameter'
    | 'pattern-value'
    | 'property'
    | 'recipe'
    | 'slot'
    | 'variant-axis'
    | 'variant-value'
    | 'token';
  readonly scope: 'consumer-visible';
  readonly complete: boolean;
  readonly total: number;
  readonly truncated: boolean;
}

export interface DiagnosticFix {
  readonly kind: string;
  readonly applicability:
    | 'equivalent'
    | 'valid-choice'
    | 'placeholder'
    | 'not-applicable';
  readonly target: Readonly<Record<string, unknown>>;
  readonly candidates?: DiagnosticDomain;
  readonly prerequisites: readonly string[];
  readonly unavailable: string | null;
}

export interface Diagnostic {
  readonly schemaVersion: 1;
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly phase: string | null;
  readonly rule: string | null;
  readonly message: string;
  readonly source: DiagnosticSource;
  readonly role: string | null;
  readonly context: Readonly<Record<string, unknown>>;
  readonly expected: Readonly<Record<string, unknown>>;
  readonly candidates: readonly Readonly<Record<string, unknown>>[];
  readonly candidatesTotal: number | null;
  readonly candidatesTruncated: boolean;
  readonly candidatesQuery: Readonly<Record<string, unknown>>;
  readonly repair: Readonly<Record<string, unknown>>;
  readonly identity?: DiagnosticIdentity | null;
  readonly cause?: Readonly<{
    class: string | null;
    confidence: 'established' | 'ambiguous' | 'unknown';
    alternatives: readonly string[];
    reason: string;
    exhaustive: boolean;
  }>;
  readonly fixes?: readonly DiagnosticFix[];
  readonly next?: readonly Readonly<{ step: string }>[];
  readonly relations?: readonly never[];
  readonly autofix: null;
  readonly affectedRegion: Readonly<Record<string, unknown>>;
  readonly coverage: Readonly<Record<string, unknown>>;
  readonly revision: RevisionIdentity;
}

export interface DiagnosticsResult {
  readonly documentKind: 'pandamstyle-diagnostics-result';
  readonly schemaVersion: 1;
  readonly revision: RevisionIdentity;
  /**
   * Both fields are `null` when the revision has no design system built from
   * its own definition and configuration (a failed definition or `targets`
   * build); an older build is never reported for it.
   */
  readonly designSystem: Readonly<{
    systemId: string | null;
    registryDigest: string | null;
  }>;
  readonly abiVersion: 1;
  readonly ok: boolean;
  readonly completeness: Readonly<Record<string, unknown>>;
  readonly diagnostics: readonly Diagnostic[];
  readonly diagnosticsTotal: number;
  readonly diagnosticsTruncated: boolean;
  readonly affected: Readonly<Record<string, unknown>>;
  readonly generation: Readonly<Record<string, unknown>>;
  readonly milestones: Readonly<Record<string, boolean>>;
  readonly audit: Readonly<Record<string, unknown>>;
  readonly incremental: Readonly<Record<string, unknown>>;
}

export interface PublicationReceipt {
  readonly projectId: string;
  readonly sessionId: string;
  readonly revision: RevisionIdentity;
  readonly artifactRevision: RevisionIdentity;
  readonly artifactDigest: string;
  readonly associationRevision: RevisionIdentity;
  readonly generationId: number;
  readonly designSystem: DesignSystemIdentity;
  readonly abiVersion: 1;
  readonly publication: Readonly<Record<string, unknown>> | null;
}

export interface CandidateQuery {
  readonly revision: RevisionIdentity;
  readonly category?: string;
  readonly offset?: number;
  readonly limit?: number;
}

export interface CandidateToken {
  readonly tokenId: string;
  readonly category: string | null;
}

export interface CandidateTokenResult {
  readonly revision: RevisionIdentity;
  readonly category: string | null;
  readonly offset: number;
  readonly limit: number;
  readonly total: number;
  readonly truncated: boolean;
  readonly candidates: readonly CandidateToken[];
}

export interface MutationAuditResult {
  readonly revision: RevisionIdentity;
  readonly mode: string;
  readonly audited: boolean;
  readonly discrepancies: readonly Readonly<Record<string, unknown>>[];
  readonly declared: number;
  readonly note?: string;
}

export interface ArtifactResult {
  readonly source: string;
  /** SHA-256 digest of the exact source bytes compiled for this revision. */
  readonly sourceDigest: string;
  readonly javascript: string;
  /** Literal ranges in compiler JS; JavaScript UTF-16 offsets include quotes. */
  readonly generatedImports: readonly GeneratedImportReference[];
  /** Source Map v3 JSON, composed through style, TypeScript and JSX lowering. */
  readonly sourceMap: string | null;
  readonly css: readonly Readonly<{
    file: string;
    content: string;
    sourceMap?: string | null;
  }>[];
  readonly dependencies: readonly string[];
  readonly revision: RevisionIdentity;
  readonly designSystem: Readonly<{
    systemId: string;
    registryDigest: string | null;
  }>;
  readonly abiVersion: 1;
}

export interface GeneratedImportReference {
  readonly start: number;
  readonly end: number;
  readonly kind: 'design-module';
}

export interface AcceptedSnapshotRetentionOptions {
  /** Maximum retained snapshots, including pinned history. Default: 32. */
  readonly maxSnapshots?: number;
  /** Maximum retained serialized UTF-8 payload bytes. Default: 64 MiB. */
  readonly maxBytes?: number;
  /** Maximum live owner pins. Default: 128. */
  readonly maxPins?: number;
}

export interface AcceptedSnapshotFile extends GeneratedArtifactFile {
  readonly sha256: string;
  readonly bytes: number;
}

export interface AcceptedArtifactProvenance {
  readonly snapshotId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly artifactRevision: RevisionIdentity;
  readonly associationRevision: RevisionIdentity;
  /** Revision that actually produced this module's transformed JavaScript. */
  readonly transformedRevision: RevisionIdentity;
  readonly generationId: number;
  readonly artifactDigest: string;
  readonly candidateDigest: string;
  readonly canonicalSetDigest: string;
}

export interface AcceptedModuleArtifact extends Omit<ArtifactResult, 'css'> {
  readonly provenance: AcceptedArtifactProvenance;
}

export interface AcceptedArtifactResult extends ArtifactResult {
  readonly provenance: AcceptedArtifactProvenance;
}

export interface AcceptedSnapshot {
  readonly schemaVersion: 1;
  /** Extracted CSS selector provenance; generated config CSS remains unmapped. */
  readonly cssSourceMap?: string | null;
  /** Opaque compiler-owned identity including session and source association. */
  readonly snapshotId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly artifactRevision: RevisionIdentity;
  readonly associationRevision: RevisionIdentity;
  readonly generationId: number;
  /** Existing digest over all durable publication records; unchanged. */
  readonly artifactDigest: string;
  /** Existing guarded candidate digest; unchanged. */
  readonly candidateDigest: string;
  /** SHA-256 of ordered, length-framed exact UTF-8 canonical five-file bytes. */
  readonly canonicalSetDigest: string;
  /** Existing four-artifact identity from actual committed artifacts.json. */
  readonly artifactSetDigest: string;
  readonly designSystem: DesignSystemIdentity;
  readonly abiVersion: 1;
  readonly files: readonly AcceptedSnapshotFile[];
  readonly moduleArtifacts: readonly AcceptedModuleArtifact[];
}

export interface AcceptedSnapshotPinIdentity {
  readonly pinId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly snapshotId: string;
  /** Consumer owner label; pin capability is scoped to this exact owner. */
  readonly owner: string;
}

export interface AcceptedSnapshotPin extends AcceptedSnapshotPinIdentity {
  readonly snapshot: AcceptedSnapshot;
}

export interface AcceptedSnapshotRetentionStats {
  readonly enabled: boolean;
  readonly maxSnapshots: number;
  readonly maxBytes: number;
  readonly maxPins: number;
  readonly snapshots: number;
  readonly bytes: number;
  readonly pins: number;
}

export interface GeneratedArtifactFile {
  readonly file: string;
  readonly kind:
    | 'design-module'
    | 'declarations'
    | 'manifest'
    | 'css'
    | 'artifact-metadata';
  readonly content: string;
  readonly sourceMap?: string | null;
}

/** A file that the stylesheet names, beside it (CE-09.2). */
export interface GeneratedAsset {
  /** `assets/<digest>.<type>` */
  readonly file: string;
  readonly type: string;
  readonly mime: string;
  readonly sha256: string;
  readonly content: Uint8Array;
}

/** Where the stylesheet loads a kind of file from. */
export interface StylesheetLoads {
  /** Whether its own origin serves one. */
  readonly self: boolean;
  /** The remote origins, sorted. */
  readonly origins: readonly string[];
}

export interface GeneratedArtifactSet {
  /** Present when the stylesheet loads something. */
  readonly loads?: Readonly<{
    font?: StylesheetLoads;
    image?: StylesheetLoads;
  }>;
  readonly assets?: readonly GeneratedAsset[];
  readonly files: readonly GeneratedArtifactFile[];
  readonly revision: RevisionIdentity;
  readonly designSystem: Readonly<{
    systemId: string;
    registryDigest: string | null;
  }>;
  readonly abiVersion: 1;
}

/** The files that the definition names, found or not, as absolute paths. */
export interface ResourceFiles {
  readonly files: readonly string[];
  /** Whether one is not the file that the current design system holds. */
  readonly changed: boolean;
  /**
   * CE-10.3: the files that make the packages of the definition: each
   * `package.json`, and the modules of a package that is not installed. A host
   * loads the definition again when one moves.
   */
  readonly packageFiles: readonly string[];
}

export interface PublicationTicket {
  readonly ticketId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly revision: RevisionIdentity;
  readonly candidateDigest: string;
  readonly state: 'prepared';
}

export interface ProjectSession {
  readonly projectId: string;
  readonly sessionId: string;
  initialize(): Promise<ProjectRevisionResult>;
  applyChanges(
    transaction: MutationTransaction,
  ): Promise<ProjectRevisionResult>;
  validate(
    revision: RevisionIdentity,
  ): Promise<DiagnosticsResult & Readonly<Record<string, unknown>>>;
  compile(revision: RevisionIdentity): Promise<PublicationReceipt>;
  current(): Promise<ProjectCurrent>;
  agentResult(
    revision: RevisionIdentity,
    options?: { candidateLimit?: number },
  ): Promise<DiagnosticsResult | null>;
  candidateTokens(query: CandidateQuery): Promise<CandidateTokenResult>;
  requestFullAudit(
    revision: RevisionIdentity,
  ): Promise<
    Readonly<Record<string, unknown>> & { revision: RevisionIdentity }
  >;
  auditMutationSet(revision: RevisionIdentity): Promise<MutationAuditResult>;
  watch(options?: WatchOptions): Promise<WatcherHandle>;
  readArtifact(
    revision: RevisionIdentity,
    moduleId: string,
  ): Promise<ArtifactResult>;
  readGeneratedArtifacts(
    revision: RevisionIdentity,
  ): Promise<GeneratedArtifactSet>;
  /** Pin a retained accepted association, current or historical, in this session. */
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
  resourceFiles(): Promise<ResourceFiles>;
  preparePublication(revision: RevisionIdentity): Promise<PublicationTicket>;
  commitPrepared(ticket: PublicationTicket): Promise<PublicationReceipt>;
  abortPrepared(ticket: PublicationTicket): Promise<boolean>;
  close(): Promise<void>;
}

export class PmsError extends Error {
  readonly diagnostics: readonly Diagnostic[];
}

export const Codes: Readonly<Record<string, string>>;
export const COMPILER_ABI_VERSION: 1;
export const DIAGNOSTICS_RESULT_KIND: 'pandamstyle-diagnostics-result';
export const DIAGNOSTICS_RESULT_SCHEMA_VERSION: 1;
export function createProjectSession(config: ProjectConfig): ProjectSession;
