// Declaration shim for the sibling ESM module `serving-toml.mjs`, which stays plain
// JavaScript so it runs directly under Node in CI with no build step.

export interface TomlHeaderRule {
  readonly source: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface HeaderRulesInstance {
  readonly rules: readonly TomlHeaderRule[];
  /** The configured response headers of a path, by lower-case name. */
  of(requestPath: string): Record<string, string>;
}

export declare const HeaderRules: {
  new (rules: readonly TomlHeaderRule[]): HeaderRulesInstance;
  readonly prototype: HeaderRulesInstance;
};
export type HeaderRules = HeaderRulesInstance;

export interface ParsedServingToml {
  readonly general: Readonly<Record<string, string | number | boolean>>;
  readonly rewrites: ReadonlyArray<{ readonly source: string; readonly destination: string }>;
  readonly headers: HeaderRulesInstance;
}

export declare const ServingToml: {
  parse(text: string): ParsedServingToml;
  /** Request path to served document, without the rewrites that only deny a path. */
  routeMap(text: string): Record<string, string>;
};
