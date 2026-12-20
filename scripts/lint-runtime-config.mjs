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
// winning over every file) through `@next/env`'s `loadEnvConfig`. The CI job
// that runs this scan (`.github/workflows/build-artifact.yml`'s
// `build-artifact`) never runs a host `bun install`, so `@next/env` is not
// resolvable from the plain `node` invocation that runs this script there --
// only the dev-container image's `node_modules` carries it, and that
// container never runs this scan. A dependency that silently fell back to
// "skip the dotenv files" on an import failure would make the gate quietly
// vacuous in exactly the CI job it exists to guard, which is worse than never
// having it, so `loadProductionDotenv` below reimplements just the precedence
// rule with `node:fs`/`node:path` alone, the same dependency-free constraint
// `lint-pins`/`lint-placeholders` are held to (CLAUDE.md, "Code Quality").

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

// One `KEY=value` assignment line of a dotenv file: an optional leading `export`,
// the key, and everything after `=` up to end of line (quotes and inline
// comments are resolved by `unquoteDotenvValue` below). A line with no `=` --
// blank, a comment, anything unparsable -- matches nothing and is skipped.
const DOTENV_ASSIGNMENT = /^\s*(?:export\s+)?([\w.-]+)[ \t]*=[ \t]*(.*)$/;

// Strips a single matching pair of quotes and, for a double-quoted value only,
// resolves the two escapes dotenv itself resolves (`\n`, `\r`). An unquoted
// value instead has its first unescaped `#` onward (an inline comment) cut off.
function unquoteDotenvValue(raw) {
  const trimmed = raw.trim();
  const quote = trimmed[0];
  if (
    (quote === '"' || quote === "'" || quote === '`') &&
    trimmed.endsWith(quote) &&
    trimmed.length >= 2
  ) {
    const inner = trimmed.slice(1, -1);
    return quote === '"' ? inner.replace(/\\n/g, '\n').replace(/\\r/g, '\r') : inner;
  }
  const commentAt = trimmed.indexOf('#');
  return (commentAt >= 0 ? trimmed.slice(0, commentAt) : trimmed).trim();
}

// A minimal, dependency-free `KEY=value` parser -- see the module header for why
// this does not import `@next/env` for it. It does not resolve `${VAR}`
// interpolation (dotenv-expand's job in a real build): none of the six
// `LEAK_CHECK_ENV_VARS` are declared with that syntax today, and a parser that
// skips an interpolated line outright (no match, so no key) fails closed rather
// than inventing a wrong value.
export function parseDotenv(contents) {
  const parsed = {};
  for (const line of contents.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const match = DOTENV_ASSIGNMENT.exec(line);
    if (!match) continue;
    parsed[match[1]] = unquoteDotenvValue(match[2] ?? '');
  }
  return parsed;
}

// The env the static export is actually built against: every `PRODUCTION_ENV_FILES`
// entry present under `cwd`, merged highest-precedence-first, with `env` (the real
// process environment) overriding every file -- the same rule `@next/env`'s
// `loadEnvConfig` applies for a production build, so this gate sees exactly the
// values Next would have inlined rather than only whatever the invoking shell
// happened to export.
export function loadProductionDotenv(cwd = process.cwd(), env = process.env) {
  const merged = {};
  for (const file of PRODUCTION_ENV_FILES) {
    const full = path.join(cwd, file);
    if (!fs.existsSync(full)) continue;
    const parsed = parseDotenv(fs.readFileSync(full, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (!(key in merged)) merged[key] = value;
    }
  }
  return { ...merged, ...env };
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

  const hits = scanOutDir(outDir, loadProductionDotenv(cwd));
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
