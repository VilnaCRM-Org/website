/**
 * Hold the two route surfaces to the pages that actually exist (issue #333).
 *
 * `config/routes.json` is generated from `pages/` by `scripts/ci/generate-route-manifest.mjs`,
 * and the rewrites of `config/serving/static-web-server.toml` are generated from it. Before they
 * were generated both had drifted: `/about` and `/en` were rewritten to objects that the export
 * never produced, and `/en/docs/api`, which does ship, had no rewrite and answered 404. Nothing
 * failed, because nothing derived the route set from the filesystem.
 *
 * So this spec fails in BOTH directions:
 *   - regenerating the manifest from `pages/` must reproduce the committed
 *     `config/routes.json` byte for byte (an added page with no manifest entry reds it, and
 *     so does a manifest entry with no page);
 *   - every manifest route must be reachable through a rewrite (bar the recorded exemption
 *     below), and every rewrite target must be a manifest object path (a stale `/about` reds it).
 *
 * The rewrites are read from the committed file that the server loads, not from the generator.
 * The manifest generator is driven as a child process in `--check` mode rather than imported: a
 * `--check` run cannot make itself pass by rewriting the very artifact under test. Nothing here
 * imports from `src/`, so this spec adds no files of it to the client coverage denominator.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ServingToml } from '../../../../scripts/ci/serving-toml.mjs';

const REPO_ROOT: string = path.resolve(__dirname, '../../../..');
const MANIFEST_PATH: string = path.join(REPO_ROOT, 'config/routes.json');
const SERVER_CONFIG_PATH: string = path.join(REPO_ROOT, 'config/serving/static-web-server.toml');
const GENERATOR_PATH: string = path.join(REPO_ROOT, 'scripts/ci/generate-route-manifest.mjs');

/**
 * Manifest routes that deliberately have NO rewrite, each with the reason it is
 * exempt. This list is what keeps the "every route needs a rewrite" rule honest
 * for a genuinely intentional gap instead of the rule being softened for everyone.
 */
const UNMAPPED_ROUTES: Readonly<Record<string, string>> = {
  '/offline':
    'The PWA fallback is precached and served by public/sw.js as /offline.html, an ' +
    'exact file of the allow-list; no extensionless /offline URL is ever navigated to.',
};

const committed: string = fs.readFileSync(MANIFEST_PATH, 'utf8');
const manifest: Record<string, string> = JSON.parse(committed) as Record<string, string>;
const routeMap: Record<string, string> = ServingToml.routeMap(
  fs.readFileSync(SERVER_CONFIG_PATH, 'utf8')
);

// A rewrite source may carry a trailing slash (`/swagger/`); the manifest never does.
function canonicalRoute(uri: string): string {
  return uri.length > 1 && uri.endsWith('/') ? uri.slice(0, -1) : uri;
}

describe('config/routes.json is generated, not maintained', () => {
  test('regenerating the manifest from pages/ reproduces the committed file byte for byte', () => {
    const before: string = fs.readFileSync(MANIFEST_PATH, 'utf8');
    const output: string = execFileSync(process.execPath, [GENERATOR_PATH, '--check'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    expect(output).toContain('already up to date');
    // `--check` must not have written anything; a gate that repairs its own subject
    // proves nothing.
    expect(fs.readFileSync(MANIFEST_PATH, 'utf8')).toBe(before);
  });

  test('every manifest entry maps a route to the flat object the export writes', () => {
    expect(Object.keys(manifest).length).toBeGreaterThan(0);
    for (const [route, object] of Object.entries(manifest)) {
      expect(route.startsWith('/')).toBe(true);
      expect(object).toBe(route === '/' ? '/index.html' : `${route}.html`);
    }
  });

  test('the root route is present and the only one exported as an index.html', () => {
    const indexRoutes: string[] = Object.entries(manifest)
      .filter(([, object]) => object.endsWith('/index.html'))
      .map(([route]) => route);
    expect(indexRoutes).toEqual(['/']);
  });
});

describe('parity of the server rewrites with the manifest', () => {
  test('every manifest route is reachable through a rewrite, or is a recorded exemption', () => {
    const mapped: Set<string> = new Set(Object.keys(routeMap).map(canonicalRoute));
    const missing: string[] = Object.keys(manifest).filter(
      route => !mapped.has(route) && !Object.hasOwn(UNMAPPED_ROUTES, route)
    );
    expect(missing).toEqual([]);
  });

  test('every rewrite names the object its manifest route declares', () => {
    for (const [uri, target] of Object.entries(routeMap)) {
      const route: string = canonicalRoute(uri);
      // A target with no manifest route is the `/about` drift: it names an object
      // no page produces, so the route answers 404.
      expect(Object.hasOwn(manifest, route)).toBe(true);
      expect(target).toBe(manifest[route]);
    }
  });

  test('no exemption is recorded for a route that is mapped or does not exist', () => {
    for (const [route, reason] of Object.entries(UNMAPPED_ROUTES)) {
      expect(Object.hasOwn(manifest, route)).toBe(true);
      expect(Object.hasOwn(routeMap, route)).toBe(false);
      expect(reason.length).toBeGreaterThan(20);
    }
  });

  test('the server accepts both the bare and the trailing-slash spelling of each route', () => {
    // `/` is the one route with no trailing-slash spelling of its own: `/` IS the slash.
    const nonRoot: string[] = Object.keys(routeMap)
      .map(canonicalRoute)
      .filter(route => route !== '/');
    for (const route of nonRoot) {
      expect(routeMap[route]).toBeDefined();
      expect(routeMap[`${route}/`]).toBe(routeMap[route]);
    }
    expect(routeMap['/']).toBe('/index.html');
  });

  test('the stale pre-#333 /about entry is gone and the real /en routes are mapped', () => {
    expect(Object.hasOwn(routeMap, '/about')).toBe(false);
    expect(routeMap['/en/docs/api']).toBe('/en/docs/api.html');
    // `/en` is a route again (the English landing, `pages/en/index.tsx`), but at the FLAT
    // `/en.html` the export writes — never the `/en/index.html` the pre-#333 entry pointed
    // at.
    expect(routeMap['/en']).toBe('/en.html');
    expect(routeMap['/en/']).toBe('/en.html');
  });
});
