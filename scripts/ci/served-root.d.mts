// Declaration shim for the sibling ESM module `served-root.mjs`, which stays plain
// JavaScript so it runs directly under Node in CI with no build step and no
// node_modules. Types let the specs under src/test/unit/serving import it under
// `allowJs: false`.

/** The parts of `config/serving-policy.json` the served-root filter reads. */
export interface ServedRootPolicy {
  readonly directories: readonly string[];
  readonly files: readonly string[];
  readonly extensions: readonly string[];
}

export interface RetentionEntry {
  release: string;
  releaseDate: string;
  endOfService: string | null;
  abortedBeforeUserWeight: boolean;
  chunkIndex: string[];
}

export interface RetentionManifestDocument {
  schema: 1;
  predecessorDigest: string | null;
  entries: RetentionEntry[];
}

export interface RetentionPlan {
  manifest: RetentionManifestDocument;
  /** Sorted chunk paths (originals) the image keeps: current plus every retained entry. */
  keepPaths: string[];
  /** Sorted chunk paths (originals) of expired entries that no kept entry indexes. */
  deletePaths: string[];
  /** Release ids that left the window. */
  expired: string[];
}

export interface PlanInput {
  current: { release: string; releaseDate: string; chunkIndex: readonly string[] };
  predecessorManifest: unknown;
  predecessorDigest: string | null;
  /** The recorded rollout completion; closes the predecessor's open entry. Never guessed. */
  predecessorEndOfService?: string | null;
  /** Marks the closed entry as aborted before any user weight. */
  predecessorAborted?: boolean;
  now: string;
  windowDays?: number;
  minPrevious?: number;
}

export interface VerifyInput {
  listing: readonly string[];
  allowListedCurrent: readonly string[];
  manifest: RetentionManifestDocument;
  routeTargets: readonly string[];
  denyRewriteSources: readonly string[];
  requireSiblings?: boolean;
  allowList: AllowList;
}

export interface PredecessorInput {
  dir: string;
  manifest: unknown;
  digest: string;
  endOfService: string | null;
  aborted: boolean;
}

export interface BuildInput {
  outDir: string;
  destDir: string;
  manifestPath: string;
  release: string;
  releaseDate: string;
  now: string;
  policy: unknown;
  routes: unknown;
  predecessor?: PredecessorInput | null;
  requireSiblings?: boolean;
}

export interface BuildResult {
  errors: string[];
  manifest: RetentionManifestDocument;
  listing: string[];
  plan: RetentionPlan;
}

export interface ParsedArguments {
  outDir: string;
  destDir: string;
  manifestPath: string;
  release: string;
  releaseDate: string;
  now: string | null;
  policyPath: string | null;
  routesPath: string | null;
  requireSiblings: boolean;
  predecessor: {
    dir: string;
    manifestPath: string;
    digest: string;
    endOfService: string | null;
    aborted: boolean;
  } | null;
}

export interface CliEnvironment {
  cwd: string;
  now: () => string;
  defaultPolicyPath: string;
  defaultRoutesPath: string;
}

/** The usage line of the CLI. */
export const USAGE: string;

export declare const Annotation: {
  /** A GitHub `::error::` workflow command with the message escaped. */
  error(message: string): string;
};

export declare const UriPath: {
  isSafe(value: unknown): boolean;
  extension(value: string): string;
};

export declare const Siblings: {
  originalOf(value: string): string | null;
  of(value: string): string[];
  isCompressible(value: string): boolean;
};

export declare const Timestamp: {
  /**
   * Epoch milliseconds of a canonical UTC date-time: the `toISOString()` form, with or
   * without `.000` (`2026-12-20T00:00:00Z`). Offsets such as `+02:00`, other precisions and
   * non-canonical spellings throw.
   */
  parse(value: unknown, label: string): number;
};

export interface AllowListInstance {
  /** The exact files of the policy, sorted. */
  readonly files: string[];
  /** Whether an original (not a `.br` / `.gz` sibling) is served. */
  isServed(value: string): boolean;
  /** Whether a path is a served original or the sibling of one. */
  isKept(value: string): boolean;
}

export declare const AllowList: {
  new (policy: unknown): AllowListInstance;
  readonly prototype: AllowListInstance;
};
export type AllowList = AllowListInstance;

export declare const ChunkIndex: {
  isChunk(value: string): boolean;
  of(paths: readonly string[]): string[];
  validate(value: unknown, label: string): string[];
};

export declare const RetentionManifest: {
  parse(value: unknown): RetentionManifestDocument;
};

export declare const RetentionPlanner: {
  plan(input: PlanInput): RetentionPlan;
};

export declare const ServedRoutes: {
  of(routes: unknown, unrouted?: readonly string[]): { sources: string[]; targets: string[] };
  denySources(files: readonly string[], sources: readonly string[]): string[];
};

export declare const ListingVerifier: {
  verify(input: VerifyInput): string[];
};

export declare const ServedRootBuilder: {
  build(input: BuildInput): BuildResult;
};

export declare const CliArguments: {
  parse(argv: readonly string[]): ParsedArguments;
};

export declare const ServedRootCli: {
  run(argv: readonly string[], environment: CliEnvironment): { code: number; lines: string[] };
};
