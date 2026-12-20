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

export class Annotation {
  /** A GitHub `::error::` workflow command with the message escaped. */
  static error(message: string): string;
}

export class UriPath {
  static isSafe(value: unknown): boolean;
  static extension(value: string): string;
}

export class Siblings {
  static originalOf(value: string): string | null;
  static of(value: string): string[];
  static isCompressible(value: string): boolean;
}

export class Timestamp {
  /** Epoch milliseconds of a strict ISO 8601 date-time. Throws otherwise. */
  static parse(value: unknown, label: string): number;
}

export class AllowList {
  constructor(policy: unknown);
  /** The exact files of the policy, sorted. */
  get files(): string[];
  /** Whether an original (not a `.br` / `.gz` sibling) is served. */
  isServed(value: string): boolean;
  /** Whether a path is a served original or the sibling of one. */
  isKept(value: string): boolean;
}

export class ChunkIndex {
  static isChunk(value: string): boolean;
  static of(paths: readonly string[]): string[];
  static validate(value: unknown, label: string): string[];
}

export class RetentionManifest {
  static parse(value: unknown): RetentionManifestDocument;
}

export class RetentionPlanner {
  static plan(input: PlanInput): RetentionPlan;
}

export class ServedRoutes {
  static of(
    routes: unknown,
    unrouted?: readonly string[]
  ): { sources: string[]; targets: string[] };
  static denySources(files: readonly string[], sources: readonly string[]): string[];
}

export class ListingVerifier {
  static verify(input: VerifyInput): string[];
}

export class ServedRootBuilder {
  static build(input: BuildInput): BuildResult;
}

export class CliArguments {
  static parse(argv: readonly string[]): ParsedArguments;
}

export class ServedRootCli {
  static run(
    argv: readonly string[],
    environment: CliEnvironment
  ): { code: number; lines: string[] };
}
