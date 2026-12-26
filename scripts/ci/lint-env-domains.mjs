#!/usr/bin/env node
/**
 * Environment-domain gate (S19.2, WEB-FR-6) — `make lint-env-domains`.
 *
 * One image serves every environment, so the domain of an environment belongs to that
 * environment's values file and nowhere else. This gate reads src/, pages/, public/ and deploy/ and
 * fails on vilnacrm.com, vilnacrmtest.com and any name under them that ALLOWED does not name for
 * that file. Docs, ADRs, scripts and the API contract (contracts/) are outside these folders.
 *
 * Fix a red run by reading the value from the runtime config or the chart values. Add an entry only
 * for a value that is the same in every environment, or that belongs to the one environment the file
 * describes. An entry that nothing uses any more fails too, so the list cannot rot.
 *
 * Committed files only, no dependency: it runs on the host in either EXEC_MODE, like lint-pins.
 *
 * Usage: lint-env-domains.mjs [<root>]   (Bats points it at a fixture tree)
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SCAN_ROOTS = ['src', 'pages', 'public', 'deploy'];

const CANONICAL = 'one indexed address for every environment (docs/seo-surface.md)';
const CONTACT = 'the contact address shown to visitors, not a host';
const FIXTURE = 'test fixtures';
const CHART_RULE = 'the chart checks that an environment uses only its own hosts';
const PROD_HOSTS = ['vilnacrm.com', 'www.vilnacrm.com'];
const TEST_HOSTS = ['vilnacrmtest.com', 'www.vilnacrmtest.com'];

/** `path` is a file, or a folder when it ends in `/`. Without `names` every name is allowed. */
const ALLOWED = [
  { path: 'src/config/site.ts', names: ['vilnacrm.com'], reason: `SITE_ORIGIN: ${CANONICAL}` },
  { path: 'public/robots.txt', names: ['vilnacrm.com'], reason: CANONICAL },
  { path: 'public/sitemap.xml', names: ['vilnacrm.com'], reason: CANONICAL },
  {
    path: 'public/.well-known/security.txt',
    reason: 'RFC 9116 names the canonical address and the contacts',
  },
  {
    path: 'public/swagger-schema.json',
    generated: true,
    reason: 'the API contract, written by the build and not committed',
  },
  {
    path: 'pages/i18n/localization.json',
    names: ['info@vilnacrm.com'],
    generated: true,
    reason: `written by the build from the four files below: ${CONTACT}`,
  },
  { path: 'src/features/landing/i18n/en.json', names: ['info@vilnacrm.com'], reason: CONTACT },
  { path: 'src/features/landing/i18n/uk.json', names: ['info@vilnacrm.com'], reason: CONTACT },
  { path: 'src/features/swagger/i18n/en.json', names: ['info@vilnacrm.com'], reason: CONTACT },
  { path: 'src/features/swagger/i18n/uk.json', names: ['info@vilnacrm.com'], reason: CONTACT },
  {
    path: 'deploy/chart/values-prod.yaml',
    names: [...PROD_HOSTS, 'api.vilnacrm.com'],
    reason: 'the values of prod',
  },
  {
    path: 'deploy/chart/values-test.yaml',
    names: [...TEST_HOSTS, 'api.vilnacrmtest.com'],
    reason: 'the values of test',
  },
  {
    path: 'deploy/chart/values.schema.json',
    names: [...PROD_HOSTS, ...TEST_HOSTS, 'flags.vilnacrm.com', 'flags.vilnacrmtest.com'],
    reason: CHART_RULE,
  },
  { path: 'deploy/chart/templates/cache-guard.yaml', names: PROD_HOSTS, reason: CHART_RULE },
  { path: 'src/test/', reason: FIXTURE },
  { path: 'deploy/chart/tests/', reason: FIXTURE },
];

const NAME = /[a-z0-9_.@+-]+/g;
const ENVIRONMENT_DOMAIN = /(?:^|[.@])vilnacrm(?:test)?\.com(?![a-z0-9-])/;

/** Every environment name on a line. `vilnacrm\.com` of a regular expression counts too. */
function namesIn(line) {
  const names = line.toLowerCase().replaceAll('\\.', '.').match(NAME) ?? [];
  return names
    .filter(name => ENVIRONMENT_DOMAIN.test(name))
    .map(name => name.replace(/^[.-]+|[.-]+$/g, ''));
}

function filesUnder(root, folder) {
  return fs
    .readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)))
    .map(file => file.split(path.sep).join('/'))
    .sort();
}

function hitsIn(root, file) {
  const content = fs.readFileSync(path.join(root, file));
  if (content.includes(0)) {
    return []; // An image, a font or an archive.
  }
  return content
    .toString('utf8')
    .split('\n')
    .flatMap((line, index) => namesIn(line).map(name => ({ file, line: index + 1, name })));
}

function covers(entry, file) {
  return entry.path.endsWith('/') ? file.startsWith(entry.path) : file === entry.path;
}

function allows(entry, { file, name }) {
  return covers(entry, file) && (entry.names === undefined || entry.names.includes(name));
}

/** The entries, or the single names of an entry, that no hit needs. */
function unusedAllowances(hits) {
  return ALLOWED.filter(entry => entry.generated !== true).flatMap(entry => {
    const used = hits.filter(hit => covers(entry, hit.file)).map(hit => hit.name);
    if (entry.names === undefined) {
      return used.length === 0 ? [entry.path] : [];
    }
    return entry.names.filter(name => !used.includes(name)).map(name => `${entry.path}: ${name}`);
  });
}

function main() {
  const root = path.resolve(
    process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
  );
  // A missing folder throws: a gate that scans nothing must not pass.
  const files = SCAN_ROOTS.flatMap(folder => filesUnder(root, folder));
  const hits = files.flatMap(file => hitsIn(root, file));
  const forbidden = hits.filter(hit => !ALLOWED.some(entry => allows(entry, hit)));
  const unused = unusedAllowances(hits);

  for (const { file, line, name } of forbidden) {
    process.stderr.write(`${file}:${line}: hard-coded environment domain ${name}\n`);
  }
  for (const allowance of unused) {
    process.stderr.write(`unused allowance, remove it from ALLOWED: ${allowance}\n`);
  }
  if (forbidden.length + unused.length > 0) {
    process.stderr.write(
      '❌ environment domains: read the value from the runtime config or the chart values.\n'
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `✅ environment domains: ${files.length} files hold none but the allowed.\n`
  );
}

main();
