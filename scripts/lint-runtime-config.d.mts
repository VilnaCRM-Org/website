// Declaration shim for the sibling ESM module `lint-runtime-config.mjs`, which
// stays plain JavaScript so it runs directly under Node in CI with no build
// step and no node_modules. Types let src/test/unit/lint-runtime-config.test.ts
// import it under `allowJs: false`.

export interface LiteralHit {
  filePath: string;
  literal: string;
  envVar?: string;
}

/** Literal strings that must never appear anywhere under the scanned `out/` directory. */
export const FORBIDDEN_LITERALS: readonly string[];

/** `NEXT_PUBLIC_*` names whose build-environment value must never leak into `out/`. */
export const LEAK_CHECK_ENV_VARS: readonly string[];

export function report(message: string): void;
export function reportError(message: string): void;

/** Every file under `dir`, recursively; an empty array when `dir` does not exist. */
export function listFiles(dir: string): string[];

export function findLiteralHits(
  files: readonly string[],
  readFile: (filePath: string) => string,
  literal: string
): LiteralHit[];

export function scanOutDir(
  outDir: string,
  env?: Readonly<Record<string, string | undefined>>,
  readFile?: (filePath: string) => string
): LiteralHit[];

/** Scans `outDir` (default `out`) and exits non-zero, naming every hit, if any is found; exits non-zero before scanning if `outDir` does not exist or is not a directory. */
export function run(outDir?: string): void;
