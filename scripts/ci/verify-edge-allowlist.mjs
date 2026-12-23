#!/usr/bin/env node
/**
 * Prove that the allow-list in `config/serving-policy.json` covers the whole static export, and
 * that every route rewrite of the generated server configuration names an exported file.
 *
 * The image holds only allow-listed files, so a file outside the list answers 404 in production.
 * That is safe only while the list is a superset of the export: a list that is too tight drops
 * real assets, and nothing else shows it before a deploy.
 *
 * For the allow-list this proves COMPLETENESS, not minimality: an entry may name a file that the
 * export does not have yet. The rewrites are also proved MINIMAL (issue #333), because a rewrite
 * REPLACES the requested path: with no file behind its target, the route is a 404.
 *
 * Invoked by `scripts/ci/validate-build-artifact.sh`, which runs on every PR via
 * `.github/workflows/build-artifact.yml` before any package install, so nothing here may need
 * node_modules.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { AllowList } from './served-root.mjs';
import { SERVING_INPUTS, SERVING_OUTPUTS } from './serving-config.mjs';
import { ServingToml } from './serving-toml.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MAX_REPORTED = 50;

function fail(message) {
  console.error(`::error::edge-allowlist: ${message}`);
  process.exit(1);
}

function readText(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

// `readdirSync(recursive: true)` returns paths relative to the root as strings, which is
// available from Node 20.1 — well under the 24.18.0 pinned in .nvmrc. Deliberately NOT
// `Dirent.parentPath`, which only landed in 20.12.
function listExportedUris(outDir) {
  return fs
    .readdirSync(outDir, { recursive: true })
    .map(entry => String(entry).split(path.sep).join('/'))
    .filter(relative => fs.statSync(path.join(outDir, relative)).isFile())
    .map(relative => `/${relative}`)
    .sort();
}

// Every rewrite target must be a file the export really ships. Scoped to the rewrites on
// purpose (see the header): the allow-list may name paths ahead of the export, a target may not.
function checkRouteMapTargets(routeMap, exportedUris) {
  const exported = new Set(exportedUris);
  const dangling = [];
  for (const uri of Object.keys(routeMap)) {
    const target = routeMap[uri];
    if (!exported.has(target)) {
      dangling.push(`${uri} -> ${target}`);
    }
  }
  if (dangling.length > 0) {
    console.error(
      `::error::edge-allowlist: ${dangling.length} rewrite(s) in ${SERVING_OUTPUTS.toml} name a ` +
        `file the export does not contain, so those routes answer 404. Fix the target or ` +
        `remove the route in config/routes.json, then run \`make generate-serving-config\`.`
    );
    for (const entry of dangling.slice(0, MAX_REPORTED)) {
      console.error(`  dangling: ${entry}`);
    }
    process.exit(1);
  }
}

function main() {
  const outDir = path.resolve(process.argv[2] ?? 'out');
  if (!fs.existsSync(outDir)) {
    fail(`${outDir} does not exist; run \`make build-out\` first`);
  }

  const allowList = new AllowList(JSON.parse(readText(SERVING_INPUTS.policy)));
  const routeMap = ServingToml.routeMap(readText(SERVING_OUTPUTS.toml));
  const uris = listExportedUris(outDir);
  if (uris.length === 0) {
    fail(`${outDir} contains no files; the export is empty`);
  }

  const blocked = uris.filter(uri => !allowList.isServed(uri));
  if (blocked.length > 0) {
    const shown = blocked.slice(0, MAX_REPORTED);
    const overflow = blocked.length - shown.length;
    console.error(
      `::error::edge-allowlist: ${blocked.length} of ${uris.length} exported path(s) are ` +
        `outside the allow-list and would 404 in production. Add them to files, directories ` +
        `or extensions in ${SERVING_INPUTS.policy}.`
    );
    for (const uri of shown) {
      console.error(`  blocked: ${uri}`);
    }
    if (overflow > 0) {
      console.error(`  … and ${overflow} more`);
    }
    process.exit(1);
  }

  checkRouteMapTargets(routeMap, uris);

  console.log(
    `edge-allowlist: OK (${uris.length} exported paths reachable, ` +
      `${Object.keys(routeMap).length} route rewrites resolved)`
  );
}

try {
  main();
} catch (error) {
  fail(error.message);
}
