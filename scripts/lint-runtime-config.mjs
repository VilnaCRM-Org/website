import fs from 'node:fs';
import path from 'node:path';

// Defence-in-depth for S19.1 (docs/runtime-config.md): the GraphQL endpoint,
// Sentry DSN/sample-rate, analytics id and trace-propagation targets are no
// longer read through `process.env.NEXT_PUBLIC_*` in application code, so
// Next's static export has nothing left to inline for them. This gate proves
// that structural guarantee rather than trusting it: it scans the built
// `out/` directory, before the container-start render step runs, for the
// literal legacy origin, for the removed continuous-deployment header name
// (`NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER` and the `aws-cf-cd-` header it
// sent, WEB-FR-4) and for the literal value of any of those env vars Next
// would actually inline at build time, and fails if any of them leaked in.
//
// The flags endpoint and the optional legacy GraphQL endpoint the S19.1
// schema will grow in story S19.8b (T19.8.6) are intentionally not checked
// here — they do not exist yet. Widening this list to cover them is that
// story's job, not this one's.
//
// "The value Next would inline" is not just `process.env` at scan time: a real
// `next build` reads `.env.production.local`, `.env.local`, `.env.production`
// and `.env` (in that precedence, with the real process environment always
// winning over every file, and `${VAR}`/`$VAR` references expanded the way
// dotenv-expand resolves them) through `@next/env`'s `loadEnvConfig`. The CI
// job that runs this scan (`.github/workflows/build-artifact.yml`'s
// `build-artifact`) never runs a host `bun install`, so neither `@next/env`
// nor `dotenv`/`dotenv-expand` is resolvable from the plain `node` invocation
// that runs this script there -- only the dev-container image's
// `node_modules` carries them, and that container never runs this scan. A
// dependency that silently fell back to "skip the dotenv files" on an import
// failure would make the gate quietly vacuous in exactly the CI job it exists
// to guard, which is worse than never having it, so this file reimplements
// dotenv's own line-parsing (`LINE`, ported from `node_modules/dotenv`'s
// `parse`) and dotenv-expand's variable-expansion semantics with
// `node:fs`/`node:path` alone, the same dependency-free constraint
// `lint-pins`/`lint-placeholders` are held to (CLAUDE.md, "Code Quality").
// Unlike dotenv-expand itself, an expansion that cannot be resolved for one
// of the six `LEAK_CHECK_ENV_VARS` fails the gate closed instead of silently
// substituting an empty string -- see `resolveLeakCheckVars` below.

export const FORBIDDEN_LITERALS = [
  'api.vilnacrm.com',
  'NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER',
  'aws-cf-cd-',
];

export const LEAK_CHECK_ENV_VARS = [
  'NEXT_PUBLIC_GRAPHQL_API_URL',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_DEVELOPMENT_API_URL',
  'NEXT_PUBLIC_SENTRY_DSN',
  'NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE',
  'NEXT_PUBLIC_GA_MEASUREMENT_ID',
];

export function report(message) {
  process.stdout.write(`${message}\n`);
}

export function reportError(message) {
  process.stderr.write(`${message}\n`);
}

export function listFiles(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries.flatMap(entry => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listFiles(fullPath);
    }
    return entry.isFile() ? [fullPath] : [];
  });
}

export function findLiteralHits(files, readFile, literal) {
  return files
    .filter(filePath => readFile(filePath).includes(literal))
    .map(filePath => ({ filePath, literal }));
}

// A short scalar — a sample rate ("0.1"), a locale code ("en"), a flag ("1") — is near
// guaranteed to appear somewhere in a production bundle by coincidence (a CSS value, a
// generated id, an unrelated numeric literal), so flagging it as a leak is a false
// positive, not a finding. Only a value shaped like a URL/host, or long enough that a
// coincidental substring match is implausible, is worth flagging.
const MIN_SCALAR_LEAK_LENGTH = 8;
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
// The final label must be alphabetic (a TLD), not just any dot-separated group — otherwise
// a bare decimal such as "0.1" (a sample rate) reads as a two-label host and gets flagged.
const HOST_LIKE_PATTERN =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i;

function isLeakCheckworthy(value) {
  return (
    value.length >= MIN_SCALAR_LEAK_LENGTH ||
    URL_SCHEME_PATTERN.test(value) ||
    HOST_LIKE_PATTERN.test(value)
  );
}

// The precedence order a real `next build` resolves dotenv files in for the
// production mode `make build-out` always builds: `.env.production.local` and
// `.env.local` are gitignored (`.env*.local`) and so normally absent from a CI
// checkout, but a local machine or a future workflow could still carry one, and
// the first file in this list to declare a key wins over every later one.
export const PRODUCTION_ENV_FILES = [
  '.env.production.local',
  '.env.local',
  '.env.production',
  '.env',
];

