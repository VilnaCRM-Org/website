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
// sent, WEB-FR-4) and for the literal value of every candidate any of those
// env vars could resolve to from any source (see below), and fails if any of
// them leaked in.
//
// The flags address is a runtime setting too (`flagsUrl`, S19.8b, docs/feature-flags.md).
// So the bundle must hold neither of its two known public hosts, nor the name of a
// `NEXT_PUBLIC_FLAGS*` variable, nor the value of `NEXT_PUBLIC_FLAGS_URL`.
//
// A previous version of this gate tried to emulate `@next/env`'s
// `loadEnvConfig` -- a precedence merge across `.env.production.local`,
// `.env.local`, `.env.production` and `.env`, plus `dotenv-expand`'s
// `${VAR}`/`$VAR` resolution -- so it could claim to see "the value Next
// would inline" rather than only the running process's environment. That
// emulation diverged from the real thing in ways that made the leak gate
// fail open: a `${VAR:-default}` form dotenv-expand resolves but this file
// never implemented, per-file expansion resolved against a running
// environment that a real `next build` would not have had, a `$1b`-shaped
// name the expansion regex's `[A-Za-z_][A-Za-z0-9_]*` cannot even match, and
// -- in the Makefile's host `EXEC_MODE` -- a bare shell `export` handing this
// script whichever value Make's own `include`/`-include` chain happened to
// pick, not necessarily the one a real build would read (issue #571 pass
// 13's review).
//
// This version gives up trying to reproduce Next's precedence and expansion
// semantics and is conservative instead: `collectLeakCheckCandidates` below
// collects, independently and with no precedence merge, EVERY distinct value
// any of the `LEAK_CHECK_ENV_VARS` names could plausibly resolve to from
// EVERY source `next build` would ever consult for it -- the real process
// environment, plus whatever each of `.env`, `.env.local`, `.env.production`
// and `.env.production.local` under the build's cwd declares for that name --
// and scans the bundle for every one of them. A value `next build` would
// never actually have used (because a higher-precedence file also set the
// name) is therefore still caught rather than silently cleared, which is
// strictly safer for a leak check: a false positive here is an operator
// inlining a value that was already harmless, a false negative is a secret
// or a stale endpoint shipped to production. The CI job that runs this scan
// (`.github/workflows/build-artifact.yml`'s `build-artifact` job) never runs
// a host `bun install`, so neither `@next/env` nor `dotenv` is resolvable
// from the plain `node` invocation that runs this script there -- only the
// dev-container image's `node_modules` carries them, and that container
// never runs this scan. A dependency that silently fell back to "skip the
// dotenv files" on an import failure would make the gate quietly vacuous in
// exactly the CI job it exists to guard, which is worse than never having
// it, so this file reimplements dotenv's own line-parsing (`LINE`, ported
// from `node_modules/dotenv`'s `parse`) with `node:fs`/`node:path` alone, the
// same dependency-free constraint `lint-pins`/`lint-placeholders` are held to
// (CLAUDE.md, "Code Quality"). It never attempts `${VAR}`/`$VAR` expansion:
// any candidate value that contains ANY `$` at all is refused outright
// (`hasDollar` below) rather than guessed at -- including an escaped `\$`,
// because `@next/env`'s `dotenv-expand` turns `\$` into a literal `$` when it
// expands a file (so a candidate written as `\$` in a dotenv file is exactly
// the `$` Next would inline, not a value this script may wave through), and
// because the `LEAK_CHECK_ENV_VARS` names are runtime variables now
// (docs/runtime-config.md) and must not be set at build time -- in a dotenv
// file or anywhere else -- at all, in any form.

export const FORBIDDEN_LITERALS = [
  'api.vilnacrm.com',
  'NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER',
  'aws-cf-cd-',
  'flags.vilnacrm.com',
  'flags.vilnacrmtest.com',
  'NEXT_PUBLIC_FLAGS',
];

