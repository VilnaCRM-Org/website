#!/usr/bin/env node
/**
 * Turns the served root of one commit into the folder of a preview (S36.20, docs/previews.md):
 * a static copy with sign-up closed, without an API, and with the headers of prod plus `noindex`,
 * written as the `_headers` file of a static host. `make build-preview` runs it; nothing publishes
 * the folder yet.
 *
 * Usage: build-preview.mjs <served root> <target folder>
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** RFC 6761: this name never resolves, so a preview can reach no API of ours by mistake. */
const NO_API = 'https://preview-has-no-api.invalid/graphql';

const readJson = file => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'));

/** Only what a preview needs goes on; a `RUNTIME_*` value of the caller never reaches the page. */
function previewEnvironment() {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('RUNTIME_'));
  return {
    ...Object.fromEntries(inherited),
    RUNTIME_GRAPHQL_API_URL: NO_API,
    RUNTIME_SIGN_UP_ENABLED: 'false',
  };
}

function rule(source, headers) {
  return [source, ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`)];
}

/** The headers of prod. A later rule first removes the value of `/*`, or the host sends both. */
function headerRules() {
  const { headers } = readJson('config/security-headers.json');
  const { revalidate, immutable, uncached } = readJson('config/serving-policy.json').cacheClasses;
  const cached = (source, value) => [source, '  ! cache-control', `  cache-control: ${value}`];
  return [
    ...rule('/*', {
      ...headers,
      'x-robots-tag': 'noindex',
      'cache-control': revalidate.cacheControl,
    }),
    ...cached(immutable.source.replace('/**', '/*'), immutable.cacheControl),
    ...uncached.sources.flatMap(source => cached(source, uncached.cacheControl)),
    '',
  ].join('\n');
}

const [source, target] = process.argv.slice(2);
if (!source || !target || !fs.existsSync(path.join(source, 'index.html'))) {
  process.stderr.write('usage: build-preview.mjs <served root with index.html> <target folder>\n');
  process.exit(2);
}

if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
  process.stderr.write(`${target} is not empty\n`);
  process.exit(2);
}

const { status } = spawnSync(
  process.execPath,
  [path.join(REPO_ROOT, 'scripts', 'render-runtime-config.mjs'), source, target],
  { env: previewEnvironment(), stdio: 'inherit' }
);
if (status !== 0) {
  process.exit(status ?? 1);
}
fs.writeFileSync(path.join(target, '_headers'), headerRules());
process.stdout.write(`✓ the preview is in ${target}\n`);
