#!/usr/bin/env node
/**
 * Emit the lychee `--remap` rules under which the weekly link check resolves an extensionless
 * route exactly the way the static server does (issue #508).
 *
 * The static export has no `trailingSlash`, so `/swagger` ships as `out/swagger.html`, and
 * production only serves it because a rewrite in `config/serving/static-web-server.toml` names
 * that file. lychee resolves a root-relative href against `--root-dir` literally, so without
 * these rules every server-rendered link to a route (`<a href="/swagger">` on `/en/docs/api`) is
 * reported as "File not found" although the live site serves it.
 *
 * lychee's `--fallback-extensions html` would silence that too, but it is broader than the
 * server: it accepts `/offline`, `/404` and `/index` because their `.html` files exist, and
 * the server answers all three with 404 (`/offline` is the recorded exemption in
 * `src/test/unit/routes/route-manifest.test.ts`). So the rules are derived from the
 * server's own table instead: one anchored rule per route, rewriting it to that
 * route's target and carrying any `?query` or `#fragment` across -- the server matches on the
 * path without its query string, and `--include-fragments` must still check the anchor. A
 * path without a route gets no rule and keeps failing.
 *
 * lychee drops a trailing slash before it resolves a local path, so `/en` and `/en/` reach
 * it as the same file URI. A route is therefore remapped only through its bare spelling
 * (the root `/` is its own), and a slash-only entry, or a pair whose two spellings rewrite
 * to different targets, is refused rather than guessed.
 *
 * Usage: node scripts/ci/link-check-remaps.mjs <site-root>
 *   <site-root> is the absolute directory lychee is given as `--root-dir`, as lychee sees
 *   it (inside the container). One rule is printed per line, in lychee's
 *   `<regex> <replacement>` form.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { SERVING_OUTPUTS } from './serving-config.mjs';
import { ServingToml } from './serving-toml.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');

function fail(message) {
  console.error(`::error::link-check-remaps: ${message}`);
  process.exit(1);
}

function loadRouteMap() {
  try {
    return ServingToml.routeMap(fs.readFileSync(path.join(ROOT, SERVING_OUTPUTS.toml), 'utf8'));
  } catch (error) {
    return fail(error.message);
  }
}

// lychee splits a rule on whitespace, so a site root containing any cannot be expressed.
function readSiteRoot(argument) {
  if (typeof argument !== 'string' || !argument.startsWith('/') || /\s/.test(argument)) {
    fail('usage: link-check-remaps.mjs <site-root> (an absolute path without whitespace)');
  }
  return argument.replace(/\/+$/, '');
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function bareSpelling(route) {
  return route === '/' ? '' : route.replace(/\/$/, '');
}

function assertSpellingsAgree(routeMap, route) {
  const bare = bareSpelling(route);
  if (route === '/' || bare === route) {
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(routeMap, bare)) {
    fail(`the server maps ${route} but not ${bare}; lychee cannot tell the two apart`);
  }
  if (routeMap[bare] !== routeMap[route]) {
    fail(`the server rewrites ${bare} and ${route} to different targets`);
  }
}

function buildRemaps(routeMap, siteRoot) {
  const rules = [];
  for (const route of Object.keys(routeMap).sort()) {
    assertSpellingsAgree(routeMap, route);
    if (route !== '/' && route.endsWith('/')) {
      continue;
    }
    const target = routeMap[route];
    const pattern = `^file://${escapeRegex(siteRoot + bareSpelling(route))}/?([?#].*)?$`;
    const replacement = `file://${siteRoot}${target}`.replace(/\$/g, '$$$$');
    rules.push(`${pattern} ${replacement}$1`);
  }
  return rules;
}

function main() {
  const siteRoot = readSiteRoot(process.argv[2]);
  const rules = buildRemaps(loadRouteMap(), siteRoot);
  process.stdout.write(`${rules.join('\n')}\n`);
}

main();