export const LEAK_CHECK_ENV_VARS = [
  'NEXT_PUBLIC_GRAPHQL_API_URL',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_DEVELOPMENT_API_URL',
  'NEXT_PUBLIC_SENTRY_DSN',
  'NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE',
  'NEXT_PUBLIC_GA_MEASUREMENT_ID',
  'NEXT_PUBLIC_FLAGS_URL',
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

// The four dotenv files a real `next build` would read, in the cwd this script is run
// from. There is no precedence between them any more (see the module header): each one
// present under `cwd` is scanned independently, and a missing file is simply skipped.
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
// (its unquoted alternative is `[^#\r\n]+`).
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

// True when `value` contains ANY `$`, escaped or not -- a `${VAR}`, `${VAR:-default}`,
// bare `$VAR`, a bare `$1b`-shaped reference that real dotenv tooling (or a future version
// of it) might expand, AND a backslash-escaped `\$`. The escaped form is not a safe carve-
// out: `@next/env`'s `dotenv-expand` -- the real expander a production `next build` runs --
// turns `\$` into a literal `$` while leaving a truly unresolved `${VAR}`/`$VAR` alone, so a
// dotenv file written with `\$` inlines a `$` at build time just the same as a file written
// with a bare `$`. This script never attempts to resolve any `$` form (see the module
// header for why); it only needs to recognise that one is present, in any spelling, so a
// candidate value that could be -- or decode to -- an unresolved expansion, or that simply
// contains a `$` Next would inline verbatim, fails the gate closed instead of being
// compared to the bundle as if it were the literal, final value.
const DOLLAR_PATTERN = /\$/;

export function hasDollar(value) {
  return DOLLAR_PATTERN.test(value);
}

// Collects, for every `LEAK_CHECK_ENV_VARS` name, every distinct value it could resolve to:
// `env[name]` (the real process environment) plus whatever each of `PRODUCTION_ENV_FILES`
// declares for that name under `cwd`, each file read independently -- a missing file is
// skipped, and a file that does not declare the name contributes nothing. There is
// deliberately no precedence or merge: a value a real build would never have used (because
// some other file "wins") is still collected and still scanned, which is the conservative
// choice described in the module header. Throws, naming the variable and the source it came
// from, the first time a candidate contains a `$`, escaped or not (`hasDollar`): the six
// names are runtime variables now and must not be set at build time at all, so the fix is to
// inline the literal value or delete the entry from that dotenv file -- never to teach this
// script another expansion form.
export function collectLeakCheckCandidates(cwd = process.cwd(), env = process.env) {
  const candidatesByVar = {};

  for (const name of LEAK_CHECK_ENV_VARS) {
    const seen = new Set();
    const values = [];

    const addCandidate = (value, source) => {
      if (value === undefined) return;
      if (hasDollar(value)) {
        throw new Error(
          `refusing to treat ${name}'s value from ${source} as final: it contains a "$" ` +
            `("${value}"), whether or not it is backslash-escaped -- dotenv-expand turns an ` +
            `escaped "\\$" into a literal "$" Next would inline just the same. ${name} is a ` +
            'runtime variable now (docs/runtime-config.md) and must not be set at build time ' +
            `at all -- inline the literal value or remove ${name} from ${source}.`
        );
      }
      if (seen.has(value)) return;
      seen.add(value);
      values.push(value);
    };

    addCandidate(env[name], 'process.env');

    for (const file of PRODUCTION_ENV_FILES) {
      const full = path.join(cwd, file);
      if (!fs.existsSync(full)) continue;
      const parsed = parseDotenv(fs.readFileSync(full, 'utf8'));
      if (Object.prototype.hasOwnProperty.call(parsed, name)) {
        addCandidate(parsed[name], file);
      }
    }

    candidatesByVar[name] = values;
  }

  return candidatesByVar;
}

export function scanOutDir(
  outDir,
  candidatesByVar = {},
  readFile = p => fs.readFileSync(p, 'utf8')
) {
  const files = listFiles(outDir);
  const hits = [];

  for (const literal of FORBIDDEN_LITERALS) {
    hits.push(...findLiteralHits(files, readFile, literal));
  }

  for (const name of LEAK_CHECK_ENV_VARS) {
    const candidates = candidatesByVar[name] ?? [];
    for (const value of candidates) {
      if (!value || !isLeakCheckworthy(value)) continue;
      hits.push(...findLiteralHits(files, readFile, value).map(hit => ({ ...hit, envVar: name })));

      // A candidate containing a `"`, a backslash or a newline appears in a built bundle
      // as a JS string literal's body, not as its raw characters -- `next build` emits the
      // value through its own bundler's string serialization, which escapes exactly those
      // characters the same way `JSON.stringify` does. Scanning only the raw value would
      // miss that escaped form entirely; scanning the escaped form in ADDITION to the raw
      // one (only when they differ, to avoid a redundant duplicate scan of the common case
      // where a value has nothing to escape) catches it too.
      const jsStringLiteral = JSON.stringify(value).slice(1, -1);
      if (jsStringLiteral !== value) {
        hits.push(
          ...findLiteralHits(files, readFile, jsStringLiteral).map(hit => ({
            ...hit,
            envVar: name,
          }))
        );
      }
    }
  }

  return hits;
}

// `scanOutDir` (via `listFiles`) reads a missing `outDir` as "nothing to scan" and would
// therefore report a false-positive clean pass if the build never ran — this check fails
// the gate instead, before any scan, so a missing export cannot read as a verified one.
export function run(outDir = process.argv[2] ?? 'out', cwd = process.cwd()) {
  const resolvedOutDir = path.resolve(cwd, outDir);
  if (!fs.existsSync(resolvedOutDir) || !fs.statSync(resolvedOutDir).isDirectory()) {
    reportError(`❌ ${outDir} does not exist or is not a directory; nothing was scanned`);
    process.exit(1);
    throw new Error(`${outDir} does not exist or is not a directory`);
  }

  let candidatesByVar;
  try {
    candidatesByVar = collectLeakCheckCandidates(cwd, process.env);
  } catch (error) {
    reportError(`❌ ${error.message}`);
    process.exit(1);
    throw error;
  }

  const hits = scanOutDir(resolvedOutDir, candidatesByVar);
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
