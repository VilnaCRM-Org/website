// Declaration shim for the sibling ESM module `serving-config.mjs`, which stays plain
// JavaScript so it runs directly under Node in CI with no build step. Types let
// src/test/unit/serving/serving-config.test.ts import it under `allowJs: false`.

export const ERROR_PATH_PAGE: '/__errors/404-page';
export const ERROR_PATH_STATIC: '/__errors/404-static';
export const UNROUTED_PATH: '/__unrouted';
export const UNMAPPED_ROUTES: readonly string[];
export const SECURITY_HEADER_NAMES: readonly string[];
export const FORBIDDEN_EXTENSIONS: readonly string[];
export const SERVING_INPUTS: Readonly<{ policy: string; routes: string; securityHeaders: string }>;
export const SERVING_OUTPUTS: Readonly<{ toml: string; html: string; edge: string }>;
export const GENERATED_NOTICE: string;

export interface CacheClass {
  readonly source: string;
  readonly cacheControl: string;
}

export interface NotFoundPolicy {
  readonly status: 404;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly hashedMissCacheControl: string;
  readonly title: string;
  readonly heading: string;
  readonly message: string;
  readonly linkText: string;
  readonly linkHref: string;
  readonly background: string;
  readonly foreground: string;
}

export interface ServerPolicy {
  readonly port: number;
  readonly root: string;
  readonly configDir: string;
}

export interface RewriteEntry {
  readonly source: string;
  readonly destination: string;
}

export interface HeaderRule {
  readonly source: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
}

export class ServingPolicy {
  constructor(raw: unknown);
  readonly directories: readonly string[];
  readonly files: readonly string[];
  readonly extensions: readonly string[];
  readonly cacheClasses: { readonly revalidate: CacheClass; readonly immutable: CacheClass };
  readonly notFound: NotFoundPolicy;
  readonly server: ServerPolicy;
  isAllowedFile(requestPath: string): boolean;
  readonly page404Path: string;
}

export class RewriteSources {
  static forRoute(route: string): string[];
  static denied(files: readonly string[], sources: Iterable<string>): string[];
}

export class HeaderSet {
  constructor(securityHeaders: unknown, policy: ServingPolicy);
  readonly security: ReadonlyArray<readonly [string, string]>;
  rules(): HeaderRule[];
}

export class RewriteTable {
  constructor(routes: unknown, policy: ServingPolicy);
  readonly routes: readonly RewriteEntry[];
  readonly denied: readonly RewriteEntry[];
  entries(): RewriteEntry[];
}

export class TomlWriter {
  string(value: string): string;
  value(value: string | number | boolean): string;
  key(name: string): string;
  pairs(entries: ReadonlyArray<readonly [string, string | number | boolean]>): string;
  table(name: string, entries: ReadonlyArray<readonly [string, string | number | boolean]>): string;
  arrayTable(
    name: string,
    entries: ReadonlyArray<readonly [string, string | number | boolean]>
  ): string;
}

export class YamlWriter {
  scalar(value: string | number | boolean): string;
  key(name: string): string;
  lines(value: Readonly<Record<string, unknown>>, indent?: number): string[];
  document(value: Readonly<Record<string, unknown>>): string;
}

export class EdgeConfig {
  constructor(policy: ServingPolicy, headers: HeaderSet);
  value(): Record<string, unknown>;
  render(): string;
}

export class NotFoundDocument {
  constructor(notFound: NotFoundPolicy);
  render(): string;
}

export class ServingConfigGenerator {
  constructor(inputs: { policy: unknown; routes: unknown; securityHeaders: unknown });
  generate(): { toml: string; html: string; edge: string };
}

export interface ServingConfigResult {
  readonly ok: boolean;
  readonly notes: string[];
  readonly errors: string[];
}

export function runServingConfig(options: { root: string; check?: boolean }): ServingConfigResult;
