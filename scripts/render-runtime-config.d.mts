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

/** Throws, naming the offending key, if RUNTIME_ENVIRONMENT=production and `config.graphqlApiUrl` or any `config.tracePropagationTargets` entry resolves to a loopback host. */
export function assertNoProductionLoopback(
  config: RuntimeConfig,
  env: Readonly<Record<string, string | undefined>>
): void;

/** Throws if `targetDir` is empty, `.`, equals `sourceDir`, contains it, sits inside it, or equals/is an ancestor of the process's own current directory. */
export function assertSafeTargetDir(sourceDir: string, targetDir: string): void;

/** Empties `targetDir` and copies `sourceDir` into it; exits non-zero if `sourceDir` is missing. */
export function copyBuildOutput(sourceDir: string, targetDir: string): void;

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
  env?: Readonly<Record<string, string | undefined>>;
}

export function run(options?: RunOptions): void;