// Ported verbatim (structure and intent, not just output) from `parse` in the
// installed `node_modules/dotenv/lib/main.js` (v17.4.2) -- the same `LINE`
// regex dotenv itself uses, run with the `g`/`m` flags over the WHOLE file
// contents rather than split into lines first. That distinction is load-
// bearing: the quoted alternatives (`'(?:\\'|[^'])*'` etc.) allow `[^']`/
// `[^"]`/`` [^`] `` to match a literal newline, so a double- or single-quoted
// value that spans multiple physical lines is read in full, to its closing
// quote, instead of being cut off at the first line break the way a
// line-by-line scan would cut it off. The alternation `=` / `: ` (colon
// followed by at least one space) is dotenv's own "colon form" of an
// assignment. A line with neither matches nothing and is skipped.
const LINE =
  /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

// A minimal, dependency-free `KEY=value` parser -- see the module header for why
// this does not import `dotenv` for it. Quotes and inline comments are resolved
// exactly as dotenv's own `parse` resolves them: a matching pair of quotes is
// stripped, `\n`/`\r` escapes are expanded only inside a double-quoted value,
// and an unquoted value's trailing `# comment` is excluded by the regex itself
// (its unquoted alternative is `[^#\r\n]+`). This does not resolve `${VAR}`/
// `$VAR` references -- that is `expandDotenvValue` below's job, run only over
// the six `LEAK_CHECK_ENV_VARS` once every file has been parsed and merged.
export function parseDotenv(contents) {
  const parsed = {};
  const normalized = contents.replace(/\r\n?/g, '\n');
  LINE.lastIndex = 0;
  let match;
  while ((match = LINE.exec(normalized)) !== null) {
    const key = match[1];
    let value = (match[2] || '').trim();
    const maybeQuote = value[0];
    value = value.replace(/^(['"`])([\s\S]*)\1$/, '$2');
    if (maybeQuote === '"') {
      value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    }
    parsed[key] = value;
  }
  return parsed;
}

// Resolves every `${VAR}` and bare `$VAR` reference (dotenv-expand's two reference forms;
// its `-`/`:-`/`+`/`:+` default-value operators are out of scope -- none of the six
// `LEAK_CHECK_ENV_VARS` or the dotenv files in this repository use them, and adding
// untested support for a form nothing exercises is exactly the gold-plating CLAUDE.md
// warns against) in `value` against `lookup(name)`, which the caller wires to the merged
// dotenv map plus the real process environment with process environment winning --
// "process env wins" per dotenv-expand's own semantics. Unlike dotenv-expand itself, a
// reference `lookup` cannot resolve is reported as `{ ok: false, missingVar }` instead of
// silently substituting an empty string: `resolveLeakCheckVars` below turns that into a
// fail-closed error for one of the six leak-check variables rather than inlining a guessed
// value. `MAX_EXPANSION_PASSES` guards against a `lookup` whose own replacement contains
// the same unresolved reference it was asked to resolve -- not reachable through
// `resolveLeakCheckVars`, whose per-key cycle guard already prevents that, but this
// function is also exported and callable with an arbitrary `lookup`.
const EXPANSION_PATTERN =
  /(?<!\\)\$\{([A-Za-z_][A-Za-z0-9_]*)\}|(?<!\\)\$([A-Za-z_][A-Za-z0-9_]*)/g;
const MAX_EXPANSION_PASSES = 100;

export function expandDotenvValue(value, lookup) {
  let result = value;
  EXPANSION_PATTERN.lastIndex = 0;
  let match;
  let pass = 0;
  while ((match = EXPANSION_PATTERN.exec(result)) !== null) {
    const key = match[1] ?? match[2];
    if (++pass > MAX_EXPANSION_PASSES) {
      return { ok: false, missingVar: key };
    }

    const replacement = lookup(key);
    if (replacement === undefined) {
      return { ok: false, missingVar: key };
    }

    result =
      result.slice(0, match.index) + replacement + result.slice(match.index + match[0].length);
    EXPANSION_PATTERN.lastIndex = 0;
  }
  return { ok: true, value: result.replace(/\\\$/g, '$') };
}

// Resolves every `LEAK_CHECK_ENV_VARS` entry sourced from `mergedRaw` (the merged, still-
// unexpanded dotenv map) against `expandDotenvValue`, with a reference to another key
// looked up first in `env` (the real process environment -- "process env wins"), then in
// `mergedRaw` itself (resolved recursively, so one file-sourced variable can reference
// another), matching dotenv-expand's own merged-map-plus-process-env lookup order. A
// reference that resolves to neither -- and a reference cycle, which this guards against
// explicitly rather than looping forever -- is unresolved.
function resolveLeakCheckVars(mergedRaw, env) {
  const resolved = {};
  const cache = new Map();
  const resolving = new Set();

  function resolve(key) {
    if (Object.prototype.hasOwnProperty.call(env, key)) return { ok: true, value: env[key] };
    if (cache.has(key)) return cache.get(key);
    if (!Object.prototype.hasOwnProperty.call(mergedRaw, key))
      return { ok: false, missingVar: key };
    if (resolving.has(key)) return { ok: false, missingVar: key };

    resolving.add(key);
    const outcome = expandDotenvValue(mergedRaw[key], name => {
      const looked = resolve(name);
      return looked.ok ? looked.value : undefined;
    });
    resolving.delete(key);
    cache.set(key, outcome);
    return outcome;
  }

  for (const name of LEAK_CHECK_ENV_VARS) {
    if (Object.prototype.hasOwnProperty.call(env, name)) continue;
    if (!Object.prototype.hasOwnProperty.call(mergedRaw, name)) continue;

    const outcome = resolve(name);
    if (!outcome.ok) {
      throw new Error(
        `cannot resolve runtime-config value for ${name}: its dotenv value references ` +
          `"${outcome.missingVar}", which is not defined in process.env or any of ` +
          `${PRODUCTION_ENV_FILES.join(', ')}. Refusing to guess a value for a ` +
          'runtime-config leak check -- set the variable, or fix the expansion.'
      );
    }
    resolved[name] = outcome.value;
  }

  return resolved;
}

// The env the static export is actually built against: every `PRODUCTION_ENV_FILES`
// entry present under `cwd`, merged highest-precedence-first, with `env` (the real
// process environment) overriding every file and every `${VAR}`/`$VAR` reference
// expanded with dotenv-expand semantics -- the same rules `@next/env`'s
// `loadEnvConfig` applies for a production build, so this gate sees exactly the
// values Next would have inlined rather than only whatever the invoking shell
// happened to export.
export function loadProductionDotenv(cwd = process.cwd(), env = process.env) {
  const mergedRaw = {};
  for (const file of PRODUCTION_ENV_FILES) {
    const full = path.join(cwd, file);
    if (!fs.existsSync(full)) continue;
    const parsed = parseDotenv(fs.readFileSync(full, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (!(key in mergedRaw)) mergedRaw[key] = value;
    }
  }

  return { ...mergedRaw, ...env, ...resolveLeakCheckVars(mergedRaw, env) };
}

export function scanOutDir(outDir, env = process.env, readFile = p => fs.readFileSync(p, 'utf8')) {
  const files = listFiles(outDir);
  const hits = [];

  for (const literal of FORBIDDEN_LITERALS) {
    hits.push(...findLiteralHits(files, readFile, literal));
  }

  for (const name of LEAK_CHECK_ENV_VARS) {
    const value = env[name];
    if (value && isLeakCheckworthy(value)) {
      hits.push(...findLiteralHits(files, readFile, value).map(hit => ({ ...hit, envVar: name })));
    }
  }

  return hits;
}

// `scanOutDir` (via `listFiles`) reads a missing `outDir` as "nothing to scan" and would
// therefore report a false-positive clean pass if the build never ran — this check fails
// the gate instead, before any scan, so a missing export cannot read as a verified one.
export function run(outDir = process.argv[2] ?? 'out', cwd = process.cwd()) {
  if (!fs.existsSync(outDir) || !fs.statSync(outDir).isDirectory()) {
    reportError(`❌ ${outDir} does not exist or is not a directory; nothing was scanned`);
    process.exit(1);
    throw new Error(`${outDir} does not exist or is not a directory`);
  }

  let env;
  try {
    env = loadProductionDotenv(cwd);
  } catch (error) {
    reportError(`❌ ${error.message}`);
    process.exit(1);
    throw error;
  }

  const hits = scanOutDir(outDir, env);
  if (hits.length === 0) {
    report(`✅ No build-time runtime-config values found in ${outDir}`);
    return;
  }

  for (const hit of hits) {
    const reason = hit.envVar ? `${hit.envVar} value leaked into the bundle` : 'forbidden literal';
    reportError(`❌ ${hit.filePath}: ${reason} ("${hit.literal}")`);
  }
  process.exit(1);
  throw new Error(`${hits.length} forbidden runtime-config value(s) found in ${outDir}`);
}

if (process.argv[1]?.endsWith('lint-runtime-config.mjs')) {
  run();
}
