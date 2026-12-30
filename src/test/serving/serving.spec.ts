import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

import { expect, test } from '@playwright/test';

import {
  allowTokens,
  CLASS_1_CACHE,
  CLASS_2_CACHE,
  expectNotFoundShape,
  expectSixHeaders,
  FORBIDDEN_ALLOW,
  hasNotFoundMarker,
  hasSixHeaders,
  NOT_FOUND_CACHE,
  NOT_FOUND_CONTENT_TYPE,
  UNCACHED,
} from './expectations';
import { ObservedRecorder } from './observed';
import { headerValue, rawRequest, type RawResponse } from './raw-http';

/**
 * Live-server regression spec for S19.3 (WEB-FR-8 to 15; epic T19.3.6).
 *
 * Request-only: no browser is launched. It runs against two layers of the local
 * stack in `docker-compose.serving.yml`, or against any deployment that exposes
 * the same two URLs (the k3d run of S19.5 sets `SERVING_EDGE_URL`):
 *
 *   direct  the static server on its own           (SERVING_DIRECT_URL)
 *   edge    the gateway in front of it              (SERVING_EDGE_URL)
 *
 * Spike Q3 selected the edge fallback: the server decodes `/%73w.js` to
 * `/sw.js`. So the direct rows of the hostile table are RECORDED, never required
 * (only "never 5xx" is asserted), and the edge rows are required, apart from the
 * three RFC 3986 equivalents of `/sw.js` that Traefik normalises before routing; see
 * `docs/serving.md`. Every observed answer goes to
 * `test-results/serving-observed.json`.
 */

const DIRECT_URL: string = process.env.SERVING_DIRECT_URL ?? 'http://127.0.0.1:18080';
const EDGE_URL: string = process.env.SERVING_EDGE_URL ?? 'http://127.0.0.1:18081';
const SITE_ROOT: string = process.env.SERVING_SITE_ROOT ?? '.serving/site';

type Layer = 'direct' | 'edge';

const LAYERS: ReadonlyArray<{ readonly name: Layer; readonly url: string }> = [
  { name: 'direct', url: DIRECT_URL },
  { name: 'edge', url: EDGE_URL },
];

const recorder: ObservedRecorder = new ObservedRecorder();

interface GoodRow {
  readonly path: string;
  readonly contains?: string;
}

// `/en` is the English landing (lang="en") and `/en/docs/api` the docs page named
// after #333.
const GOOD_ROWS: readonly GoodRow[] = [
  { path: '/en', contains: 'lang="en"' },
  { path: '/en/docs/api', contains: 'Open the interactive API reference' },
  { path: '/privacy', contains: 'Політика конфіденційності' },
  { path: '/en/privacy', contains: 'Privacy policy' },
  { path: '/terms', contains: 'Умови користування' },
  { path: '/en/terms', contains: 'Terms of use' },
  { path: '/' },
  { path: '/en/' },
  { path: '/swagger' },
  { path: '/swagger/' },
  { path: '/offline.html' },
];

interface HostileRow {
  readonly path: string;
  /** Under `/_next/static/` after the layer normalised the path: `no-store`. */
  readonly hashed?: boolean;
  /** RFC 3986 equivalent of `/sw.js`; the Traefik edge serves it as `/sw.js`. */
  readonly swEquivalent?: boolean;
}

const HOSTILE_ROWS: readonly HostileRow[] = [
  { path: '/secret.json' },
  { path: '/.env' },
  { path: '/x.map' },
  { path: '/offline' },
  { path: '/index' },
  // The server's liveness probe answers 200 on the direct port only; the edge hides it.
  { path: '/health' },
  { path: '/%2Eenv' },
  { path: '/%2e%2e/etc/passwd' },
  { path: '/_next/../secret.json' },
  { path: '/en/%2E%2E/x' },
  { path: '/a%2Fb' },
  { path: '/a%25b' },
  { path: '/secret%2Ejson' },
  { path: '/%73w.js', swEquivalent: true },
  { path: '/_next/%2E%2E/sw.js', swEquivalent: true },
  { path: '/_next/../sw.js', swEquivalent: true },
  { path: '/_next/static/missing.js', hashed: true },
];

const DENIED_METHODS: readonly string[] = ['POST', 'PUT', 'PATCH', 'DELETE', 'TRACE', 'OPTIONS'];

