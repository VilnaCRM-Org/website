// Declaration shim for the sibling ESM module `render-runtime-config.mjs`,
// which stays plain JavaScript so it runs directly under Node at container
// start with no build step and no node_modules. Types let
// src/test/unit/render-runtime-config.test.ts import it under `allowJs: false`.

import type { RuntimeConfig } from '../src/config/runtime/types.ts';
import type { RuntimeConfigCandidate } from '../src/config/runtime/from-env.ts';

export function report(message: string): void;
export function reportError(message: string): void;

/** Reads the raw, UNVALIDATED candidate from RUNTIME_*; only `run`'s internal call to `validateRuntimeConfig` produces a trusted `RuntimeConfig`. */
export function buildRuntimeConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>
): RuntimeConfigCandidate;

/** Throws, naming the offending key, if RUNTIME_ENVIRONMENT=production and `config.graphqlApiUrl`, `config.flagsUrl` or any `config.tracePropagationTargets` entry resolves to a loopback host. */
export function assertNoProductionLoopback(
  config: RuntimeConfig,
  env: Readonly<Record<string, string | undefined>>
): void;

/** Throws if `targetDir` is empty, `.`, equals `sourceDir`, contains it, sits inside it, or equals/is an ancestor of the process's own current directory. */
export function assertSafeTargetDir(sourceDir: string, targetDir: string): void;

/**
 * Renders `sourceDir` into `targetDir` via a staging directory inside it, never modifying
 * `sourceDir` (it calls `assertSafeTargetDir` first and throws on an unsafe target); the destination only changes once every document rendered. Returns the
 * number of documents rendered; exits non-zero if `sourceDir` is missing.
 */
export function renderToTarget(sourceDir: string, targetDir: string, config: RuntimeConfig): number;

/** The result of reading a runtime-config JSON file: the unvalidated candidate and the guard-only `environment`. */
export interface ConfigFileContents {
  candidate: Partial<Record<keyof RuntimeConfigCandidate, unknown>>;
  environment: string | undefined;
}

/** Reads the mounted runtime-config JSON file; throws on an unreadable/invalid file, a non-object, an unknown key or a non-string `environment`. Does not validate the fields: pass `candidate` to the schema. */
export function readConfigFile(filePath: string): ConfigFileContents;

export interface CliOptions {
  sourceDir?: string;
  targetDir?: string;
  configFile?: string;
}

/** Parses `--source`, `--dest`, `--config-file` (and `--flag=value`) plus the legacy positional `<source> <dest>`; throws on an unknown flag, a missing value or extra positionals. */
export function parseCliArgs(argv: readonly string[]): CliOptions;

/** Every `.html` file under `dir`, recursively. */
export function listHtmlFiles(dir: string): string[];

export function countRuntimeConfigBlocks(html: string): number;

/** Rewrites the single runtime-config data block; throws, naming `filePath`, unless exactly one exists before and after. */
export function renderDocument(html: string, config: RuntimeConfig, filePath: string): string;

/** Renders every HTML document under `targetDir`; returns the count rendered. */
export function renderAll(targetDir: string, config: RuntimeConfig): number;

export interface RunOptions {
  sourceDir?: string;
  targetDir?: string;
  /** Path of a runtime-config JSON file; wins over RUNTIME_* env. Defaults to `env.RUNTIME_CONFIG_FILE`. */
  configFile?: string;
  env?: Readonly<Record<string, string | undefined>>;
}

export function run(options?: RunOptions): void;

/** CLI entry: parses `argv` (without node/script) and runs; exits non-zero on a bad command line. */
export function main(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>
): void;
