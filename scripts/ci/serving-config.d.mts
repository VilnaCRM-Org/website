// Declaration shim for the sibling ESM module `serving-config.mjs`, which stays plain
// JavaScript so it runs directly under Node in CI with no build step. Types let
// src/test/unit/serving/serving-config.test.ts import it under `allowJs: false`.

export const ERROR_PATH_PAGE: '/__errors/404-page';
export const ERROR_PATH_STATIC: '/__errors/404-static';
export const UNROUTED_PATH: '/__unrouted';
export const HEALTH_PATH: '/health';
export const UNMAPPED_ROUTES: readonly string[];
export const SECURITY_HEADER_NAMES: readonly string[];
export const FORBIDDEN_EXTENSIONS: readonly string[];
export const SERVING_INPUTS: Readonly<{ policy: string; routes: string; securityHeaders: string }>;
export const SERVING_COMPOSE: 'docker-compose.serving.yml';
export const SERVING_OUTPUTS: Readonly<{ toml: string; html: string; edge: string }>;
export const GENERATED_NOTICE: string;

export interface CacheClass {
  readonly source: string;
  readonly cacheControl: string;
}

export interface UncachedClass {
  readonly sources: readonly string[];
  readonly cacheControl: string;
}

export interface NotFoundCopy {
  readonly lang: string;
  readonly heading: string;
  readonly message: string;
  readonly linkText: string;
  readonly linkHref: string;
}

export interface NotFoundPolicy {
  readonly status: 404;
  readonly contentType: string;
  readonly charset: string;
  readonly cacheControl: string;
  readonly hashedMissCacheControl: string;
  readonly title: string;
  readonly copies: readonly NotFoundCopy[];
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

export interface ServingPolicyInstance {
  readonly directories: readonly string[];
  readonly files: readonly string[];
  readonly extensions: readonly string[];
  readonly cacheClasses: {
    readonly revalidate: CacheClass;
    readonly immutable: CacheClass;
    readonly uncached: UncachedClass;
  };
  readonly notFound: NotFoundPolicy;
  readonly server: ServerPolicy;
  isAllowedFile(requestPath: string): boolean;
  readonly page404Path: string;
}

export declare const ServingPolicy: {
  new (raw: unknown): ServingPolicyInstance;
  readonly prototype: ServingPolicyInstance;
};
export type ServingPolicy = ServingPolicyInstance;

export declare const RewriteSources: {
  forRoute(route: string): string[];
  denied(files: readonly string[], sources: Iterable<string>): string[];
};

export interface HeaderSetInstance {
  readonly security: ReadonlyArray<readonly [string, string]>;
  rules(): HeaderRule[];
}

export declare const HeaderSet: {
  new (securityHeaders: unknown, policy: ServingPolicyInstance): HeaderSetInstance;
  readonly prototype: HeaderSetInstance;
};
export type HeaderSet = HeaderSetInstance;

export interface RewriteTableInstance {
  readonly routes: readonly RewriteEntry[];
  readonly denied: readonly RewriteEntry[];
  entries(): RewriteEntry[];
}

export declare const RewriteTable: {
  new (routes: unknown, policy: ServingPolicyInstance): RewriteTableInstance;
  readonly prototype: RewriteTableInstance;
};
export type RewriteTable = RewriteTableInstance;

type TomlScalar = string | number | boolean;
type TomlEntries = ReadonlyArray<readonly [string, TomlScalar]>;

export interface TomlWriterInstance {
  string(value: string): string;
  value(value: TomlScalar): string;
  key(name: string): string;
  pairs(entries: TomlEntries): string;
  table(name: string, entries: TomlEntries): string;
  arrayTable(name: string, entries: TomlEntries): string;
}

export declare const TomlWriter: {
  new (): TomlWriterInstance;
  readonly prototype: TomlWriterInstance;
};
export type TomlWriter = TomlWriterInstance;

export interface YamlWriterInstance {
  scalar(value: TomlScalar): string;
  key(name: string): string;
  lines(value: Readonly<Record<string, unknown>>, indent?: number): string[];
  document(value: Readonly<Record<string, unknown>>): string;
}

export declare const YamlWriter: {
  new (): YamlWriterInstance;
  readonly prototype: YamlWriterInstance;
};
export type YamlWriter = YamlWriterInstance;

export interface EdgeConfigInstance {
  value(): Record<string, unknown>;
  render(): string;
}

export declare const EdgeConfig: {
  new (policy: ServingPolicyInstance, headers: HeaderSetInstance): EdgeConfigInstance;
  readonly prototype: EdgeConfigInstance;
};
export type EdgeConfig = EdgeConfigInstance;

export interface NotFoundDocumentInstance {
  copy(copy: NotFoundCopy, level: number): string;
  render(): string;
}

export declare const NotFoundDocument: {
  new (notFound: NotFoundPolicy): NotFoundDocumentInstance;
  readonly prototype: NotFoundDocumentInstance;
};
export type NotFoundDocument = NotFoundDocumentInstance;

export interface ServingConfigGeneratorInstance {
  generate(): { toml: string; html: string; edge: string };
}

export declare const ServingConfigGenerator: {
  new (inputs: {
    policy: unknown;
    routes: unknown;
    securityHeaders: unknown;
  }): ServingConfigGeneratorInstance;
  readonly prototype: ServingConfigGeneratorInstance;
};
export type ServingConfigGenerator = ServingConfigGeneratorInstance;

export interface ServingConfigResult {
  readonly ok: boolean;
  readonly notes: string[];
  readonly errors: string[];
}

export function runServingConfig(options: { root: string; check?: boolean }): ServingConfigResult;

export declare const ComposeContract: {
  problems(composeText: string, server: ServerPolicy): string[];
};

export declare const Annotation: {
  /** A GitHub `::error::` workflow command with `%`, CR and LF escaped. */
  error(message: string): string;
  /** The same as a `::warning::` command. */
  warning(message: string): string;
};
