/**
 * Gate the image-root filter, the retention planner and the listing test of the
 * static-web-server image (issue #552, story S19.3, T19.3.5).
 *
 * The rules are held against inputs the repository does not contain (a hostile path, a
 * manifest with two open entries, an expired set sharing a font with the current build, an
 * orphan `.br`) rather than only against the committed policy, which by construction
 * already satisfies them. The filesystem half runs on temporary directories, so the
 * build-then-prune chain is exercised for real: a release is copied, becomes a
 * predecessor, falls out of the window and is gone from the next listing while its shared
 * hashed path stays.
 *
 * It reads its subjects from disk and imports nothing from `src/`, so it adds no files to
 * the client coverage denominator.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  AllowList,
  Annotation,
  ChunkIndex,
  ListingVerifier,
  RetentionManifest,
  RetentionPlanner,
  ServedRoutes,
  ServedRootBuilder,
  Siblings,
  Timestamp,
  UriPath,
} from '../../../../scripts/ci/served-root.mjs';
import type {
  PlanInput,
  RetentionEntry,
  RetentionManifestDocument,
} from '../../../../scripts/ci/served-root.mjs';
import {
  Annotation as ServingConfigAnnotation,
  UNMAPPED_ROUTES,
} from '../../../../scripts/ci/serving-config.mjs';

const REPO_ROOT: string = path.resolve(__dirname, '../../../..');

function readJson(relativePath: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8')) as unknown;
}

const policy = readJson('config/serving-policy.json') as {
  files: string[];
  directories: string[];
  extensions: string[];
};
const routes = readJson('config/routes.json') as Record<string, string>;
const allowList = new AllowList(policy);

const DIGEST: string = `sha256:${'a'.repeat(64)}`;
const NOW = '2026-12-20T00:00:00Z';

function daysBefore(days: number, from: string = NOW): string {
  return new Date(Date.parse(from) - days * 86_400_000).toISOString();
}

function entry(
  release: string,
  endOfService: string | null,
  chunkIndex: string[],
  extra: Partial<RetentionEntry> = {}
): RetentionEntry {
  return {
    release,
    releaseDate: daysBefore(100),
    endOfService,
    abortedBeforeUserWeight: false,
    chunkIndex,
    ...extra,
  };
}

function manifestOf(...entries: RetentionEntry[]): RetentionManifestDocument {
  return { schema: 1, predecessorDigest: DIGEST, entries };
}

const CURRENT = {
  release: 'current',
  releaseDate: NOW,
  chunkIndex: ['/_next/static/chunks/current.js'],
};

function plan(overrides: Partial<PlanInput> = {}) {
  return RetentionPlanner.plan({
    current: CURRENT,
    predecessorManifest: null,
    predecessorDigest: overrides.predecessorManifest === undefined ? null : DIGEST,
    now: NOW,
    ...overrides,
  });
}

function chunk(name: string): string {
  return `/_next/static/chunks/${name}.js`;
}

describe('UriPath', () => {
  test.each([
    ['/sw.js', true],
    ['/.well-known/security.txt', true],
    ['/_next/static/a b.js', true],
    ['', false],
    ['/', false],
    ['sw.js', false],
    ['/a//b.js', false],
    ['/a/./b.js', false],
    ['/a/../b.js', false],
    ['/a/b/', false],
    ['/%73w.js', false],
    ['/a\\b.js', false],
    ['/a\u0000.js', false],
    ['/a\u001f.js', false],
    ['/a\u007f.js', false],
  ])('isSafe(%j) is %s', (value, expected) => {
    expect(UriPath.isSafe(value)).toBe(expected);
  });

  test('isSafe refuses anything that is not a string', () => {
    expect(UriPath.isSafe(42)).toBe(false);
    expect(UriPath.isSafe(null)).toBe(false);
  });

  test.each([
    ['/a/b.JS', 'js'],
    ['/a.b/c', ''],
    ['/a/b.tar.gz', 'gz'],
    ['/a.', ''],
    ['/robots.txt', 'txt'],
  ])('extension(%j) is %j', (value, expected) => {
    expect(UriPath.extension(value)).toBe(expected);
  });
});

describe('Siblings', () => {
  test.each([
    ['/_next/static/a.js.br', '/_next/static/a.js'],
    ['/_next/static/a.js.gz', '/_next/static/a.js'],
    ['/_next/static/a.js', null],
    ['/_next/static/a.br.js', null],
    ['/_next/static/a.js.br.gz', null],
    ['/_next/static/a.js.gz.br', null],
  ])('originalOf(%j) is %j', (value, expected) => {
    expect(Siblings.originalOf(value)).toBe(expected);
  });

  test('of lists the br then the gz sibling', () => {
    expect(Siblings.of('/a.js')).toEqual(['/a.js.br', '/a.js.gz']);
  });

  test.each([
    ['/a.js', true],
    ['/a.css', true],
    ['/a.HTML', true],
    ['/a.json', true],
    ['/a.svg', true],
    ['/a.txt', true],
    ['/a.webmanifest', true],
    ['/a.xml', true],
    ['/a.webp', false],
    ['/a.woff2', false],
    ['/a', false],
  ])('isCompressible(%j) is %s', (value, expected) => {
    expect(Siblings.isCompressible(value)).toBe(expected);
  });
});

describe('Timestamp', () => {
  test.each([
    ['2026-12-20T00:00:00Z', Date.UTC(2026, 11, 20)],
    ['2026-12-20T00:00:00.500Z', Date.UTC(2026, 11, 20, 0, 0, 0, 500)],
    ['2026-12-20T00:00:00.000Z', Date.UTC(2026, 11, 20)],
    ['2026-12-20T23:59:59.999Z', Date.UTC(2026, 11, 20, 23, 59, 59, 999)],
  ])('parses %s', (value, expected) => {
    expect(Timestamp.parse(value, 'when')).toBe(expected);
  });

  test.each([
    ['yesterday'],
    ['2026-12-20'],
    ['2026-12-20 00:00:00Z'],
    ['2026-13-45T00:00:00Z'],
    ['x2026-12-20T00:00:00Z'],
    ['2026-12-20T00:00:00Zx'],
    [' 2026-12-20T00:00:00Z'],
    ['2026-12-20T04:00:00+04:00'],
    ['2026-12-20T00:00:00+00:00'],
    ['2026-12-20T00:00:00.5Z'],
    ['2026-12-20T00:00:00.0000Z'],
    ['2026-12-20T24:00:00Z'],
    ['2026-02-30T00:00:00Z'],
    [''],
    [['2026-12-20T00:00:00Z']],
    [42],
    [null],
  ])('refuses %j and names the field', value => {
    expect(() => Timestamp.parse(value, 'when')).toThrow(/^when must be an ISO 8601 date-time/);
  });
});

describe('Annotation', () => {
  test('is the one shared with the serving-config generator', () => {
    expect(Annotation).toBe(ServingConfigAnnotation);
  });

  test('escapes the characters that would let a file name inject a workflow command', () => {
    expect(Annotation.error('a%b\r\nc::warning::x')).toBe('::error::a%25b%0D%0Ac::warning::x');
    expect(Annotation.warning('a%b\r\nc::error::x')).toBe('::warning::a%25b%0D%0Ac::error::x');
  });
});

describe('AllowList', () => {
  test.each([
    '/sw.js',
    '/index.html',
    '/.well-known/security.txt',
    '/robots.txt',
    '/_next/static/chunks/a.js',
    '/_next/static/css/a.css',
    '/_next/static/media/a.woff2',
    '/en/docs/api.html',
    '/images/a.webp',
    '/layout/favicon/a.png',
    '/en/UPPER.JS',
  ])('serves %s', value => {
    expect(allowList.isServed(value)).toBe(true);
  });

  test.each([
    '/secret.json',
    '/.env',
    '/x.map',
    '/_next/static/chunks/a.js.map',
    '/en/data.json',
    '/offline',
    '/en',
    '/_next',
    '/_next/static/a.js/',
    '/%73w.js',
    '/_next/%2E%2E/sw.js',
    '/_next/../sw.js',
    '/_next/./a.js',
    '/_next//a.js',
    '/_next/static/.hidden/a.js',
    '/en/.x.js',
    '/en/.js',
    '/.git/config',
    '/.well-known/other.txt',
    '/other/a.js',
    '/a.js',
    'sw.js',
    '/_next/a\\b.js',
    '/en/a.br',
    '/robots.txt.gz',
    '/hasOwnProperty.js',
  ])('does not serve %s', value => {
    expect(allowList.isServed(value)).toBe(false);
  });

  test('keeps the sibling of a served original and nothing else', () => {
    expect(allowList.isKept('/_next/static/a.js')).toBe(true);
    expect(allowList.isKept('/_next/static/a.js.br')).toBe(true);
    expect(allowList.isKept('/_next/static/a.js.gz')).toBe(true);
    expect(allowList.isKept('/robots.txt.gz')).toBe(true);
    expect(allowList.isKept('/secret.json.gz')).toBe(false);
    expect(allowList.isKept('/_next/static/a.map.br')).toBe(false);
    expect(allowList.isKept('/_next/static/a.js.br.gz')).toBe(false);
    expect(allowList.isKept('/secret.json')).toBe(false);
  });

  test('lists its exact files sorted and unchanged by the caller', () => {
    const { files } = allowList;
    expect(files).toEqual([...policy.files].sort());
    files.pop();
    expect(allowList.files).toHaveLength(policy.files.length);
  });

  test.each([
    ['null policy', null],
    ['no directories', { files: ['/a.js'], extensions: ['js'] }],
    ['empty directories', { directories: [], files: ['/a.js'], extensions: ['js'] }],
    ['non-string directory', { directories: [1], files: ['/a.js'], extensions: ['js'] }],
    ['one non-string directory', { directories: ['a', 1], files: ['/a.js'], extensions: ['js'] }],
    ['no files', { directories: ['a'], extensions: ['js'] }],
    ['files not an array', { directories: ['a'], files: '/a.js', extensions: ['js'] }],
    ['no extensions', { directories: ['a'], files: ['/a.js'] }],
  ])('refuses %s', (_label, bad) => {
    expect(() => new AllowList(bad)).toThrow(/^policy\.\w+ must be a non-empty array of strings$/);
  });

  test.each([
    [{ directories: ['a/b'], files: ['/a.js'], extensions: ['js'] }, /directory "a\/b"/],
    [{ directories: ['.git'], files: ['/a.js'], extensions: ['js'] }, /directory "\.git"/],
    [{ directories: ['a'], files: ['/a/../b.js'], extensions: ['js'] }, /file "\/a\/\.\.\/b\.js"/],
    [{ directories: ['a'], files: ['/%73w.js'], extensions: ['js'] }, /file "\/%73w\.js"/],
    [{ directories: ['a'], files: ['/a.js'], extensions: ['map'] }, /extension "map"/],
    [{ directories: ['a'], files: ['/a.js'], extensions: ['json'] }, /extension "json"/],
    [{ directories: ['a'], files: ['/a.js'], extensions: ['Js'] }, /extension "Js"/],
    [{ directories: ['a'], files: ['/a.js'], extensions: ['.js'] }, /extension "\.js"/],
    [{ directories: ['a'], files: ['/a.js'], extensions: [''] }, /extension ""/],
    [{ directories: ['a'], files: ['/a.js'], extensions: ['js x'] }, /extension "js x"/],
    [{ directories: ['a'], files: ['/a.js'], extensions: ['x js'] }, /extension "x js"/],
  ])('refuses a hostile policy entry %#', (bad, message) => {
    expect(() => new AllowList(bad)).toThrow(message);
  });

  // Every row is a path of the export. scripts/ci/verify-edge-allowlist.mjs proves on every pull
  // request that the allow-list covers the whole export.
  test.each([
    '/index.html',
    '/en.html',
    '/404.html',
    '/favicon.svg',
    '/supportUkraine.svg',
    '/vercel.svg',
    '/swagger.html',
    '/swagger-schema.json',
    '/robots.txt',
    '/sitemap.xml',
    '/version.json',
    '/.well-known/security.txt',
    '/_next/static/chunks/main-0f1e2d.js',
    '/_next/static/css/8b2c1d.css',
    '/_next/static/media/tablet.c1e077c2_96.webp',
    '/_next/static/media/inter.woff2',
    '/_next/static/media/hero.jpg',
    '/_next/static/jbV6vmKCu_JUrGFCr7onL/_buildManifest.js',
    '/en/docs/api.html',
    '/en/logo.svg',
    '/images/swagger/lock.svg',
    '/layout/favicon/favicon.ico',
    '/layout/favicon/site.webmanifest',
    '/layout/favicon/browserconfig.xml',
    '/layout/favicon/32x32.png',
  ])('serves the export path %s', value => {
    expect(allowList.isServed(value)).toBe(true);
  });

  // The fail-closed half (#383): a source map, a dotfile that borrows an allowed extension, its
  // percent-encoded spelling, a dot segment, and the names of object properties.
  test.each([
    '/secret.json',
    '/.env',
    '/style.css',
    '/nested/app.js',
    '/deep/dir/photo.png',
    '/a/b',
    '/blog/post/extra',
    '/one/two/three',
    '/en/docs',
    '/en/.hidden',
    '/en/.hidden.html',
    '/images/.env.js',
    '/_next/.eslintrc.js',
    '/en/%2Ehidden.html',
    '/images/%2Eenv.js',
    '/images/%2eenv.js',
    '/images/%252Eenv.js',
    '/_next/%2Eeslintrc.js',
    '/images/a%2F.env.js',
    '/images/%zz.js',
    '/images/../style.css',
    '/images/./style.css',
    '/images/',
    '/_next/static/chunks/main-0f1e2d.js.map',
    '/_NEXT/static/chunks/main.js',
    '/Swagger',
    '/swaggerx',
    '/about-x',
    '/about',
    '/en.html/',
    '/toString',
    '/constructor',
    '/__proto__',
    'no-leading-slash',
  ])('fails closed for %s', value => {
    expect(allowList.isServed(value)).toBe(false);
  });
});

describe('ChunkIndex', () => {
  test('is the sorted, unique hashed _next/static paths with siblings left out', () => {
    expect(
      ChunkIndex.of([
        '/_next/static/b.js',
        '/index.html',
        '/_next/static/a.js',
        '/_next/static/a.js.br',
        '/_next/static/a.js.gz',
        '/_next/static/b.js',
        '/_next/other/c.js',
        '/en/_next/static/d.js',
      ])
    ).toEqual(['/_next/static/a.js', '/_next/static/b.js']);
  });

  test('is empty for a build without chunks', () => {
    expect(ChunkIndex.of(['/index.html'])).toEqual([]);
  });

  test('isChunk matches only the _next/static prefix', () => {
    expect(ChunkIndex.isChunk('/_next/static/a.js')).toBe(true);
    expect(ChunkIndex.isChunk('/_next/static')).toBe(false);
    expect(ChunkIndex.isChunk('/x/_next/static/a.js')).toBe(false);
  });

  test('validate returns an index that is exactly canonical', () => {
    const index = ['/_next/static/a.js', '/_next/static/b.js'];
    expect(ChunkIndex.validate(index, 'index')).toBe(index);
    expect(ChunkIndex.validate([], 'index')).toEqual([]);
  });

  test.each([
    ['not an array', 'x', /^index must be an array of paths$/],
    ['a non-string item', [1], /^index must be an array of paths$/],
    ['an unsafe path', ['/_next/static/../a.js'], /^index holds "\/_next\/static\/\.\.\/a\.js"/],
    ['a percent escape', ['/_next/static/%61.js'], /^index holds/],
    ['a path outside _next/static', ['/en/a.js'], /^index holds "\/en\/a\.js"/],
    ['an unsorted index', ['/_next/static/b.js', '/_next/static/a.js'], /sorted, unique/],
    ['a duplicate', ['/_next/static/a.js', '/_next/static/a.js'], /sorted, unique/],
    ['a sibling', ['/_next/static/a.js', '/_next/static/a.js.br'], /sorted, unique/],
  ])('validate refuses %s', (_label, value, message) => {
    expect(() => ChunkIndex.validate(value, 'index')).toThrow(message);
  });
});

describe('RetentionManifest.parse', () => {
  test('returns a normalised copy', () => {
    const source = manifestOf(entry('r1', daysBefore(1), ['/_next/static/a.js']));
    const parsed = RetentionManifest.parse(source);
    expect(parsed).toEqual(source);
    expect(parsed.entries[0]).not.toBe(source.entries[0]);
    expect(parsed.entries[0]?.chunkIndex).not.toBe(source.entries[0]?.chunkIndex);
  });

  test('accepts a null predecessor digest', () => {
    expect(RetentionManifest.parse({ schema: 1, predecessorDigest: null, entries: [] })).toEqual({
      schema: 1,
      predecessorDigest: null,
      entries: [],
    });
  });

  const good = entry('r1', daysBefore(1), []);
  test.each([
    ['null', null, /must be an object with schema 1/],
    ['a string', 'x', /must be an object with schema 1/],
    ['schema 2', { schema: 2, predecessorDigest: null, entries: [] }, /schema 1/],
    ['a numeric digest', { schema: 1, predecessorDigest: 5, entries: [] }, /predecessorDigest/],
    ['a missing digest', { schema: 1, entries: [] }, /predecessorDigest/],
    [
      'entries not an array',
      { schema: 1, predecessorDigest: null, entries: {} },
      /entries must be an array/,
    ],
    [
      'a string entry',
      { schema: 1, predecessorDigest: null, entries: ['x'] },
      /entries\[0\] must be an object/,
    ],
    [
      'a null entry',
      { schema: 1, predecessorDigest: null, entries: [null] },
      /entries\[0\] must be an object/,
    ],
    [
      'an array entry',
      { schema: 1, predecessorDigest: null, entries: [[]] },
      /entries\[0\] must be an object/,
    ],
    [
      'an empty release',
      { schema: 1, predecessorDigest: null, entries: [{ ...good, release: ' ' }] },
      /entries\[0\]\.release/,
    ],
    [
      'a numeric release',
      { schema: 1, predecessorDigest: null, entries: [{ ...good, release: 1 }] },
      /entries\[0\]\.release/,
    ],
    [
      'a bad release date',
      { schema: 1, predecessorDigest: null, entries: [{ ...good, releaseDate: 'x' }] },
      /entries\[0\]\.releaseDate must be an ISO/,
    ],
    [
      'a bad end of service',
      { schema: 1, predecessorDigest: null, entries: [{ ...good, endOfService: 'x' }] },
      /entries\[0\]\.endOfService must be an ISO/,
    ],
    [
      'an undefined end of service',
      { schema: 1, predecessorDigest: null, entries: [{ ...good, endOfService: undefined }] },
      /entries\[0\]\.endOfService must be an ISO/,
    ],
    [
      'a non-boolean abort flag',
      { schema: 1, predecessorDigest: null, entries: [{ ...good, abortedBeforeUserWeight: 'no' }] },
      /abortedBeforeUserWeight must be a boolean/,
    ],
    [
      'a bad chunk index',
      { schema: 1, predecessorDigest: null, entries: [{ ...good, chunkIndex: ['/x'] }] },
      /entries\[0\]\.chunkIndex holds/,
    ],
    [
      'a twin release',
      { schema: 1, predecessorDigest: null, entries: [good, good] },
      /holds a release twice/,
    ],
  ])('refuses %s', (_label, value, message) => {
    expect(() => RetentionManifest.parse(value)).toThrow(message);
  });
});

describe('RetentionPlanner', () => {
  test('the first image holds one entry for its own build and no predecessor digest', () => {
    const result = plan();
    expect(result).toEqual({
      manifest: {
        schema: 1,
        predecessorDigest: null,
        entries: [
          {
            release: 'current',
            releaseDate: NOW,
            endOfService: null,
            abortedBeforeUserWeight: false,
            chunkIndex: [chunk('current')],
          },
        ],
      },
      keepPaths: [chunk('current')],
      deletePaths: [],
      expired: [],
    });
  });

  test('a set beyond the two newest previous releases is expired, unshared paths deleted', () => {
    const predecessor = manifestOf(
      entry('r1', daysBefore(40), [chunk('r1')]),
      entry('r2', daysBefore(30), [chunk('r2')]),
      entry('r3', daysBefore(20), [chunk('r3')]),
      entry('r4', null, [chunk('r4')])
    );
    const result = plan({
      predecessorManifest: predecessor,
      predecessorDigest: DIGEST,
    });
    expect(result.expired).toEqual(['r1', 'r2']);
    expect(result.deletePaths).toEqual([chunk('r1'), chunk('r2')]);
    expect(result.keepPaths).toEqual([chunk('current'), chunk('r3'), chunk('r4')]);
    expect(result.manifest.entries.map(e => e.release)).toEqual(['r3', 'r4', 'current']);
    expect(result.manifest.predecessorDigest).toBe(DIGEST);
  });

  test('lists the paths to delete sorted whatever the order of the expired entries', () => {
    const result = plan({
      minPrevious: 0,
      predecessorManifest: manifestOf(
        entry('later', daysBefore(30), [chunk('z-late')]),
        entry('earlier', daysBefore(40), [chunk('a-early')])
      ),
      predecessorDigest: DIGEST,
    });
    expect(result.deletePaths).toEqual([chunk('a-early'), chunk('z-late')]);
    expect(result.expired).toEqual(['later', 'earlier']);
  });

  test('the second previous release stays even when it stopped serving pages long ago', () => {
    const result = plan({
      predecessorManifest: manifestOf(
        entry('old', daysBefore(90), [chunk('old')]),
        entry('older', daysBefore(60), [chunk('older')]),
        entry('r3', null, [chunk('r3')])
      ),
      predecessorDigest: DIGEST,
    });
    expect(result.expired).toEqual(['old']);
    expect(result.manifest.entries.map(e => e.release)).toEqual(['older', 'r3', 'current']);
    expect(result.deletePaths).toEqual([chunk('old')]);
  });

  test('the window counts from the end of service, never from the release date', () => {
    const result = plan({
      minPrevious: 0,
      predecessorManifest: manifestOf(
        entry('old-date-recent-end', daysBefore(3), [chunk('a')], { releaseDate: daysBefore(400) }),
        entry('new-date-old-end', daysBefore(30), [chunk('b')], { releaseDate: daysBefore(31) })
      ),
      predecessorDigest: DIGEST,
    });
    expect(result.expired).toEqual(['new-date-old-end']);
    expect(result.keepPaths).toContain(chunk('a'));
    expect(result.deletePaths).toEqual([chunk('b')]);
  });

  test('exactly fourteen days is still inside the window, one millisecond more is not', () => {
    const boundary = (end: string) =>
      plan({
        minPrevious: 0,
        predecessorManifest: manifestOf(entry('edge', end, [chunk('edge')])),
        predecessorDigest: DIGEST,
      }).expired;
    expect(boundary(daysBefore(14))).toEqual([]);
    expect(boundary(new Date(Date.parse(daysBefore(14)) - 1).toISOString())).toEqual(['edge']);
  });

  test('windowDays is honoured', () => {
    const predecessor = manifestOf(entry('r1', daysBefore(8), [chunk('r1')]));
    const expired = (windowDays: number) =>
      plan({
        minPrevious: 0,
        windowDays,
        predecessorManifest: predecessor,
        predecessorDigest: DIGEST,
      }).expired;
    expect(expired(7)).toEqual(['r1']);
    expect(expired(9)).toEqual([]);
  });

  test('an expired set sharing a hashed path with a retained or current set keeps it', () => {
    const shared = '/_next/static/media/font.woff2';
    const result = plan({
      current: { ...CURRENT, chunkIndex: [chunk('current'), shared] },
      predecessorManifest: manifestOf(
        entry('gone', daysBefore(60), [chunk('gone'), shared, '/_next/static/media/kept.woff2']),
        entry('r2', daysBefore(50), ['/_next/static/media/kept.woff2']),
        entry('r3', daysBefore(2), [chunk('r3')])
      ),
      predecessorDigest: DIGEST,
    });
    expect(result.expired).toEqual(['gone']);
    expect(result.deletePaths).toEqual([chunk('gone')]);
    expect(result.keepPaths).toEqual(
      [shared, chunk('current'), '/_next/static/media/kept.woff2', chunk('r3')].sort()
    );
  });

  test('a release aborted before user weight never counts toward the two-release minimum', () => {
    const result = plan({
      predecessorManifest: manifestOf(
        entry('real-old', daysBefore(60), [chunk('real')]),
        entry('aborted-old', daysBefore(30), [chunk('aborted')], { abortedBeforeUserWeight: true }),
        entry('last', daysBefore(1), [chunk('last')])
      ),
      predecessorDigest: DIGEST,
    });
    expect(result.expired).toEqual(['aborted-old']);
    expect(result.manifest.entries.map(e => e.release)).toEqual(['real-old', 'last', 'current']);
  });

  test('an aborted release inside the window is retained like any other', () => {
    const result = plan({
      predecessorManifest: manifestOf(
        entry('real-old', daysBefore(60), [chunk('real')]),
        entry('real-older', daysBefore(55), [chunk('realer')]),
        entry('aborted-new', daysBefore(2), [chunk('aborted')], { abortedBeforeUserWeight: true })
      ),
      predecessorDigest: DIGEST,
    });
    expect(result.expired).toEqual([]);
    expect(result.keepPaths).toContain(chunk('aborted'));
  });

  test('the predecessor is marked aborted on request and then stops counting', () => {
    const prior = () =>
      manifestOf(
        entry('a', daysBefore(60), [chunk('a')]),
        entry('b', daysBefore(50), [chunk('b')]),
        entry('p', null, [chunk('p')])
      );
    const counted = plan({
      predecessorManifest: prior(),
      predecessorDigest: DIGEST,
    });
    expect(counted.expired).toEqual(['a']);
    const aborted = plan({
      predecessorManifest: prior(),
      predecessorDigest: DIGEST,
      predecessorAborted: true,
    });
    expect(aborted.expired).toEqual([]);
    const predecessor = aborted.manifest.entries.find(e => e.release === 'p');
    expect(predecessor).toEqual(
      expect.objectContaining({ endOfService: null, abortedBeforeUserWeight: true })
    );
  });

  describe('the release that prod still serves', () => {
    const held = () =>
      manifestOf(
        entry('held', daysBefore(60), [chunk('held')]),
        entry('b', daysBefore(50), [chunk('b')]),
        entry('c', daysBefore(2), [chunk('c')]),
        entry('p', null, [chunk('p')])
      );
    const planned = (servingRelease: string | null) =>
      plan({ predecessorManifest: held(), predecessorDigest: DIGEST, servingRelease });

    test('is open again and keeps its chunks, however old it is', () => {
      expect(planned(null).expired).toEqual(['held', 'b']);
      const result = planned('held');
      expect(result.expired).toEqual(['b']);
      expect(result.keepPaths).toContain(chunk('held'));
      expect(result.manifest.entries.find(e => e.release === 'held')?.endOfService).toBeNull();
    });

    test('is kept in addition to the two most recent releases', () => {
      const prior = manifestOf(
        entry('held', daysBefore(23), [chunk('held')]),
        entry('b', daysBefore(22), [chunk('b')]),
        entry('aborted', null, [chunk('aborted')], { abortedBeforeUserWeight: true }),
        entry('p', null, [chunk('p')])
      );
      const result = plan({
        predecessorManifest: prior,
        predecessorDigest: DIGEST,
        servingRelease: 'held',
      });
      expect(result.expired).toEqual([]);
      expect(result.keepPaths).toEqual(expect.arrayContaining([chunk('b'), chunk('held')]));
    });

    test('gets a new end of service from the first build that prod has left it at', () => {
      const next = plan({
        current: { ...CURRENT, release: 'next' },
        predecessorManifest: planned('held').manifest,
        predecessorDigest: DIGEST,
      });
      expect(next.manifest.entries.find(e => e.release === 'held')?.endOfService).toBe(
        daysBefore(-7)
      );
    });

    test.each(['p', 'unknown'])('changes nothing when it is %s', release => {
      expect(planned(release)).toEqual(planned(null));
    });
  });

  test('an entry keeps an abort flag it already carries', () => {
    const result = plan({
      predecessorManifest: manifestOf(
        entry('p', null, [chunk('p')], { abortedBeforeUserWeight: true })
      ),
      predecessorDigest: DIGEST,
    });
    expect(result.manifest.entries[0]?.abortedBeforeUserWeight).toBe(true);
  });

  test('the predecessor stays open and never expires, whatever its age', () => {
    const result = plan({
      minPrevious: 0,
      predecessorManifest: manifestOf(entry('p', null, [chunk('p')])),
      predecessorDigest: DIGEST,
    });
    expect(result.expired).toEqual([]);
    expect(result.manifest.entries.map(e => e.endOfService)).toEqual([null, null]);
  });

  test('every open entry before the predecessor is closed a week after the build', () => {
    const result = plan({
      predecessorManifest: manifestOf(
        entry('a', null, [chunk('a')]),
        entry('b', daysBefore(3), [chunk('b')]),
        entry('c', null, [chunk('c')], { abortedBeforeUserWeight: true }),
        entry('p', null, [chunk('p')])
      ),
      predecessorDigest: DIGEST,
    });
    const observed = daysBefore(-7);
    expect(result.manifest.entries.map(e => e.endOfService)).toEqual([
      observed,
      daysBefore(3),
      observed,
      null,
      null,
    ]);
    expect(result.manifest.entries[2]?.abortedBeforeUserWeight).toBe(true);
  });

  describe('over a series of releases', () => {
    function release(
      name: string,
      now: string,
      predecessorManifest: RetentionManifestDocument | null
    ) {
      return RetentionPlanner.plan({
        current: { release: name, releaseDate: now, chunkIndex: [chunk(name)] },
        predecessorManifest,
        predecessorDigest: predecessorManifest === null ? null : DIGEST,
        now,
      });
    }

    test('a long wait between build and rollout does not shorten the window', () => {
      // B is built on 1 December and replaces A only on the 15th; C and D follow within two days.
      const a = release('a', '2026-11-20T00:00:00Z', null).manifest;
      const b = release('b', '2026-12-01T00:00:00Z', a).manifest;
      const c = release('c', '2026-12-15T12:00:00Z', b).manifest;
      const d = release('d', '2026-12-17T00:00:00Z', c);
      expect(d.expired).toEqual([]);
      expect(d.keepPaths).toContain(chunk('a'));

      // A left on the 15th: the first build that may drop it comes 14 days and the margin later.
      const last = release('e', '2027-01-05T12:00:00Z', d.manifest);
      expect(last.keepPaths).toContain(chunk('a'));
      expect(release('e', '2027-01-05T12:00:00.001Z', d.manifest).expired).toEqual(['a']);
    });

    test('builds that are never released do not start the clock', () => {
      const a = release('a', '2026-10-01T00:00:00Z', null).manifest;
      const b = release('b', '2026-10-02T00:00:00Z', a).manifest;
      release('unreleased', '2026-10-03T00:00:00Z', b);
      const c = release('c', '2026-12-01T00:00:00Z', b).manifest;
      expect(c.entries[0]?.endOfService).toBe('2026-12-08T00:00:00.000Z');
    });

    test('the retained set stays bounded when a release goes out every day', () => {
      let manifest: RetentionManifestDocument | null = null;
      const sizes: number[] = [];
      for (let day = 0; day < 90; day += 1) {
        manifest = release(`r${day}`, daysBefore(90 - day), manifest).manifest;
        sizes.push(manifest.entries.length);
      }
      // The current build, its predecessor and the releases of the last 14 + 7 days.
      expect(Math.max(...sizes)).toBe(24);
      expect(sizes.at(-1)).toBe(24);
    });
  });

  test('minPrevious sets how many previous releases are guaranteed', () => {
    const predecessor = () =>
      manifestOf(
        entry('a', daysBefore(90), [chunk('a')]),
        entry('b', daysBefore(80), [chunk('b')]),
        entry('c', daysBefore(70), [chunk('c')])
      );
    const expired = (minPrevious: number) =>
      plan({ minPrevious, predecessorManifest: predecessor(), predecessorDigest: DIGEST }).expired;
    expect(expired(0)).toEqual(['a', 'b', 'c']);
    expect(expired(1)).toEqual(['a', 'b']);
    expect(expired(2)).toEqual(['a']);
    expect(expired(3)).toEqual([]);
    expect(expired(10)).toEqual([]);
  });

  test('ranks by end of service, then release date, then stored order', () => {
    const run = (entries: RetentionEntry[]) =>
      plan({
        minPrevious: 1,
        predecessorManifest: manifestOf(...entries),
        predecessorDigest: DIGEST,
      }).expired;
    const end = daysBefore(40);
    // Later end of service wins.
    expect(
      run([entry('x', daysBefore(41), []), entry('y', end, []), entry('z', daysBefore(42), [])])
    ).toEqual(['x', 'z']);
    // Same end, later release date wins.
    expect(
      run([
        entry('x', end, [], { releaseDate: daysBefore(50) }),
        entry('y', end, [], { releaseDate: daysBefore(45) }),
      ])
    ).toEqual(['x']);
    // Same end and date: the stored order decides, the earlier entry ranks first.
    expect(run([entry('a', end, []), entry('b', end, [])])).toEqual(['b']);
    expect(run([entry('b', end, []), entry('a', end, [])])).toEqual(['a']);
  });

  test('does not mutate its inputs and returns copies', () => {
    const predecessor = manifestOf(entry('p', null, [chunk('p')]));
    const snapshot = JSON.stringify(predecessor);
    const current = { ...CURRENT, chunkIndex: [chunk('current')] };
    const result = plan({
      current,
      predecessorManifest: predecessor,
      predecessorDigest: DIGEST,
    });
    expect(JSON.stringify(predecessor)).toBe(snapshot);
    expect(result.manifest.entries[1]?.chunkIndex).not.toBe(current.chunkIndex);
  });

  test('records the digest it copied from, not the one stored in the predecessor manifest', () => {
    const other = `sha256:${'b'.repeat(64)}`;
    const result = plan({
      predecessorManifest: manifestOf(entry('p', daysBefore(1), [])),
      predecessorDigest: other,
    });
    expect(result.manifest.predecessorDigest).toBe(other);
  });

  const closedEntry = entry('p', daysBefore(1), []);
  test.each([
    [
      'an abort flag for a predecessor that is not open',
      { predecessorManifest: manifestOf(closedEntry), predecessorAborted: true },
      /no open entry to mark as aborted/,
    ],
    [
      'the current release twice',
      { predecessorManifest: manifestOf(entry('current', daysBefore(1), [])) },
      /release current is already in the predecessor manifest/,
    ],
    [
      'a manifest without a digest',
      { predecessorManifest: manifestOf(closedEntry), predecessorDigest: null },
      /needs the digest/,
    ],
    [
      'a manifest with an empty digest',
      { predecessorManifest: manifestOf(closedEntry), predecessorDigest: '' },
      /needs the digest/,
    ],
    [
      'a digest without a manifest',
      { predecessorDigest: DIGEST },
      /needs the predecessor manifest/,
    ],
    ['an unreadable manifest', { predecessorManifest: { schema: 9 } }, /schema 1/],
    ['a bad now', { now: 'later' }, /^now must be an ISO/],
    ['a zero window', { windowDays: 0 }, /windowDays must be a positive number/],
    ['a negative window', { windowDays: -3 }, /windowDays/],
    ['an infinite window', { windowDays: Infinity }, /windowDays/],
    ['a NaN window', { windowDays: Number.NaN }, /windowDays/],
    ['a string window', { windowDays: '14' as unknown as number }, /windowDays/],
    ['a negative minimum', { minPrevious: -1 }, /minPrevious must be a non-negative integer/],
    ['a fractional minimum', { minPrevious: 1.5 }, /minPrevious/],
    ['a bad current release', { current: { ...CURRENT, release: '' } }, /^current\.release/],
    ['a bad current date', { current: { ...CURRENT, releaseDate: 'x' } }, /^current\.releaseDate/],
    [
      'a bad current index',
      { current: { ...CURRENT, chunkIndex: ['/en/a.js'] } },
      /^current\.chunkIndex holds/,
    ],
  ] as Array<[string, Partial<PlanInput>, RegExp]>)('refuses %s', (_label, overrides, message) => {
    expect(() => plan(overrides)).toThrow(message);
  });
});

describe('ServedRoutes', () => {
  test('the unrouted default is the generator list, so there is one definition', () => {
    expect(UNMAPPED_ROUTES).toEqual(['/offline']);
    expect(ServedRoutes.of({ '/': '/index.html', '/offline': '/offline.html' }).sources).toEqual([
      '/',
    ]);
  });

  test('the sources and targets of the committed routes are these', () => {
    const served = ServedRoutes.of(routes);
    expect(served.sources).toEqual([
      '/',
      '/en',
      '/en/',
      '/en/docs/api',
      '/en/docs/api/',
      '/en/privacy',
      '/en/privacy/',
      '/en/terms',
      '/en/terms/',
      '/privacy',
      '/privacy/',
      '/swagger',
      '/swagger/',
      '/terms',
      '/terms/',
    ]);
    expect(served.targets).toEqual([
      '/en.html',
      '/en/docs/api.html',
      '/en/privacy.html',
      '/en/terms.html',
      '/index.html',
      '/offline.html',
      '/privacy.html',
      '/swagger.html',
      '/terms.html',
    ]);
  });

  test('keeps the document of an unrouted route as a target but gives it no source', () => {
    const served = ServedRoutes.of({ '/': '/index.html', '/a': '/a.html', '/b': '/a.html' }, [
      '/b',
    ]);
    expect(served.sources).toEqual(['/', '/a', '/a/']);
    expect(served.targets).toEqual(['/a.html', '/index.html']);
  });

  test.each([
    ['null', null],
    ['an array', ['/a']],
    ['a string', 'x'],
  ])('refuses %s as the routes object', (_label, bad) => {
    expect(() => ServedRoutes.of(bad)).toThrow(/^routes must be an object/);
  });

  test('sorts its sources and targets', () => {
    expect(ServedRoutes.of({ '/z': '/z.html', '/a': '/y.html', '/m': '/b.html' })).toEqual({
      sources: ['/a', '/a/', '/m', '/m/', '/z', '/z/'],
      targets: ['/b.html', '/y.html', '/z.html'],
    });
  });

  test('sorts its deny sources', () => {
    expect(ServedRoutes.denySources(['/b.html', '/a.html'], [])).toEqual([
      '/a',
      '/a/',
      '/b',
      '/b/',
    ]);
  });

  test.each([
    ['an unsafe route', { '/a/../b': '/b.html' }],
    ['a relative route', { a: '/a.html' }],
    ['a non-string target', { '/a': 4 }],
    ['an unsafe target', { '/a': '/../a.html' }],
    ['a non-html target', { '/a': '/a.js' }],
  ])('refuses %s', (_label, bad) => {
    expect(() => ServedRoutes.of(bad)).toThrow(/^route /);
  });

  test('denies the bare form of every top-level document not a route source (spike Q2)', () => {
    const served = ServedRoutes.of(routes);
    expect(ServedRoutes.denySources(allowList.files, served.sources)).toEqual([
      '/404',
      '/404/',
      '/index',
      '/index/',
      '/offline',
      '/offline/',
    ]);
  });

  test('skips nested documents, other extensions and repeats', () => {
    expect(
      ServedRoutes.denySources(
        ['/a.html', '/a.html', '/en/b.html', '/c.js', '/d.HTML', '/.well-known/security.txt'],
        ['/d']
      )
    ).toEqual(['/a', '/a/']);
  });
});

describe('ListingVerifier', () => {
  const served = ServedRoutes.of(routes);
  const deny = ServedRoutes.denySources(allowList.files, served.sources);
  const currentFiles = [
    '/index.html',
    '/en.html',
    '/offline.html',
    '/swagger.html',
    '/404.html',
    '/en/docs/api.html',
    '/en/privacy.html',
    '/en/terms.html',
    '/privacy.html',
    '/terms.html',
    '/sw.js',
    chunk('current'),
  ];
  const retained = chunk('retained');
  const manifest = manifestOf(
    entry('r1', daysBefore(1), [retained]),
    entry('current', null, [chunk('current')])
  );
  const baseListing = [...currentFiles, retained];

  function verify(overrides: Partial<Parameters<typeof ListingVerifier.verify>[0]> = {}): string[] {
    return ListingVerifier.verify({
      listing: baseListing,
      allowListedCurrent: currentFiles,
      manifest,
      routeTargets: served.targets,
      denyRewriteSources: deny,
      allowList,
      ...overrides,
    });
  }

  test('passes when the listing is the allow-listed current files plus the indexes', () => {
    expect(verify()).toEqual([]);
  });

  test('passes with every sibling present when siblings are required', () => {
    const withSiblings = [
      ...baseListing,
      ...baseListing.filter(Siblings.isCompressible).flatMap(Siblings.of),
    ];
    expect(verify({ listing: withSiblings, requireSiblings: true })).toEqual([]);
  });

  test('fails on an unindexed extra path', () => {
    expect(verify({ listing: [...baseListing, chunk('extra')] })).toEqual([
      `unindexed extra path ${chunk('extra')}`,
    ]);
  });

  test('fails on an indexed path that is missing', () => {
    expect(verify({ listing: baseListing.filter(p => p !== retained) })).toEqual([
      `indexed path ${retained} is missing`,
    ]);
  });

  test('fails on a current file that is missing', () => {
    expect(verify({ listing: baseListing.filter(p => p !== '/sw.js') })).toEqual([
      'current path /sw.js is missing',
    ]);
  });

  test('fails on a sibling without its original', () => {
    expect(verify({ listing: [...baseListing, `${chunk('ghost')}.br`] })).toEqual([
      `sibling ${chunk('ghost')}.br has no original`,
    ]);
  });

  test('a sibling of an extra original reports only the original', () => {
    expect(verify({ listing: [...baseListing, chunk('extra'), `${chunk('extra')}.gz`] })).toEqual([
      `unindexed extra path ${chunk('extra')}`,
    ]);
  });

  test('a double suffix is an extra path, not a sibling', () => {
    expect(verify({ listing: [...baseListing, `${retained}.br`, `${retained}.br.gz`] })).toEqual([
      `unindexed extra path ${retained}.br.gz`,
    ]);
  });

  test('requires both siblings of every compressible file only when asked', () => {
    const errors = verify({
      listing: [...baseListing, `${retained}.br`],
      requireSiblings: true,
    });
    expect(errors).toContain(`compressible file ${retained} lacks its sibling ${retained}.gz`);
    expect(errors).not.toContain(`compressible file ${retained} lacks its sibling ${retained}.br`);
    expect(errors).toContain('compressible file /sw.js lacks its sibling /sw.js.br');
    expect(errors).toContain('compressible file /sw.js lacks its sibling /sw.js.gz');
    expect(verify({ listing: [...baseListing, `${retained}.br`] })).toEqual([]);
  });

  test('does not demand siblings of incompressible files', () => {
    const image = '/images/a.webp';
    const everything = [...baseListing, image];
    const errors = verify({
      listing: [...everything, ...everything.filter(Siblings.isCompressible).flatMap(Siblings.of)],
      allowListedCurrent: [...currentFiles, image],
      requireSiblings: true,
    });
    expect(errors).toEqual([]);
  });

  test('fails on a retained file outside the allow-list', () => {
    const bad = '/_next/static/chunks/a.js.map';
    const errors = verify({
      listing: [...baseListing, bad],
      manifest: manifestOf(entry('r1', daysBefore(1), [retained, bad])),
    });
    expect(errors).toEqual([`indexed path ${bad} is outside the allow-list`]);
  });

  test('fails on a current file outside the allow-list', () => {
    expect(
      verify({
        listing: [...baseListing, '/secret.json'],
        allowListedCurrent: [...currentFiles, '/secret.json'],
      })
    ).toEqual(['current path /secret.json is outside the allow-list']);
  });

  test('fails on a served document that is neither a route target nor denied', () => {
    const extra = '/en/extra.html';
    const input = {
      listing: [...baseListing, extra],
      allowListedCurrent: [...currentFiles, extra],
    };
    expect(verify(input)).toEqual([
      `served document ${extra} is neither a route target nor denied at /en/extra`,
    ]);
    expect(verify({ ...input, denyRewriteSources: [...deny, '/en/extra'] })).toEqual([]);
    expect(
      verify({
        listing: [...baseListing, '/en/Upper.HTML'],
        allowListedCurrent: [...currentFiles, '/en/Upper.HTML'],
      })
    ).toEqual(['served document /en/Upper.HTML is neither a route target nor denied at /en/Upper']);
  });

  test('a route target needs no deny rewrite, a denied document needs no route', () => {
    expect(verify({ denyRewriteSources: [] })).toEqual([
      'served document /404.html is neither a route target nor denied at /404',
    ]);
    expect(verify({ routeTargets: [] })).toEqual([
      'served document /en.html is neither a route target nor denied at /en',
      'served document /en/docs/api.html is neither a route target nor denied at /en/docs/api',
      'served document /en/privacy.html is neither a route target nor denied at /en/privacy',
      'served document /en/terms.html is neither a route target nor denied at /en/terms',
      'served document /privacy.html is neither a route target nor denied at /privacy',
      'served document /swagger.html is neither a route target nor denied at /swagger',
      'served document /terms.html is neither a route target nor denied at /terms',
    ]);
  });

  test('fails on a document that is neither a target nor denied even for /index', () => {
    expect(verify({ routeTargets: ['/en.html'], denyRewriteSources: [] })).toEqual(
      expect.arrayContaining([
        expect.stringContaining('served document /index.html is neither a route target'),
        expect.stringContaining('served document /404.html is neither a route target'),
      ])
    );
  });

  test('fails on a route target missing from the root', () => {
    expect(
      verify({
        listing: baseListing.filter(p => p !== '/swagger.html'),
        allowListedCurrent: currentFiles.filter(p => p !== '/swagger.html'),
      })
    ).toEqual(['route target /swagger.html is missing from the served root']);
  });

  test('sorts missing paths, orphan siblings and missing route targets', () => {
    expect(
      verify({
        listing: ['/index.html'],
        allowListedCurrent: ['/index.html', '/sw.js', '/en.html'],
        routeTargets: ['/swagger.html', '/offline.html'],
      })
    ).toEqual([
      'indexed path /_next/static/chunks/current.js is missing',
      'indexed path /_next/static/chunks/retained.js is missing',
      'current path /en.html is missing',
      'current path /sw.js is missing',
      'route target /offline.html is missing from the served root',
      'route target /swagger.html is missing from the served root',
    ]);
    expect(verify({ listing: [...baseListing, '/b.js.gz', '/a.js.br', '/c.js.br'] })).toEqual([
      'sibling /a.js.br has no original',
      'sibling /b.js.gz has no original',
      'sibling /c.js.br has no original',
    ]);
  });

  test('reports every problem, in a stable order', () => {
    const errors = verify({
      listing: [
        ...baseListing.filter(p => p !== retained),
        chunk('zz'),
        chunk('aa'),
        `${chunk('orphan')}.gz`,
      ],
    });
    expect(errors).toEqual([
      `unindexed extra path ${chunk('aa')}`,
      `unindexed extra path ${chunk('zz')}`,
      `indexed path ${retained} is missing`,
      `sibling ${chunk('orphan')}.gz has no original`,
    ]);
  });
});

/* -------------------------------- filesystem half -------------------------------- */

