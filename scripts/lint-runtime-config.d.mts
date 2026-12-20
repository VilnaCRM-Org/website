// Declaration shim for the sibling ESM module `lint-runtime-config.mjs`, which
// stays plain JavaScript so it runs directly under Node in CI with no build
// step and no node_modules. Types let src/test/unit/lint-runtime-config.test.ts
// import it directly under `allowJs: false`, with no `as unknown as` cast.

export interface LiteralHit {
  filePath: string;
  literal: string;
  envVar?: string;
}

export type CandidatesByVar = Record<string, string[]>;

/** Literal strings that must never appear anywhere under the scanned `out/` directory. */
export const FORBIDDEN_LITERALS: readonly string[];

/** `NEXT_PUBLIC_*` names whose build-environment value must never leak into `out/`. */
export const LEAK_CHECK_ENV_VARS: readonly string[];

/** The four dotenv files `collectLeakCheckCandidates` scans under `cwd`, independently. */
export const PRODUCTION_ENV_FILES: readonly string[];

export function report(message: string): void;
export function reportError(message: string): void;

/** Every file under `dir`, recursively; an empty array when `dir` does not exist. */
export function listFiles(dir: string): string[];

export function findLiteralHits(
  files: readonly string[],
  readFile: (filePath: string) => string,
  literal: string
): LiteralHit[];

/** Parses dotenv-style `KEY=value` text the same way `dotenv`'s own `parse` does. */
export function parseDotenv(contents: string): Record<string, string>;

/** True when `value` contains a `$`, escaped (`\$`) or not -- see the module header. */
export function hasDollar(value: string): boolean;

/**
 * Collects, for every `LEAK_CHECK_ENV_VARS` name, every distinct value it could resolve to
 * from `env` and from each of `PRODUCTION_ENV_FILES` under `cwd`, independently. Throws if
 * any candidate contains a `$`.
 */
export function collectLeakCheckCandidates(
  cwd?: string,
  env?: Readonly<Record<string, string | undefined>>
): CandidatesByVar;

export function scanOutDir(
  outDir: string,
  candidatesByVar?: Readonly<Record<string, readonly string[]>>,
  readFile?: (filePath: string) => string
): LiteralHit[];

/**
 * Scans `outDir` (default `out`), resolved against `cwd` (default `process.cwd()`) via
 * `path.resolve(cwd, outDir)` -- a relative `outDir` is therefore scanned under `cwd`,
 * never under `process.cwd()` when a different `cwd` is passed -- and exits non-zero,
 * naming every hit, if any is found; exits non-zero before scanning if the resolved
 * directory does not exist or is not a directory, and exits non-zero without scanning if
 * a leak-check candidate contains a `$`.
 */
export function run(outDir?: string, cwd?: string): void;