function url(layer: Layer): string {
  return layer === 'direct' ? DIRECT_URL : EDGE_URL;
}

function summary(response: RawResponse): Record<string, string | number | boolean | null> {
  return {
    status: response.status,
    contentType: headerValue(response.headers, 'content-type') ?? null,
    cacheControl: headerValue(response.headers, 'cache-control') ?? null,
    allow: headerValue(response.headers, 'allow') ?? null,
    sixHeaders: hasSixHeaders(response),
    notFoundMarker: hasNotFoundMarker(response),
    bodyBytes: response.body.length,
  };
}

const READY_WAIT_MS: number = 60_000;
/** Headroom the readiness hook gets beyond the polling deadline. */
const HOOK_HEADROOM_MS: number = 30_000;

async function waitFor(base: string, probe: string): Promise<void> {
  const deadline: number = Date.now() + READY_WAIT_MS;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const answer: RawResponse = await rawRequest(base, probe);

      if (answer.status === 200) {
        return;
      }
      lastError = new Error(`${probe} answered ${answer.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise<void>(done => {
      setTimeout(done, 500);
    });
  }

  throw new Error(`${base} did not become healthy: ${String(lastError)}`);
}

async function firstHashedAsset(layer: Layer): Promise<string> {
  const home: RawResponse = await rawRequest(url(layer), '/');
  const match: RegExpMatchArray | null = home.body
    .toString('utf8')
    .match(/\/_next\/static\/[^"'\s)\\]+\.(?:js|css)/);

  expect(match, 'the home page references no hashed asset').not.toBeNull();

  return (match as RegExpMatchArray)[0];
}

test.describe('serving stack', () => {
  test.beforeAll(async () => {
    // The hook's own timeout (30 s by default) would cut the 60 s readiness wait short.
    test.setTimeout(READY_WAIT_MS + HOOK_HEADROOM_MS);
    // /health is the server's own probe, answered on the direct port only (the edge hides it
    // as a 404); the edge is proven by a real page.
    await Promise.all([waitFor(DIRECT_URL, '/health'), waitFor(EDGE_URL, '/robots.txt')]);
  });

  for (const layer of LAYERS) {
    test.describe(`${layer.name}: served pages`, () => {
      for (const row of GOOD_ROWS) {
        test(`GET ${row.path} is 200`, async () => {
          const response: RawResponse = await rawRequest(layer.url, row.path);

          recorder.record(`${layer.name}.pages`, row.path, summary(response));

          expect(response.status).toBe(200);
          expect(headerValue(response.headers, 'content-type')).toContain('text/html');
          expectSixHeaders(response);

          if (row.contains !== undefined) {
            expect(response.body.toString('utf8')).toContain(row.contains);
          }
        });
      }
    });
  }

  // S19.2: a browser opens the stack as http://website.localhost:<port>. Neither layer routes by
  // host, so the name must give the same documents as 127.0.0.1.
  for (const layer of LAYERS) {
    for (const path of ['/', '/en']) {
      test(`${layer.name}: Host website.localhost renders ${path}`, async () => {
        const host: string = `website.localhost:${new URL(layer.url).port}`;
        const named: RawResponse = await rawRequest(layer.url, path, { headers: { host } });
        const plain: RawResponse = await rawRequest(layer.url, path);

        recorder.record(`${layer.name}.host`, path, summary(named));

        expect(named.status).toBe(200);
        expect(headerValue(named.headers, 'content-type')).toContain('text/html');
        expect(named.body.toString('utf8')).toContain(path === '/en' ? 'lang="en"' : '__next');
        expect(named.body.equals(plain.body)).toBe(true);
      });
    }
  }

  test.describe('hostile paths: direct server (recorded, never 5xx)', () => {
    for (const row of HOSTILE_ROWS) {
      for (const method of ['GET', 'HEAD']) {
        test(`${method} ${row.path}`, async () => {
          const response: RawResponse = await rawRequest(DIRECT_URL, row.path, { method });

          recorder.record(`direct.hostile.${method}`, row.path, summary(response));

          // Q3: the direct answer is recorded, not required, because the server
          // may decode the path (`/%73w.js` -> `/sw.js`). Never a server error.
          expect(response.status).toBeLessThan(500);
        });
      }
    }
  });

  test('direct: the cache-control of a missing hashed asset is recorded', async () => {
    // Documented static-web-server limit (docs/serving.md Q1): the server's own 404 for a
    // path under /_next/static/ inherits the immutable rule; only the edge errors fallback
    // answers `no-store`. The value is recorded so a server upgrade that changes it shows.
    const response: RawResponse = await rawRequest(DIRECT_URL, '/_next/static/missing.js');

    recorder.record('direct.hashedMiss', '/_next/static/missing.js', summary(response));

    expect(response.status).toBe(404);
  });

  test.describe('hostile paths: edge (the 404 shape is required)', () => {
    for (const row of HOSTILE_ROWS) {
      test(`GET ${row.path}`, async () => {
        const response: RawResponse = await rawRequest(EDGE_URL, row.path);

        recorder.record('edge.hostile.GET', row.path, summary(response));

        if (row.swEquivalent === true) {
          // Documented deviation (docs/serving.md, Q3): Traefik normalises
          // percent-encoded unreserved characters and dot segments before
          // routing, so these RFC 3986 equivalents of /sw.js are answered as
          // /sw.js. The Cloudflare raw-path rule is the contract; here the
          // answer is recorded and must be exactly /sw.js or the 404 shape.
          if (response.status === 200) {
            const worker: RawResponse = await rawRequest(EDGE_URL, '/sw.js');

            expect(response.body.equals(worker.body)).toBe(true);
            expectSixHeaders(response);
            // The edge normalised the path, so the server applies the rule of /sw.js.
            expect(headerValue(response.headers, 'cache-control')).toBe(UNCACHED);
          } else {
            expectNotFoundShape(response, { hashed: false, head: false });
          }

          return;
        }

        expectNotFoundShape(response, { hashed: row.hashed === true, head: false });
      });

      test(`HEAD ${row.path}`, async () => {
        const response: RawResponse = await rawRequest(EDGE_URL, row.path, { method: 'HEAD' });

        recorder.record('edge.hostile.HEAD', row.path, summary(response));

        if (row.swEquivalent === true && response.status === 200) {
          expectSixHeaders(response);
          expect(headerValue(response.headers, 'cache-control')).toBe(UNCACHED);
          expect(response.body.length).toBe(0);

          return;
        }

        expectNotFoundShape(response, { hashed: row.hashed === true, head: true });
      });
    }

    test('a 404 under /_next/static/ is no-store and any other 404 is max-age=60', async () => {
      const hashed: RawResponse = await rawRequest(EDGE_URL, '/_next/static/chunks/nope.js');
      const page: RawResponse = await rawRequest(EDGE_URL, '/nope');

      expect(headerValue(hashed.headers, 'cache-control')).toBe('no-store');
      expect(headerValue(page.headers, 'cache-control')).toBe(NOT_FOUND_CACHE);
      expect(headerValue(page.headers, 'content-type')).toBe(NOT_FOUND_CONTENT_TYPE);
    });
  });

  test.describe('methods other than GET and HEAD', () => {
    for (const method of DENIED_METHODS) {
      test(`direct ${method} is ${method === 'OPTIONS' ? '204 with no body' : '405'}`, async () => {
        const response: RawResponse = await rawRequest(DIRECT_URL, '/', { method });
        const tokens: string[] = allowTokens(response);

        // SWS 2.44.4 sends no `Allow` on a 405 (docs/serving.md Q9, a recorded deviation of
        // WEB-FR-11 for the direct layer; the edge answers 403 before the server). The
        // answer is recorded; an `Allow` that IS present must never name a mutating method.
        recorder.record('direct.methods', method, {
          ...summary(response),
          allowPresent: tokens.length > 0,
        });

        if (method === 'OPTIONS') {
          expect(response.status).toBe(204);
          expect(response.body.length).toBe(0);
          // Unlike the 405, the 204 does carry the configured headers (docs/serving.md Q9).
          expectSixHeaders(response);
        } else {
          expect(response.status).toBe(405);
        }

        for (const token of tokens) {
          expect(FORBIDDEN_ALLOW).not.toContain(token);
        }
      });

      test(`edge ${method} is 403 or 405 with the six headers and never 200`, async () => {
        const response: RawResponse = await rawRequest(EDGE_URL, '/', { method });

        recorder.record('edge.methods', method, summary(response));

        expect([403, 405]).toContain(response.status);
        expectSixHeaders(response);

        // `Allow` is asserted only on an answer the server generated (405); a
        // gateway 403 cannot carry it.
        if (response.status === 405) {
          for (const token of allowTokens(response)) {
            expect(FORBIDDEN_ALLOW).not.toContain(token);
          }
        }
      });
    }

    // The asterisk form names the server, not a path: Go's net/http answers it before Traefik
    // routes, so no middleware can add a header or deny it (docs/serving.md, edge contract
    // item 2, a recorded deviation). What must hold is that the answer says nothing; a Traefik
    // that routes it one day has to give the denied-method answer of the rows above.
    test('edge OPTIONS * is the empty answer of the entry point, or the method deny', async () => {
      const response: RawResponse = await rawRequest(EDGE_URL, '*', { method: 'OPTIONS' });

      recorder.record('edge.methods', 'OPTIONS *', summary(response));

      if (response.status === 200) {
        expect(response.body.length).toBe(0);
        expect(allowTokens(response)).toEqual([]);
      } else {
        expect([403, 405]).toContain(response.status);
        expectSixHeaders(response);
      }
    });
  });

  for (const layer of LAYERS) {
    test.describe(`${layer.name}: cache classes`, () => {
      test('a hashed asset found in the home page is immutable (class 1)', async () => {
        const asset: string = await firstHashedAsset(layer.name);
        const response: RawResponse = await rawRequest(layer.url, asset);

        recorder.record(`${layer.name}.cache`, asset, summary(response));

        expect(response.status).toBe(200);
        expect(headerValue(response.headers, 'cache-control')).toBe(CLASS_1_CACHE);
        expectSixHeaders(response);
      });

      for (const path of ['/', '/robots.txt']) {
        test(`${path} is revalidated (class 2)`, async () => {
          const response: RawResponse = await rawRequest(layer.url, path);

          recorder.record(`${layer.name}.cache`, path, summary(response));

          expect(response.status).toBe(200);
          expect(headerValue(response.headers, 'cache-control')).toBe(CLASS_2_CACHE);
          expectSixHeaders(response);
        });
      }

      // scripts/ci/test-image.sh checks /layout/runtime-config.js, which only a mount provides.
      for (const path of ['/version.json', '/sw.js']) {
        test(`${path} is stored nowhere`, async () => {
          const response: RawResponse = await rawRequest(layer.url, path);

          recorder.record(`${layer.name}.cache`, path, summary(response));

          expect(response.status).toBe(200);
          expect(headerValue(response.headers, 'cache-control')).toBe(UNCACHED);
          expectSixHeaders(response);
        });
      }

      test('If-Modified-Since answers 304 with the six headers', async () => {
        const fresh: RawResponse = await rawRequest(layer.url, '/robots.txt');
        const lastModified: string | undefined = headerValue(fresh.headers, 'last-modified');

        // The server sends Last-Modified and no ETag, so it is the validator.
        expect(lastModified, 'robots.txt carries no Last-Modified').toBeDefined();

        const response: RawResponse = await rawRequest(layer.url, '/robots.txt', {
          headers: { 'if-modified-since': lastModified as string },
        });

        recorder.record(`${layer.name}.cache`, '/robots.txt If-Modified-Since', {
          ...summary(response),
          etag: headerValue(fresh.headers, 'etag') ?? null,
        });

        expect(response.status).toBe(304);
        expect(response.body.length).toBe(0);
        expectSixHeaders(response);
      });
    });

    test.describe(`${layer.name}: pre-compressed siblings`, () => {
      for (const encoding of ['gzip', 'br']) {
        const extension: string = encoding === 'gzip' ? 'gz' : 'br';

        test(`Accept-Encoding: ${encoding} negotiates .${extension} when present`, async () => {
          const asset: string = await firstHashedAsset(layer.name);
          const sibling: string = join(SITE_ROOT, `${asset}.${extension}`);
          const response: RawResponse = await rawRequest(layer.url, asset, {
            headers: { 'accept-encoding': encoding },
          });
          const siblingExists: boolean = existsSync(sibling);

          recorder.record(`${layer.name}.compression`, `${asset} ${encoding}`, {
            ...summary(response),
            siblingOnDisk: siblingExists,
            contentEncoding: headerValue(response.headers, 'content-encoding') ?? null,
            vary: headerValue(response.headers, 'vary') ?? null,
          });

          expect(response.status).toBe(200);

          if (siblingExists) {
            expect(headerValue(response.headers, 'content-encoding')).toBe(encoding);
            expect(headerValue(response.headers, 'vary')?.toLowerCase()).toContain(
              'accept-encoding'
            );
          } else {
            // Only the image build writes siblings, not `make build-served-root`: say so in the
            // report and hold the one thing that is true without them, that nothing is
            // compressed at request time.
            test.info().annotations.push({
              type: 'compression-sibling-absent',
              description: `${asset}.${extension} is not on disk; negotiation is only recorded`,
            });
            expect(headerValue(response.headers, 'content-encoding')).toBeUndefined();
          }

          const decode: ((body: Buffer) => Buffer) | undefined = {
            gzip: gunzipSync,
            br: brotliDecompressSync,
          }[headerValue(response.headers, 'content-encoding') ?? ''];

          if (decode !== undefined) {
            const identity: RawResponse = await rawRequest(layer.url, asset);

            expect(decode(response.body).equals(identity.body)).toBe(true);
          }
        });
      }
    });
  }
});

/**
 * WEB-FR-13: a configuration that does not parse must stop the server, never serve. Runs
 * the pinned image (the reference is read from `docker-compose.serving.yml`, so there is
 * one pin) with a deliberately broken TOML on a container with no network: a non-zero exit
 * inside the timeout proves it stopped, the parser's own diagnostic proves the server got as
 * far as reading the file (a container Docker refused to start exits non-zero too), and the
 * absence of a listener (no network, no
 * published port, no "listening" line) proves it never served.
 */
test.describe('a configuration that does not parse', () => {
  const COMPOSE_IMAGE: RegExp = /^\s*image:\s*(ghcr\.io\/static-web-server\/\S+)\s*$/m;
  const TIMEOUT_MS: number = 30_000;

  function runWith(toml: string): SpawnSyncReturns<string> {
    const image: string | undefined = COMPOSE_IMAGE.exec(
      readFileSync('docker-compose.serving.yml', 'utf8')
    )?.[1];

    expect(image).toBeDefined();

    const directory: string = mkdtempSync(join(tmpdir(), 'serving-broken-'));
    const name: string = `serving-broken-${randomUUID()}`;

    try {
      chmodSync(directory, 0o755);
      writeFileSync(join(directory, 'broken.toml'), toml, { mode: 0o644 });

      return spawnSync(
        'docker',
        [
          'run',
          '--rm',
          '--name',
          name,
          '--read-only',
          '--network',
          'none',
          '--user',
          '65532:65532',
          '--cap-drop',
          'ALL',
          '-v',
          `${directory}:/etc/static-web-server:ro`,
          image as string,
          '--config-file',
          '/etc/static-web-server/broken.toml',
        ],
        { encoding: 'utf8', timeout: TIMEOUT_MS }
      );
    } finally {
      // A timed-out run leaves the container behind; --rm only fires on exit.
      spawnSync('docker', ['rm', '-f', name], { encoding: 'utf8' });
      rmSync(directory, { recursive: true, force: true });
    }
  }

  // The third column is the text of SWS 2.44.4 (src/settings/file.rs) for that failure.
  for (const [name, toml, diagnostic] of [
    ['an unclosed table', '[general\nport = \n', 'could not parse input as TOML'],
    [
      'a value of the wrong type',
      '[general]\nport = "not-a-port"\n',
      'error during toml configuration file deserialization',
    ],
  ] as const) {
    test(`${name} exits non-zero within the timeout and never serves`, () => {
      const result: SpawnSyncReturns<string> = runWith(toml);
      const output: string = `${result.stdout}${result.stderr}`;

      recorder.record('config.parseFailure', name, {
        status: result.status,
        timedOut: result.error !== undefined,
        listening: /listening/i.test(output),
        diagnosed: output.includes(diagnostic),
      });

      expect(result.error).toBeUndefined();
      expect(result.status).not.toBeNull();
      expect(result.status).not.toBe(0);
      expect(output).toContain(diagnostic);
      expect(output).not.toMatch(/listening/i);
    });
  }
});