const tmpRoots: string[] = [];

function tmp(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'served-root-'));
  tmpRoots.push(root);
  return root;
}

afterAll(() => {
  for (const root of tmpRoots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeTree(root: string, files: Record<string, string>): void {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
}

function listTree(root: string): string[] {
  const found: string[] = [];
  const visit = (directory: string, prefix: string): void => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = `${prefix}/${item.name}`;
      if (item.isDirectory()) {
        visit(path.join(directory, item.name), relative);
      } else {
        found.push(relative);
      }
    }
  };
  visit(root, '');
  return found.sort();
}

const PAGES: Record<string, string> = {
  '/index.html': '<html>index',
  '/en.html': '<html>en',
  '/offline.html': '<html>offline',
  '/swagger.html': '<html>swagger',
  '/404.html': '<html>404',
  '/en/docs/api.html': '<html>api',
  '/privacy.html': '<html>privacy',
  '/terms.html': '<html>terms',
  '/en/privacy.html': '<html>en privacy',
  '/en/terms.html': '<html>en terms',
};

const OTHER_ALLOWED: Record<string, string> = {
  '/sw.js': 'sw',
  '/robots.txt': 'robots',
  '/sitemap.xml': '<urlset/>',
  '/version.json': '{}',
  '/.well-known/security.txt': 'Contact: mailto:a@b.c',
  '/images/a.webp': 'webp',
  '/layout/favicon/f.png': 'png',
};

const JUNK: Record<string, string> = {
  '/secret.json': '{}',
  '/.env': 'SECRET=1',
  '/x.map': '{}',
  '/README.md': '#',
  '/.git/config': '[core]',
  '/en/data.json': '{}',
  '/_next/static/chunks/a.js.map': '{}',
  '/_next/static/chunks/ghost.js.gz': 'orphan',
  '/secret.json.gz': 'gz',
};

const SHARED = '/_next/static/media/shared.woff2';

function chunksOf(name: string): Record<string, string> {
  return {
    [`/_next/static/chunks/${name}.js`]: name,
    [`/_next/static/chunks/${name}.js.br`]: `${name}-br`,
    [SHARED]: 'shared font',
  };
}

function makeOut(name: string, extra: Record<string, string> = {}): string {
  const out = path.join(tmp(), 'out');
  writeTree(out, { ...PAGES, ...OTHER_ALLOWED, ...JUNK, ...chunksOf(name), ...extra });
  return out;
}

function build(options: {
  out: string;
  dest?: string | undefined;
  manifestPath?: string;
  release?: string;
  now?: string;
  predecessor?: Parameters<typeof ServedRootBuilder.build>[0]['predecessor'];
  requireSiblings?: boolean;
}) {
  const base = tmp();
  return ServedRootBuilder.build({
    outDir: options.out,
    destDir: options.dest ?? path.join(base, 'site'),
    manifestPath: options.manifestPath ?? path.join(base, 'meta', 'retention.json'),
    release: options.release ?? 'r1',
    releaseDate: options.now ?? '2026-01-01T00:00:00Z',
    now: options.now ?? '2026-01-01T00:00:00Z',
    policy,
    routes,
    ...(options.predecessor === undefined ? {} : { predecessor: options.predecessor }),
    ...(options.requireSiblings === undefined ? {} : { requireSiblings: options.requireSiblings }),
  });
}

describe('ServedRootBuilder', () => {
  test('keeps the allow-listed subset and drops source maps, secrets, dotfiles and orphans', () => {
    const out = makeOut('r1');
    const base = tmp();
    const dest = path.join(base, 'site');
    const manifestPath = path.join(base, 'meta', 'retention.json');
    const result = build({ out, dest, manifestPath });

    expect(result.errors).toEqual([]);
    const expected = [
      ...Object.keys(PAGES),
      ...Object.keys(OTHER_ALLOWED),
      '/_next/static/chunks/r1.js',
      '/_next/static/chunks/r1.js.br',
      SHARED,
    ].sort();
    expect(listTree(dest)).toEqual(expected);
    expect(result.listing).toEqual(expected);
    expect(fs.readFileSync(path.join(dest, 'sw.js'), 'utf8')).toBe('sw');
    expect(fs.readFileSync(path.join(dest, '.well-known/security.txt'), 'utf8')).toContain(
      'Contact'
    );
    for (const dropped of ['/secret.json', '/.env', '/x.map', '/README.md', '/.git/config']) {
      expect(fs.existsSync(path.join(dest, dropped))).toBe(false);
    }
  });

  test('the first image has one manifest entry with an exact chunk index, outside root', () => {
    const base = tmp();
    const dest = path.join(base, 'site');
    const manifestPath = path.join(base, 'meta', 'retention.json');
    const result = build({
      out: makeOut('r1'),
      dest,
      manifestPath,
      release: 'r1',
      now: '2026-01-01T00:00:00Z',
    });
    const written = fs.readFileSync(manifestPath, 'utf8');
    expect(written).toBe(`${JSON.stringify(result.manifest, null, 2)}\n`);
    expect(JSON.parse(written)).toEqual({
      schema: 1,
      predecessorDigest: null,
      entries: [
        {
          release: 'r1',
          releaseDate: '2026-01-01T00:00:00Z',
          endOfService: null,
          abortedBeforeUserWeight: false,
          chunkIndex: ['/_next/static/chunks/r1.js', SHARED],
        },
      ],
    });
    expect(listTree(dest).some(p => p.includes('retention'))).toBe(false);
    expect(result.plan.keepPaths).toEqual(['/_next/static/chunks/r1.js', SHARED]);
  });

  test('retains and prunes across a chain of releases, siblings following their originals', () => {
    const run = (
      name: string,
      now: string,
      previous: { dest: string; manifestPath: string } | null
    ) => {
      const base = tmp();
      const dest = path.join(base, 'site');
      const manifestPath = path.join(base, 'meta', 'retention.json');
      const result = build({
        out: makeOut(name),
        dest,
        manifestPath,
        release: name,
        now,
        predecessor:
          previous === null
            ? null
            : {
                dir: previous.dest,
                manifest: JSON.parse(fs.readFileSync(previous.manifestPath, 'utf8')) as unknown,
                digest: DIGEST,
                aborted: false,
              },
      });
      return { dest, manifestPath, result };
    };

    const r1 = run('r1', '2026-01-01T00:00:00Z', null);
    const r2 = run('r2', '2026-01-03T00:00:00Z', r1);
    expect(r2.result.errors).toEqual([]);
    expect(fs.existsSync(path.join(r2.dest, '_next/static/chunks/r1.js'))).toBe(true);
    expect(fs.existsSync(path.join(r2.dest, '_next/static/chunks/r1.js.br'))).toBe(true);
    expect(r2.result.manifest.predecessorDigest).toBe(DIGEST);
    expect(r2.result.manifest.entries).toEqual([
      expect.objectContaining({ release: 'r1', endOfService: null }),
      expect.objectContaining({ release: 'r2', endOfService: null }),
    ]);

    const r3 = run('r3', '2026-01-04T00:00:00Z', r2);
    expect(r3.result.errors).toEqual([]);
    expect(r3.result.plan.expired).toEqual([]);

    // Thirty-six days on: r1 is the third previous release and long out of the window.
    const r4 = run('r4', '2026-02-10T00:00:00Z', r3);
    expect(r4.result.errors).toEqual([]);
    expect(r4.result.plan.expired).toEqual(['r1']);
    expect(r4.result.manifest.entries.map(e => e.release)).toEqual(['r2', 'r3', 'r4']);
    expect(fs.existsSync(path.join(r4.dest, '_next/static/chunks/r1.js'))).toBe(false);
    expect(fs.existsSync(path.join(r4.dest, '_next/static/chunks/r1.js.br'))).toBe(false);
    expect(fs.existsSync(path.join(r4.dest, '_next/static/chunks/r2.js'))).toBe(true);
    expect(fs.existsSync(path.join(r4.dest, '_next/static/chunks/r2.js.br'))).toBe(true);
    expect(fs.existsSync(path.join(r4.dest, '_next/static/chunks/r3.js'))).toBe(true);
    // The font r1 shares with every later release stays.
    expect(fs.readFileSync(path.join(r4.dest, SHARED), 'utf8')).toBe('shared font');
    expect(r4.result.plan.deletePaths).toEqual(['/_next/static/chunks/r1.js']);
    // The predecessor image is never modified.
    expect(fs.existsSync(path.join(r3.dest, '_next/static/chunks/r1.js'))).toBe(true);
    expect(JSON.parse(fs.readFileSync(r4.manifestPath, 'utf8')).entries).toHaveLength(3);
  });

  test('fails the listing and writes no manifest when a route target is missing', () => {
    const out = makeOut('r1');
    fs.rmSync(path.join(out, 'swagger.html'));
    const base = tmp();
    const manifestPath = path.join(base, 'meta', 'retention.json');
    const result = build({ out, manifestPath });
    expect(result.errors).toEqual(['route target /swagger.html is missing from the served root']);
    expect(fs.existsSync(manifestPath)).toBe(false);
  });

  test('an out with nothing servable yields an empty root and a failure per route target', () => {
    const out = path.join(tmp(), 'out');
    writeTree(out, { '/secret.json': '{}' });
    const result = build({ out });
    expect(result.listing).toEqual([]);
    expect(result.errors).toEqual(
      ServedRoutes.of(routes).targets.map(t => `route target ${t} is missing from the served root`)
    );
  });

  test('fails on a served document that is neither a route target nor denied', () => {
    const result = build({ out: makeOut('r1', { '/en/extra.html': '<html>' }) });
    expect(result.errors).toEqual([
      'served document /en/extra.html is neither a route target nor denied at /en/extra',
    ]);
  });

  test('requires siblings of every compressible file when asked and passes when they exist', () => {
    const out = makeOut('r1');
    expect(build({ out, requireSiblings: true }).errors.length).toBeGreaterThan(0);

    const dressed = makeOut('r1');
    const compressible = listTree(dressed).filter(
      p => Siblings.isCompressible(p) && Siblings.originalOf(p) === null
    );
    for (const original of compressible) {
      for (const sibling of Siblings.of(original)) {
        fs.writeFileSync(path.join(dressed, sibling), 'x');
      }
    }
    expect(build({ out: dressed, requireSiblings: true }).errors).toEqual([]);
  });

  test.each([
    [
      'dest inside out',
      (out: string) => ({ dest: path.join(out, 'site') }),
      /must not contain one another/,
    ],
    ['dest equal to out', (out: string) => ({ dest: out }), /must not contain one another/],
    [
      'dest named like a parent-relative child of out',
      (out: string) => ({ dest: path.join(out, '..site') }),
      /must not contain one another/,
    ],
    [
      'out inside dest',
      (out: string) => ({ dest: path.dirname(out) }),
      /must not contain one another/,
    ],
    ['manifest inside dest', () => ({ manifestInDest: true }), /outside the served root/],
  ])('refuses %s', (_label, mutate, message) => {
    const out = makeOut('r1');
    const base = tmp();
    const dest = path.join(base, 'site');
    const overrides = mutate(out) as { dest?: string; manifestInDest?: boolean };
    const finalDest = overrides.dest ?? dest;
    const manifestPath = overrides.manifestInDest
      ? path.join(finalDest, 'retention.json')
      : path.join(base, 'retention.json');
    expect(() => build({ out, dest: finalDest, manifestPath })).toThrow(message);
  });

  test('a manifest path that is the parent of the served root is not inside it', () => {
    const out = makeOut('r1');
    const base = tmp();
    // Not refused as "inside the served root"; it then fails to be written as a directory.
    expect(() => build({ out, dest: path.join(base, 'site'), manifestPath: base })).toThrow(
      /EISDIR/
    );
  });

  test('accepts a dest beside out whose name starts with out', () => {
    const out = makeOut('r1');
    const dest = `${out}-site`;
    expect(build({ out, dest }).errors).toEqual([]);
  });

  test('refuses a missing out, an out that is a file, a non-empty dest and links in out', () => {
    expect(() => build({ out: path.join(tmp(), 'nope') })).toThrow(/does not exist/);

    const file = path.join(tmp(), 'file');
    fs.writeFileSync(file, 'x');
    expect(() => build({ out: file })).toThrow(/does not exist/);

    const busy = path.join(tmp(), 'busy');
    writeTree(busy, { '/old.txt': 'x' });
    expect(() => build({ out: makeOut('r1'), dest: busy })).toThrow(/must be empty or absent/);

    const empty = path.join(tmp(), 'empty');
    fs.mkdirSync(empty);
    expect(build({ out: makeOut('r1'), dest: empty }).errors).toEqual([]);

    const linked = makeOut('r1');
    fs.symlinkSync('/etc/passwd', path.join(linked, 'passwd.js'));
    expect(() => build({ out: linked })).toThrow(/passwd\.js is a link or special file/);
  });

  describe('root safety and atomic publication', () => {
    function stagingLeftovers(dest: string): string[] {
      return fs.readdirSync(path.dirname(dest)).filter(name => name.startsWith('site.staging-'));
    }

    test('refuses an out that is a symlink to a directory', () => {
      const real = makeOut('r1');
      const link = path.join(tmp(), 'out-link');
      fs.symlinkSync(real, link);
      expect(() => build({ out: link })).toThrow(/out directory .* is not a real directory/);
    });

    test('refuses a predecessor directory that is a symlink', () => {
      const real = tmp();
      const link = path.join(tmp(), 'predecessor-link');
      fs.symlinkSync(real, link);
      expect(() =>
        build({
          out: makeOut('r2'),
          release: 'r2',
          predecessor: {
            dir: link,
            manifest: { schema: 1, predecessorDigest: null, entries: [] },
            digest: DIGEST,
            aborted: false,
          },
        })
      ).toThrow(/predecessor directory .* is not a real directory/);
    });

    test('refuses a served root that is a symlink, even to an empty directory', () => {
      const target = tmp();
      const link = path.join(tmp(), 'site-link');
      fs.symlinkSync(target, link);
      expect(() => build({ out: makeOut('r1'), dest: link })).toThrow(/must be empty or absent/);
      expect(fs.readdirSync(target)).toEqual([]);
    });

    test('refuses a served root that is a regular file', () => {
      const file = path.join(tmp(), 'site');
      fs.writeFileSync(file, 'x');
      expect(() => build({ out: makeOut('r1'), dest: file })).toThrow(/must be empty or absent/);
    });

    test('publishes the verified root in one rename and leaves no staging directory', () => {
      const dest = path.join(tmp(), 'site');
      const result = build({ out: makeOut('r1'), dest });
      expect(result.errors).toEqual([]);
      expect(fs.existsSync(path.join(dest, 'index.html'))).toBe(true);
      expect(stagingLeftovers(dest)).toEqual([]);
    });

    test('pins 0755 on directories and 0644 on files whatever the umask or source mode', () => {
      const out = makeOut('r1');
      fs.chmodSync(path.join(out, 'index.html'), 0o600);
      const dest = path.join(tmp(), 'site');
      const previous = process.umask(0o077);
      try {
        expect(build({ out, dest }).errors).toEqual([]);
      } finally {
        process.umask(previous);
      }
      const modeOf = (target: string) => (fs.statSync(target).mode % 0o1000).toString(8);
      const walk = (dir: string): string[] =>
        fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap(child =>
            child.isDirectory()
              ? [path.join(dir, child.name), ...walk(path.join(dir, child.name))]
              : [path.join(dir, child.name)]
          );
      const all = walk(dest);
      const directories = all.filter(item => fs.statSync(item).isDirectory());
      expect(directories.length).toBeGreaterThan(0);
      expect(modeOf(dest)).toBe('755');
      expect(directories.map(modeOf)).toEqual(directories.map(() => '755'));
      const files = all.filter(item => fs.statSync(item).isFile());
      expect(files.map(modeOf)).toEqual(files.map(() => '644'));
    });

    test('a failed publication of the manifest takes the published root back out', () => {
      const base = tmp();
      const dest = path.join(base, 'site');
      const manifestPath = path.join(base, 'meta', 'retention.json');
      const real = fs.renameSync;
      let renames = 0;
      const spy = jest.spyOn(fs, 'renameSync').mockImplementation((...args) => {
        renames += 1;
        if (renames === 2) {
          throw new Error('manifest rename refused');
        }
        return real(...args);
      });
      try {
        expect(() => build({ out: makeOut('r1'), dest, manifestPath })).toThrow(
          'manifest rename refused'
        );
      } finally {
        spy.mockRestore();
      }
      expect(renames).toBe(2);
      expect(fs.existsSync(dest)).toBe(false);
      expect(fs.readdirSync(path.dirname(manifestPath))).toEqual([]);
      expect(stagingLeftovers(dest)).toEqual([]);
    });

    test('a failed manifest publication puts a pre-existing empty root back as it was', () => {
      const base = tmp();
      const dest = path.join(base, 'site');
      fs.mkdirSync(dest);
      fs.chmodSync(dest, 0o750);
      const real = fs.renameSync;
      let renames = 0;
      const spy = jest.spyOn(fs, 'renameSync').mockImplementation((...args) => {
        renames += 1;
        if (renames === 2) {
          throw new Error('manifest rename refused');
        }
        return real(...args);
      });
      try {
        expect(() =>
          build({ out: makeOut('r1'), dest, manifestPath: path.join(base, 'meta', 'm.json') })
        ).toThrow('manifest rename refused');
      } finally {
        spy.mockRestore();
      }
      expect(fs.lstatSync(dest).isDirectory()).toBe(true);
      expect(fs.readdirSync(dest)).toEqual([]);
      expect(fs.lstatSync(dest).mode.toString(8).slice(-3)).toBe('750');
      expect(stagingLeftovers(dest)).toEqual([]);
    });

    test('a failed publication of the manifest leaves an absent root absent', () => {
      const base = tmp();
      const dest = path.join(base, 'site');
      const real = fs.renameSync;
      let renames = 0;
      const spy = jest.spyOn(fs, 'renameSync').mockImplementation((...args) => {
        renames += 1;
        if (renames === 2) {
          throw new Error('manifest rename refused');
        }
        return real(...args);
      });
      try {
        expect(() =>
          build({ out: makeOut('r1'), dest, manifestPath: path.join(base, 'meta', 'm.json') })
        ).toThrow('manifest rename refused');
      } finally {
        spy.mockRestore();
      }
      expect(fs.existsSync(dest)).toBe(false);
    });

    test('names its staging directory after its own pid', () => {
      const base = tmp();
      const dest = path.join(base, 'site');
      const real = fs.mkdtempSync;
      const prefixes: string[] = [];
      const spy = jest.spyOn(fs, 'mkdtempSync').mockImplementation(((prefix: string) => {
        prefixes.push(prefix);
        return real(prefix);
      }) as typeof fs.mkdtempSync);
      try {
        expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
      } finally {
        spy.mockRestore();
      }
      expect(prefixes.filter(prefix => prefix.startsWith(dest))).toEqual([
        `${dest}.staging-${process.pid}-`,
      ]);
    });

    describe('sweeping staging directories by owner', () => {
      function stagingNamed(base: string, name: string): string {
        const directory = path.join(base, name);
        fs.mkdirSync(path.join(directory, 'deep'), { recursive: true });
        fs.writeFileSync(path.join(directory, 'deep', 'a.js'), 'x');
        return directory;
      }

      function deadPid(): number {
        const child = spawnSync(process.execPath, ['-e', '']);
        return child.pid;
      }

      test('keeps the directory of a running build and removes that of a finished one', () => {
        const base = tmp();
        const dest = path.join(base, 'site');
        const running = stagingNamed(base, `site.staging-${process.pid}-aliveX`);
        const finished = stagingNamed(base, `site.staging-${deadPid()}-gone01`);
        expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
        expect(fs.existsSync(running)).toBe(true);
        expect(fs.existsSync(finished)).toBe(false);
      });

      test('treats a process it may not signal as running', () => {
        const base = tmp();
        const dest = path.join(base, 'site');
        const foreign = stagingNamed(base, 'site.staging-4242-other1');
        const spy = jest.spyOn(process, 'kill').mockImplementation(() => {
          throw Object.assign(new Error('not permitted'), { code: 'EPERM' });
        });
        try {
          expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
          expect(spy).toHaveBeenCalledWith(4242, 0);
        } finally {
          spy.mockRestore();
        }
        expect(fs.existsSync(foreign)).toBe(true);
      });

      test('treats any other signalling failure as a finished build', () => {
        const base = tmp();
        const dest = path.join(base, 'site');
        const gone = stagingNamed(base, 'site.staging-4242-gone01');
        const spy = jest.spyOn(process, 'kill').mockImplementation(() => {
          throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
        });
        try {
          expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
        } finally {
          spy.mockRestore();
        }
        expect(fs.existsSync(gone)).toBe(false);
      });

      test('ignores a stale directory that vanished before it was removed', () => {
        const base = fs.realpathSync(tmp());
        const dest = path.join(base, 'site');
        const stale = stagingNamed(base, `site.staging-${deadPid()}-gone01`);
        const real = fs.lstatSync;
        // Another build sweeps it right after this one has looked at it.
        const spy = jest.spyOn(fs, 'lstatSync').mockImplementation(((
          target: string,
          options?: unknown
        ) => {
          const stat = real(target, options as never);
          if (target === stale) {
            fs.rmSync(stale, { recursive: true, force: true });
          }
          return stat;
        }) as unknown as typeof fs.lstatSync);
        try {
          expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
          expect(spy).toHaveBeenCalledWith(stale, expect.anything());
        } finally {
          spy.mockRestore();
        }
      });

      test('leaves everything that is not named exactly like a staging directory', () => {
        const base = tmp();
        const dest = path.join(base, 'site');
        const dead = deadPid();
        const names = [
          'site.staging-0-abcdef',
          `site.staging-0${dead}-abcdef`,
          'site.staging-abandoned',
          `site.staging-${dead}`,
          'site.staging-',
          `site.staging-x${dead}-abcdef`,
          `site.staging-${dead}-abcde`,
          `site.staging-${dead}-abcdefg`,
          `site.staging-${dead}-abc_ef`,
          `other.staging-${dead}-abcdef`,
        ];
        const kept = names.map(name => stagingNamed(base, name));
        expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
        expect(kept.map(item => fs.existsSync(item))).toEqual(names.map(() => true));
      });

      test('leaves a file and a link that carry the name of a staging directory', () => {
        const base = tmp();
        const dest = path.join(base, 'site');
        const file = path.join(base, `site.staging-${deadPid()}-afile1`);
        fs.writeFileSync(file, 'x');
        const link = path.join(base, `site.staging-${deadPid()}-alink1`);
        fs.symlinkSync(tmp(), link);
        expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
        expect(fs.existsSync(file)).toBe(true);
        expect(fs.existsSync(link)).toBe(true);
      });

      test.each([
        ['the export itself', '', false],
        ['the export below it', 'out', false],
        ['the export reached through a link to the parent', '', true],
      ])('never deletes %s when it is named like a staging directory', (_, below, linked) => {
        const base = tmp();
        const directory = path.join(base, `site.staging-${deadPid()}-abcdef`);
        fs.mkdirSync(directory);
        const out = path.join(directory, below);
        fs.cpSync(makeOut('r1'), out, { recursive: true });
        const alias = path.join(tmp(), 'alias');
        fs.symlinkSync(base, alias);
        const dest = path.join(linked ? alias : base, 'site');
        expect(build({ out, dest }).errors).toEqual([]);
        expect(fs.existsSync(path.join(out, 'index.html'))).toBe(true);
      });
    });

    test('a pre-existing empty served root survives a failed build as it was', () => {
      const dest = path.join(tmp(), 'site');
      fs.mkdirSync(dest);
      const out = makeOut('r1');
      fs.rmSync(path.join(out, 'swagger.html'));
      expect(build({ out, dest }).errors).not.toEqual([]);
      expect(fs.readdirSync(dest)).toEqual([]);
    });

    test('sweeps the staging directories an interrupted build left, and only those', () => {
      const base = tmp();
      const dest = path.join(base, 'site');
      const stale = path.join(base, 'site.staging-999999999-abcdef');
      fs.mkdirSync(path.join(stale, 'deep'), { recursive: true });
      fs.writeFileSync(path.join(stale, 'deep', 'a.js'), 'x');
      const unrelated = path.join(base, 'other.staging-keep');
      fs.mkdirSync(unrelated);
      const lookalike = path.join(base, 'site-keep');
      fs.mkdirSync(lookalike);
      expect(build({ out: makeOut('r1'), dest }).errors).toEqual([]);
      expect(fs.existsSync(stale)).toBe(false);
      expect(fs.existsSync(unrelated)).toBe(true);
      expect(fs.existsSync(lookalike)).toBe(true);
      expect(stagingLeftovers(dest)).toEqual([]);
    });

    test('writes the manifest only after the root is renamed into place', () => {
      const base = tmp();
      const dest = path.join(base, 'site');
      const manifestPath = path.join(base, 'meta', 'retention.json');
      const spy = jest.spyOn(fs, 'renameSync').mockImplementation(() => {
        throw new Error('rename refused');
      });
      try {
        expect(() => build({ out: makeOut('r1'), dest, manifestPath })).toThrow('rename refused');
      } finally {
        spy.mockRestore();
      }
      expect(fs.existsSync(manifestPath)).toBe(false);
      expect(fs.readdirSync(path.dirname(manifestPath))).toEqual([]);
      expect(fs.existsSync(dest)).toBe(false);
      expect(stagingLeftovers(dest)).toEqual([]);
    });

    test('a failed listing publishes nothing and cleans its staging directory', () => {
      const out = makeOut('r1');
      fs.rmSync(path.join(out, 'swagger.html'));
      const dest = path.join(tmp(), 'site');
      const result = build({ out, dest });
      expect(result.errors).not.toEqual([]);
      expect(fs.existsSync(dest)).toBe(false);
      expect(stagingLeftovers(dest)).toEqual([]);
    });

    test('a copy failure part-way publishes nothing and cleans its staging directory', () => {
      const dest = path.join(tmp(), 'site');
      const real = fs.copyFileSync;
      let copied = 0;
      const spy = jest.spyOn(fs, 'copyFileSync').mockImplementation((...args) => {
        copied += 1;
        if (copied === 3) {
          throw new Error('disk full');
        }
        return real(...args);
      });
      try {
        expect(() => build({ out: makeOut('r1'), dest })).toThrow('disk full');
      } finally {
        spy.mockRestore();
      }
      expect(copied).toBe(3);
      expect(fs.existsSync(dest)).toBe(false);
      expect(stagingLeftovers(dest)).toEqual([]);
    });
  });

  describe('with a predecessor', () => {
    function seed() {
      const base = tmp();
      const dest = path.join(base, 'site');
      const manifestPath = path.join(base, 'meta', 'retention.json');
      build({ out: makeOut('p1'), dest, manifestPath, release: 'p1' });
      return {
        dest,
        manifest: JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
          entries: Array<{ endOfService: string | null }>;
        },
      };
    }
    function second(
      previous: { dest: string; manifest: unknown },
      overrides: { dir?: string; manifest?: unknown; dest?: string } = {}
    ) {
      return build({
        out: makeOut('p2'),
        dest: overrides.dest,
        release: 'p2',
        now: '2026-01-03T00:00:00Z',
        predecessor: {
          dir: overrides.dir ?? previous.dest,
          manifest: overrides.manifest ?? previous.manifest,
          digest: DIGEST,
          aborted: false,
        },
      });
    }

    test('copies retained chunks and their siblings', () => {
      const previous = seed();
      const result = second(previous);
      expect(result.errors).toEqual([]);
      expect(result.listing).toEqual(
        expect.arrayContaining([
          '/_next/static/chunks/p1.js',
          '/_next/static/chunks/p1.js.br',
          '/_next/static/chunks/p2.js',
        ])
      );
    });

    test('reports an indexed chunk that the predecessor lost', () => {
      const previous = seed();
      fs.rmSync(path.join(previous.dest, '_next/static/chunks/p1.js'));
      expect(second(previous).errors).toEqual([
        'indexed path /_next/static/chunks/p1.js is missing',
        'sibling /_next/static/chunks/p1.js.br has no original',
      ]);
    });

    test('never follows a link standing in for a retained chunk', () => {
      const previous = seed();
      const target = path.join(tmp(), 'elsewhere.js');
      fs.writeFileSync(target, 'host file');
      const link = path.join(previous.dest, '_next/static/chunks/p1.js');
      fs.rmSync(link);
      fs.symlinkSync(target, link);
      const result = second(previous);
      expect(result.errors).toContain('indexed path /_next/static/chunks/p1.js is missing');
      expect(result.listing).not.toContain('/_next/static/chunks/p1.js');
    });

    test('never follows a linked directory on the way to a retained chunk', () => {
      const previous = seed();
      const chunks = path.join(previous.dest, '_next/static/chunks');
      const elsewhere = path.join(tmp(), 'chunks');
      fs.renameSync(chunks, elsewhere);
      fs.symlinkSync(elsewhere, chunks);
      const result = second(previous);
      expect(result.errors).toEqual(['indexed path /_next/static/chunks/p1.js is missing']);
      expect(result.listing).not.toContain('/_next/static/chunks/p1.js');
      expect(result.listing).not.toContain('/_next/static/chunks/p1.js.br');
    });

    test('reads a predecessor whose own parent is reached through a link', () => {
      const previous = seed();
      const alias = path.join(tmp(), 'alias');
      fs.symlinkSync(path.dirname(previous.dest), alias);
      const result = second(previous, { dir: path.join(alias, 'site') });
      expect(result.errors).toEqual([]);
      expect(result.listing).toContain('/_next/static/chunks/p1.js');
    });

    test('never sweeps a predecessor that is named like a staging directory', () => {
      const previous = seed();
      const base = tmp();
      const dir = path.join(base, 'site.staging-999999999-abcdef');
      fs.renameSync(previous.dest, dir);
      expect(second(previous, { dir, dest: path.join(base, 'site') }).errors).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'index.html'))).toBe(true);
    });

    describe('a chunk both builds hold', () => {
      const shared = '/_next/static/chunks/both.js';

      function rebuild(current: string, before: Record<string, string>) {
        const previous = seed();
        writeTree(previous.dest, before);
        const dest = path.join(tmp(), 'site');
        const result = build({
          out: makeOut('p2', { [shared]: current, [`${shared}.gz`]: 'current gz' }),
          dest,
          release: 'p2',
          now: '2026-01-03T00:00:00Z',
          predecessor: {
            dir: previous.dest,
            manifest: previous.manifest,
            digest: DIGEST,
            aborted: false,
          },
        });
        expect(result.errors).toEqual([]);
        expect(fs.readFileSync(path.join(dest, shared), 'utf8')).toBe(current);
        expect(fs.readFileSync(path.join(dest, `${shared}.gz`), 'utf8')).toBe('current gz');
        return path.join(dest, `${shared}.br`);
      }

      test('takes the sibling the current build lacks and keeps the ones it has', () => {
        const br = rebuild('same', {
          [shared]: 'same',
          [`${shared}.br`]: 'previous br',
          [`${shared}.gz`]: 'previous gz',
        });
        expect(fs.readFileSync(br, 'utf8')).toBe('previous br');
      });

      test('takes no sibling of different bytes, nor one whose original is gone', () => {
        const other = { [shared]: 'other', [`${shared}.br`]: 'previous br' };
        expect(fs.existsSync(rebuild('same', other))).toBe(false);
        expect(fs.existsSync(rebuild('same', { [`${shared}.br`]: 'previous br' }))).toBe(false);
      });
    });

    test('a retained path outside the allow-list is neither copied nor accepted', () => {
      const previous = seed();
      const bad = '/_next/static/chunks/leak.js.map';
      writeTree(previous.dest, { [bad]: 'map' });
      const manifest = JSON.parse(JSON.stringify(previous.manifest)) as {
        entries: Array<{ chunkIndex: string[] }>;
      };
      manifest.entries[0]?.chunkIndex.push(bad);
      manifest.entries[0]?.chunkIndex.sort();
      const result = second(previous, { manifest });
      expect(result.listing).not.toContain(bad);
      expect(result.errors).toEqual([
        `indexed path ${bad} is missing`,
        `indexed path ${bad} is outside the allow-list`,
      ]);
    });

    test('marks the predecessor aborted when the caller says so', () => {
      const previous = seed();
      const result = build({
        out: makeOut('p2'),
        release: 'p2',
        now: '2026-01-03T00:00:00Z',
        predecessor: {
          dir: previous.dest,
          manifest: previous.manifest,
          digest: DIGEST,
          aborted: true,
        },
      });
      expect(result.manifest.entries[0]).toEqual(
        expect.objectContaining({ release: 'p1', abortedBeforeUserWeight: true })
      );
    });

    test('refuses a manifest whose index escapes the predecessor directory', () => {
      const previous = seed();
      const manifest = JSON.parse(JSON.stringify(previous.manifest)) as {
        entries: Array<{ chunkIndex: string[] }>;
      };
      manifest.entries[0]?.chunkIndex.push('/_next/static/../../../../etc/passwd');
      expect(() => second(previous, { manifest })).toThrow(/chunkIndex holds/);
    });

    test('refuses a predecessor that is missing or overlaps the served root', () => {
      const previous = seed();
      expect(() => second(previous, { dir: path.join(tmp(), 'gone') })).toThrow(
        /predecessor directory .* does not exist/
      );
      expect(() => second(previous, { dest: path.join(previous.dest, 'child') })).toThrow(
        /predecessor must not contain one another/
      );
      expect(() => second(previous, { dest: path.dirname(previous.dest) })).toThrow(
        /must not contain one another/
      );
    });
  });
});
