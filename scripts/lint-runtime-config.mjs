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
// sent, WEB-FR-4) and for the literal value of any of those env vars still
// set in the build environment, and fails if any of them leaked in.
//
// The flags endpoint and the optional legacy GraphQL endpoint the S19.1
// schema will grow in story S19.8b (T19.8.6) are intentionally not checked
// here — they do not exist yet. Widening this list to cover them is that
// story's job, not this one's.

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
export function run(outDir = process.argv[2] ?? 'out') {
  if (!fs.existsSync(outDir) || !fs.statSync(outDir).isDirectory()) {
    reportError(`❌ ${outDir} does not exist or is not a directory; nothing was scanned`);
    process.exit(1);
    throw new Error(`${outDir} does not exist or is not a directory`);
  }

  const hits = scanOutDir(outDir);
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
