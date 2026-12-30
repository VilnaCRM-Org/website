/**
 * Gate the static-web-server configuration generated from `config/serving-policy.json`
 * (issue #552, story S19.3).
 *
 * Like `src/test/unit/seo/sitemap.test.ts`, the rules are exercised over inputs the
 * repository does not contain (hostile paths, CR/LF in header values, a `map` extension,
 * a policy carrying a route) rather than only over the committed artefacts, which by
 * construction already satisfy them. The allow-lists, the routes and the header values are
 * also written out here, so a change of what production serves shows up in two places of a diff.
 *
 * It reads its subjects from disk. From `src/` it imports only the locale list and the approved
 * words of the 404 page.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import yaml from 'js-yaml';

import { DEFAULT_LOCALE } from '@/config/locales';

import {
  Annotation,
  EdgeConfig,
  ERROR_PATH_PAGE,
  ERROR_PATH_STATIC,
  FORBIDDEN_EXTENSIONS,
  GENERATED_NOTICE,
  HEALTH_PATH,
  HeaderSet,
  NotFoundDocument,
  RewriteSources,
  RewriteTable,
  SECURITY_HEADER_NAMES,
  SERVING_COMPOSE,
  SERVING_INPUTS,
  SERVING_OUTPUTS,
  ComposeContract,
  ServingConfigGenerator,
  ServingPolicy,
  TomlWriter,
  UNMAPPED_ROUTES,
  UNROUTED_PATH,
  YamlWriter,
  runServingConfig,
} from '../../../../scripts/ci/serving-config.mjs';
import enNotFound from '../../../features/not-found/i18n/en.json';
import ukNotFound from '../../../features/not-found/i18n/uk.json';

const REPO_ROOT: string = path.resolve(__dirname, '../../../..');
const CLI_PATH: string = path.join(REPO_ROOT, 'scripts/ci/generate-serving-config.mjs');

function readJson(relativePath: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'));
}

/** Every file `runServingConfig` reads: the three JSON inputs and the compose file it verifies. */
const ALL_INPUTS: readonly string[] = [...Object.values(SERVING_INPUTS), SERVING_COMPOSE];

const rawPolicy = readJson(SERVING_INPUTS.policy) as Record<string, unknown>;
const rawRoutes = readJson(SERVING_INPUTS.routes) as Record<string, string>;
const rawSecurityHeaders = (readJson(SERVING_INPUTS.securityHeaders) as { headers: unknown })
  .headers as Record<string, string>;

type Patch = readonly [path: string, value: unknown];

function rawPolicyCopy(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(rawPolicy)) as Record<string, unknown>;
}

/** A copy of the committed policy with dotted-path patches applied; `undefined` deletes. */
function policyWith(...patches: Patch[]): unknown {
  const draft = rawPolicyCopy();
  for (const [dotted, value] of patches) {
    const keys = dotted.split('.');
    const last = keys.pop() as string;
    let node: Record<string, unknown> = draft;
    for (const key of keys) {
      node = node[key] as Record<string, unknown>;
    }
    if (value === undefined) {
      Reflect.deleteProperty(node, last);
    } else {
      Reflect.set(node, last, value);
    }
  }
  return draft;
}

function policyPushing(key: string, value: unknown): unknown {
  const draft = rawPolicyCopy();
  (draft[key] as unknown[]).push(value);
  return draft;
}

function generator(
  overrides: { policy?: unknown; routes?: unknown; securityHeaders?: unknown } = {}
): ServingConfigGenerator {
  return new ServingConfigGenerator({
    policy: rawPolicy,
    routes: rawRoutes,
    securityHeaders: rawSecurityHeaders,
    ...overrides,
  });
}

function generated(): { toml: string; html: string; edge: string } {
  return generator().generate();
}

describe('the committed serving configuration is generated, not maintained', () => {
  test('regenerating reproduces all committed files byte for byte', () => {
    const { toml, html, edge: edgeConfig } = generated();
    expect(fs.readFileSync(path.join(REPO_ROOT, SERVING_OUTPUTS.toml), 'utf8')).toBe(toml);
    expect(fs.readFileSync(path.join(REPO_ROOT, SERVING_OUTPUTS.html), 'utf8')).toBe(html);
    expect(fs.readFileSync(path.join(REPO_ROOT, SERVING_OUTPUTS.edge), 'utf8')).toBe(edgeConfig);
  });

  test('the output list is exactly the three generated files', () => {
    expect(SERVING_OUTPUTS).toEqual({
      toml: 'config/serving/static-web-server.toml',
      html: 'config/serving/404.html',
      edge: 'config/serving/edge-dynamic.yml',
    });
  });

  test('is deterministic across independent runs', () => {
    expect(generator().generate()).toEqual(generator().generate());
  });

  test('every document ends with exactly one newline and carries the GENERATED notice', () => {
    const { toml, html, edge: edgeConfig } = generated();
    for (const document of [toml, html, edgeConfig]) {
      expect(document.endsWith('\n')).toBe(true);
      expect(document.endsWith('\n\n')).toBe(false);
      expect(document).toContain(GENERATED_NOTICE);
    }
    expect(GENERATED_NOTICE).toContain('make generate-serving-config');
    expect(toml.startsWith(`# ${GENERATED_NOTICE}\n\n[general]\n`)).toBe(true);
    expect(edgeConfig.startsWith(`# ${GENERATED_NOTICE}\nhttp:\n`)).toBe(true);
  });

  test('exports the query paths the edge layer requests for the 404 cache classes', () => {
    expect(ERROR_PATH_PAGE).toBe('/__errors/404-page');
    expect(ERROR_PATH_STATIC).toBe('/__errors/404-static');
    expect(UNROUTED_PATH).toBe('/__unrouted');
    expect(UNMAPPED_ROUTES).toEqual(['/offline']);
    expect(FORBIDDEN_EXTENSIONS).toEqual(['map', 'json']);
  });
});

describe('the policy is held to the allow-lists of production', () => {
  const policy = new ServingPolicy(rawPolicy);

  test('directories are the four of the export', () => {
    expect([...policy.directories].sort()).toEqual(['_next', 'en', 'images', 'layout']);
  });

  test('files are the sixteen exact paths', () => {
    expect([...policy.files].sort()).toEqual([
      '/.well-known/security.txt',
      '/404.html',
      '/en.html',
      '/favicon.svg',
      '/index.html',
      '/offline.html',
      '/privacy.html',
      '/robots.txt',
      '/sitemap.xml',
      '/supportUkraine.svg',
      '/sw.js',
      '/swagger-schema.json',
      '/swagger.html',
      '/terms.html',
      '/vercel.svg',
      '/version.json',
    ]);
  });

  test('extensions are the eleven of the export and never include map or json', () => {
    expect([...policy.extensions].sort()).toEqual([
      'css',
      'html',
      'ico',
      'jpg',
      'js',
      'png',
      'svg',
      'webmanifest',
      'webp',
      'woff2',
      'xml',
    ]);
    expect(policy.extensions).not.toContain('map');
    expect(policy.extensions).not.toContain('json');
  });

  test('the 404 answer has a short cache time and a declared type (#235)', () => {
    expect(policy.notFound.status).toBe(404);
    expect(policy.notFound.cacheControl).toBe('public, max-age=60');
    expect(policy.notFound.contentType).toBe('text/html; charset=utf-8');
    expect(policy.notFound.hashedMissCacheControl).toBe('no-store');
  });

  test('the six security headers have exactly these values, in this order', () => {
    // The exact strings, not a substring: an added `=(self)` would still contain `camera`.
    expect(Object.entries(rawSecurityHeaders)).toEqual([
      ['content-security-policy', "frame-ancestors 'none'"],
      ['x-frame-options', 'DENY'],
      ['x-content-type-options', 'nosniff'],
      ['referrer-policy', 'strict-origin-when-cross-origin'],
      ['strict-transport-security', 'max-age=63072000; includeSubDomains; preload'],
      [
        'permissions-policy',
        'accelerometer=(), autoplay=(), camera=(), display-capture=(), encrypted-media=(), ' +
          'fullscreen=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), ' +
          'payment=(), picture-in-picture=(), publickey-credentials-get=(), screen-wake-lock=(), ' +
          'usb=(), xr-spatial-tracking=()',
      ],
    ]);
    expect([...SECURITY_HEADER_NAMES]).toEqual(Object.keys(rawSecurityHeaders));
  });

  test('the server layout is the documented container layout', () => {
    expect(policy.server).toEqual({
      port: 8080,
      root: '/srv/website/site',
      configDir: '/etc/static-web-server',
    });
    expect(policy.page404Path).toBe('/etc/static-web-server/404.html');
  });

  test('the policy holds no route', () => {
    expect(Object.keys(rawPolicy).sort()).toEqual([
      'cacheClasses',
      'directories',
      'extensions',
      'files',
      'notFound',
      'server',
    ]);
  });
});

describe('the rewrite table', () => {
  const policy = new ServingPolicy(rawPolicy);
  const table = new RewriteTable(rawRoutes, policy);

  test('route rewrites are these fifteen, in order', () => {
    expect(table.routes.map(entry => [entry.source, entry.destination])).toEqual([
      ['/', '/index.html'],
      ['/en', '/en.html'],
      ['/en/', '/en.html'],
      ['/en/docs/api', '/en/docs/api.html'],
      ['/en/docs/api/', '/en/docs/api.html'],
      ['/en/privacy', '/en/privacy.html'],
      ['/en/privacy/', '/en/privacy.html'],
      ['/en/terms', '/en/terms.html'],
      ['/en/terms/', '/en/terms.html'],
      ['/privacy', '/privacy.html'],
      ['/privacy/', '/privacy.html'],
      ['/swagger', '/swagger.html'],
      ['/swagger/', '/swagger.html'],
      ['/terms', '/terms.html'],
      ['/terms/', '/terms.html'],
    ]);
  });

  test('/offline is not a rewrite source', () => {
    expect(rawRoutes['/offline']).toBe('/offline.html');
    const sources = table.entries().map(entry => entry.source);
    expect(table.routes.map(entry => entry.source)).not.toContain('/offline');
    // It appears only as a deny rewrite, never as a mapped route.
    expect(table.denied.map(entry => entry.source)).toContain('/offline');
    expect(new Set(sources).size).toBe(sources.length);
  });

  test('a file that only starts like an .html document is not denied', () => {
    const odd = new RewriteTable(
      rawRoutes,
      new ServingPolicy(policyPushing('files', '/x.html.bak'))
    );
    expect(odd.denied).toEqual(table.denied);
  });

  test('implicit .html URLs are denied exactly for files whose bare path is not a route', () => {
    expect(table.denied).toEqual([
      { source: '/404', destination: '/__unrouted' },
      { source: '/404/', destination: '/__unrouted' },
      { source: '/index', destination: '/__unrouted' },
      { source: '/index/', destination: '/__unrouted' },
      { source: '/offline', destination: '/__unrouted' },
      { source: '/offline/', destination: '/__unrouted' },
    ]);
  });

  test('entries are the route rewrites followed by the deny rewrites', () => {
    expect(table.entries()).toEqual([...table.routes, ...table.denied]);
  });

  test('a root-level html file that is a route is not denied', () => {
    const sources = table.denied.map(entry => entry.source);
    expect(sources).not.toContain('/en');
    expect(sources).not.toContain('/swagger.html');
  });

  test('the deny list follows the policy files, not a hard-coded list', () => {
    const custom = new ServingPolicy(
      policyWith([
        'files',
        ['/en.html', '/zzz.html', '/robots.txt', '/dir/nested.html', '/version.json', '/sw.js'],
      ])
    );
    const derived = new RewriteTable({ '/en': '/en.html' }, custom);
    expect(derived.denied.map(entry => entry.source)).toEqual(['/zzz', '/zzz/']);
  });

  test('derives the route rewrites from the manifest it is given', () => {
    const derived = new RewriteTable({ '/': '/index.html', '/swagger': '/swagger.html' }, policy);
    expect(derived.routes).toEqual([
      { source: '/', destination: '/index.html' },
      { source: '/swagger', destination: '/swagger.html' },
      { source: '/swagger/', destination: '/swagger.html' },
    ]);
  });

  test('skips an unmapped route without validating its target', () => {
    const derived = new RewriteTable({ '/': '/index.html', '/offline': 'not-a-path' }, policy);
    expect(derived.routes).toEqual([{ source: '/', destination: '/index.html' }]);
  });

  test.each([
    ['an empty manifest', {}, /routes yield no rewrite/],
    ['a manifest of only unmapped routes', { '/offline': '/offline.html' }, /yield no rewrite/],
    ['an array', ['/'], /routes must be a JSON object/],
    ['null', null, /routes must be a JSON object/],
    ['a route without a leading slash', { en: '/en.html' }, /must start with "\/"/],
    ['an empty route', { '': '/en.html' }, /route must be a non-empty string/],
    ['a percent-escaped route', { '/%73w': '/en.html' }, /must not contain "%"/],
    ['a dot-segment route', { '/a/../b': '/en.html' }, /"\." or "\.\." segments/],
    ['a single-dot route', { '/./b': '/en.html' }, /"\." or "\.\." segments/],
    ['a glob route', { '/a*': '/en.html' }, /characters outside/],
    ['a route with a trailing slash', { '/a/': '/en.html' }, /must not end with "\/"/],
    ['a non-string target', { '/a': 7 }, /route target of \/a must be a non-empty string/],
    ['an empty target', { '/a': '' }, /route target of \/a must be a non-empty string/],
    ['a target outside the allow-list', { '/a': '/secret.html' }, /not an allow-listed \.html/],
    ['a non-html target', { '/a': '/robots.txt' }, /not an allow-listed \.html/],
    ['a target with a control character', { '/a': '/en.html\r\n' }, /control characters/],
  ])('refuses %s', (_label, routes, message) => {
    expect(() => new RewriteTable(routes, policy)).toThrow(message);
  });

  test('accepts an html target under an allowed directory', () => {
    const derived = new RewriteTable({ '/a': '/en/deep/page.html' }, policy);
    expect(derived.routes[0]).toEqual({ source: '/a', destination: '/en/deep/page.html' });
  });
});

describe('the header rules', () => {
  const policy = new ServingPolicy(rawPolicy);
  const set = new HeaderSet(rawSecurityHeaders, policy);

  test('carry the six security headers of config/security-headers.json, in order', () => {
    expect(set.security).toEqual(Object.entries(rawSecurityHeaders));
    expect(set.security).toHaveLength(6);
  });

  test('go from ** to immutable, the uncached files and the error paths, so the later wins', () => {
    const rules = set.rules();
    expect(rules.map(rule => rule.source)).toEqual([
      '**',
      '/_next/static/**',
      '/version.json',
      '/sw.js',
      '/layout/runtime-config.js',
      '/__errors/404-page',
      '/__errors/404-static',
    ]);
    expect(rules[0]?.headers).toEqual([
      ...Object.entries(rawSecurityHeaders),
      ['cache-control', 'public, max-age=0, must-revalidate'],
    ]);
    expect(rules[1]?.headers).toEqual([['cache-control', 'public, max-age=31536000, immutable']]);
    for (const uncached of rules.slice(2, 5)) {
      expect(uncached.headers).toEqual([['cache-control', 'no-store']]);
    }
    expect(rules[5]?.headers).toEqual([['cache-control', 'public, max-age=60']]);
    expect(rules[6]?.headers).toEqual([['cache-control', 'no-store']]);
  });

  test('only the six security headers and cache-control appear in any rule', () => {
    const allowed = new Set([...SECURITY_HEADER_NAMES, 'cache-control']);
    for (const rule of set.rules()) {
      for (const [name] of rule.headers) {
        expect(allowed.has(name)).toBe(true);
      }
    }
  });

  test('cache classes: class 2 revalidates, class 1 is immutable under /_next/static/', () => {
    expect(policy.cacheClasses.revalidate).toEqual({
      source: '**',
      cacheControl: 'public, max-age=0, must-revalidate',
    });
    expect(policy.cacheClasses.immutable).toEqual({
      source: '/_next/static/**',
      cacheControl: 'public, max-age=31536000, immutable',
    });
  });

  test('cache classes: files that would name or run an old release are stored nowhere', () => {
    expect(policy.cacheClasses.uncached).toEqual({
      sources: ['/version.json', '/sw.js', '/layout/runtime-config.js'],
      cacheControl: 'no-store',
    });
  });

  test('refuses an unknown header name, including cache-control and a wrong case', () => {
    for (const name of ['server', 'cache-control', 'X-Frame-Options']) {
      expect(() => new HeaderSet({ ...rawSecurityHeaders, [name]: 'x' }, policy)).toThrow(
        `unknown security header "${name}"`
      );
    }
  });

  test('refuses a missing security header', () => {
    const rest = Object.fromEntries(
      Object.entries(rawSecurityHeaders).filter(([name]) => name !== 'x-frame-options')
    );
    expect(() => new HeaderSet(rest, policy)).toThrow(
      'security header "x-frame-options" is missing'
    );
  });

  test.each([
    ['CR', 'DENY\rSet-Cookie: a=b'],
    ['LF', 'DENY\nSet-Cookie: a=b'],
    ['CRLF', 'DENY\r\nSet-Cookie: a=b'],
    ['NUL', 'DENY\u0000'],
    ['DEL', 'DENY\u007f'],
    ['TAB', 'DE\tNY'],
    ['an empty value', ''],
    ['a non-string value', 7],
  ])('refuses a security header value with %s', (_label, value) => {
    expect(
      () => new HeaderSet({ ...rawSecurityHeaders, 'x-frame-options': value }, policy)
    ).toThrow(/security header x-frame-options must (not contain control|be a non-empty)/);
  });

  test('refuses a non-object header table', () => {
    expect(() => new HeaderSet([], policy)).toThrow('security headers must be a JSON object');
    expect(() => new HeaderSet(undefined, policy)).toThrow(
      'security headers must be a JSON object'
    );
  });
});

describe('the generated TOML', () => {
  const { toml } = generated();

  test('[general] carries exactly the required server switches, in order', () => {
    const general = toml.slice(toml.indexOf('[general]'), toml.indexOf('[[advanced.rewrites]]'));
    expect(general).toBe(
      [
        '[general]',
        'host = "0.0.0.0"',
        'port = 8080',
        'root = "/srv/website/site"',
        'page404 = "/etc/static-web-server/404.html"',
        'cache-control-headers = false',
        'security-headers = false',
        'compression = false',
        'compression-static = true',
        'directory-listing = false',
        'redirect-trailing-slash = false',
        'ignore-hidden-files = false',
        'disable-symlinks = true',
        'health = true',
        'metrics = false',
        'log-level = "error"',
        'log-remote-address = false',
        'log-x-real-ip = false',
        'log-forwarded-for = false',
        '',
        '',
      ].join('\n')
    );
  });

  test('emits one array-of-tables entry per rewrite, routes before denies', () => {
    const table = new RewriteTable(rawRoutes, new ServingPolicy(rawPolicy));
    const blocks = table
      .entries()
      .map(
        entry =>
          `[[advanced.rewrites]]\nsource = "${entry.source}"\ndestination = "${entry.destination}"`
      );
    expect(toml).toContain(blocks.join('\n\n'));
    expect(toml.match(/\[\[advanced\.rewrites\]\]/g)).toHaveLength(21);
  });

  test('emits the header rules with title-cased names after the rewrites', () => {
    const headersStart = toml.indexOf('[[advanced.headers]]');
    expect(headersStart).toBeGreaterThan(toml.lastIndexOf('[[advanced.rewrites]]'));
    const headers = toml.slice(headersStart);
    expect(headers).toBe(
      [
        '[[advanced.headers]]',
        'source = "**"',
        '[advanced.headers.headers]',
        `Content-Security-Policy = "frame-ancestors 'none'"`,
        'X-Frame-Options = "DENY"',
        'X-Content-Type-Options = "nosniff"',
        'Referrer-Policy = "strict-origin-when-cross-origin"',
        'Strict-Transport-Security = "max-age=63072000; includeSubDomains; preload"',
        `Permissions-Policy = "${rawSecurityHeaders['permissions-policy']}"`,
        'Cache-Control = "public, max-age=0, must-revalidate"',
        '',
        '[[advanced.headers]]',
        'source = "/_next/static/**"',
        '[advanced.headers.headers]',
        'Cache-Control = "public, max-age=31536000, immutable"',
        '',
        '[[advanced.headers]]',
        ...['/version.json', '/sw.js', '/layout/runtime-config.js'].flatMap(source => [
          ...(source === '/version.json' ? [] : ['[[advanced.headers]]']),
          `source = "${source}"`,
          '[advanced.headers.headers]',
          'Cache-Control = "no-store"',
          '',
        ]),
        '[[advanced.headers]]',
        'source = "/__errors/404-page"',
        '[advanced.headers.headers]',
        'Cache-Control = "public, max-age=60"',
        '',
        '[[advanced.headers]]',
        'source = "/__errors/404-static"',
        '[advanced.headers.headers]',
        'Cache-Control = "no-store"',
        '',
      ].join('\n')
    );
  });

  test('follows the policy it is given instead of constants', () => {
    const custom = generator({
      policy: policyWith(
        ['server.port', 9090],
        ['server.root', '/data/site'],
        ['server.configDir', '/conf']
      ),
    }).generate().toml;
    expect(custom).toContain('port = 9090\nroot = "/data/site"\npage404 = "/conf/404.html"\n');
  });
});

describe('the generated 404 document', () => {
  const { html: document } = generated();

  test.each([
    ['uk', ukNotFound.not_found, '/'],
    ['en', enNotFound.not_found, '/en'],
  ])('says it in %s with the approved words of the site', (lang, words, linkHref) => {
    const { copies } = new ServingPolicy(rawPolicy).notFound;
    expect(copies.find(copy => copy.lang === lang)).toEqual({
      lang,
      heading: words.heading,
      message: words.hint,
      linkText: words.home_link,
      linkHref,
    });
    for (const text of [words.heading, words.hint, `<a href="${linkHref}"`, words.home_link]) {
      expect(document).toContain(text);
    }
  });

  test('is written in the main language and marks the other one', () => {
    expect(document).toContain(`<html lang="${DEFAULT_LOCALE}">`);
    expect(document.match(/<h1/g)).toHaveLength(1);
    expect(document.indexOf(ukNotFound.not_found.heading)).toBeLessThan(
      document.indexOf('<section lang="en"')
    );
    expect(document.indexOf('<section lang="en"')).toBeLessThan(
      document.indexOf(enNotFound.not_found.heading)
    );
  });

  test('keeps noindex and the title that the smoke test and the uptime check look for', () => {
    expect(document).toContain('<meta name="robots" content="noindex">');
    expect(document).toContain('<title>Сторінку не знайдено | Page not found - VilnaCRM</title>');
    expect(document.startsWith('<!DOCTYPE html>\n<!-- GENERATED')).toBe(true);
  });

  test('renders a single language without a translation section', () => {
    const { notFound } = new ServingPolicy(rawPolicy);
    const html = new NotFoundDocument({
      ...notFound,
      copies: notFound.copies.slice(0, 1),
    }).render();
    expect(html).not.toContain('<section');
    expect(html).toContain('</a></main></body></html>\n');
  });

  test('loads nothing else, so it is complete when every other request fails (#339)', () => {
    expect(document).not.toMatch(/<link\b|<script\b|<img\b|@import|url\(/);
  });

  test('escapes policy text so markup in the policy cannot break the page', () => {
    const html = new NotFoundDocument({
      ...new ServingPolicy(rawPolicy).notFound,
      title: `<T> & "q" 'a'`,
      copies: [{ lang: 'uk', heading: '<h>', message: 'a & b', linkText: '</a>', linkHref: '/x' }],
    }).render();
    expect(html).toContain('<title>&lt;T&gt; &amp; &quot;q&quot; &#39;a&#39;</title>');
    expect(html).toContain('>&lt;h&gt;</h1>');
    expect(html).toContain('>a &amp; b</p>');
    expect(html).toContain('<a href="/x" style="color:#1A1C1E;font-weight:600">&lt;/a&gt;</a>');
  });

  test('uses the policy colours for background, text and link', () => {
    const html = new NotFoundDocument({
      ...new ServingPolicy(rawPolicy).notFound,
      background: '#000',
      foreground: '#FFFFFF',
    }).render();
    expect(html).toContain('background:#000;color:#FFFFFF;');
    expect(html).toContain('style="color:#FFFFFF;font-weight:600"');
  });

  test('declares the charset of the policy content type, the one the response announces', () => {
    const { notFound } = new ServingPolicy(rawPolicy);
    expect(notFound.contentType).toBe('text/html; charset=utf-8');
    expect(notFound.charset).toBe('utf-8');
    expect(new NotFoundDocument(notFound).render()).toContain(
      '<html lang="uk"><head><meta charset="utf-8"><meta name="viewport"'
    );
    const upper = new ServingPolicy(
      policyWith(['notFound.contentType', 'text/html; charset=UTF-8'])
    );
    expect(new NotFoundDocument(upper.notFound).render()).toContain('<meta charset="UTF-8">');
  });

  test('has the contrast of the site: near-black text on a white background', () => {
    const { notFound } = new ServingPolicy(rawPolicy);
    expect(notFound.background).toBe('#fff');
    expect(notFound.foreground).toBe('#1A1C1E');
  });
});

describe('the TOML writer', () => {
  const writer = new TomlWriter();

  test('escapes backslash, quote and control characters in strings', () => {
    expect(writer.string('a"b\\c')).toBe('"a\\"b\\\\c"');
    expect(writer.string('x\ny\r\u0000\u007f')).toBe('"x\\u000ay\\u000d\\u0000\\u007f"');
    expect(writer.string("plain 'single' é")).toBe(`"plain 'single' é"`);
  });

  test('a hostile string cannot end its own value and open a new key', () => {
    const hostile = 'x"\nsource = "/evil';
    const emitted = writer.pairs([['k', hostile]]);
    expect(emitted).toBe('k = "x\\"\\u000asource = \\"/evil"');
    expect(emitted.split('\n')).toHaveLength(1);
  });

  test('renders strings quoted and numbers and booleans bare', () => {
    expect(writer.value('s')).toBe('"s"');
    expect(writer.value(8080)).toBe('8080');
    expect(writer.value(true)).toBe('true');
    expect(writer.value(false)).toBe('false');
  });

  test('quotes keys that are not bare-key safe', () => {
    expect(writer.key('Cache-Control')).toBe('Cache-Control');
    expect(writer.key('a_b-1')).toBe('a_b-1');
    expect(writer.key('a b')).toBe('"a b"');
    expect(writer.key('a.b')).toBe('"a.b"');
    expect(writer.key('')).toBe('""');
  });

  test('renders tables and arrays of tables', () => {
    expect(writer.table('t', [['a', 1]])).toBe('[t]\na = 1');
    expect(
      writer.arrayTable('t.u', [
        ['a', 'x'],
        ['b', false],
      ])
    ).toBe('[[t.u]]\na = "x"\nb = false');
  });
});

describe('policy validation refuses hostile or malformed input', () => {
  test.each([
    ['null', null],
    ['an array', []],
    ['a string', 'policy'],
  ])('refuses a policy that is %s', (_label, raw) => {
    expect(() => new ServingPolicy(raw)).toThrow('policy must be a JSON object');
  });

  test.each([
    ['directories', 'policy.directories'],
    ['files', 'policy.files'],
    ['extensions', 'policy.extensions'],
  ])('refuses an empty or missing %s list', (key, label) => {
    expect(() => new ServingPolicy(policyWith([key, []]))).toThrow(
      `${label} must be a non-empty array`
    );
    expect(() => new ServingPolicy(policyWith([key, undefined]))).toThrow(
      `${label} must be a non-empty array`
    );
    expect(() => new ServingPolicy(policyWith([key, 'x']))).toThrow(
      `${label} must be a non-empty array`
    );
  });

  test.each([
    ['map', 'policy.extensions must never contain "map"'],
    ['json', 'policy.extensions must never contain "json"'],
  ])('refuses the %s extension', (extension, message) => {
    expect(() => new ServingPolicy(policyPushing('extensions', extension))).toThrow(message);
  });

  test.each([
    ['a dotted extension', '.css'],
    ['an upper-case extension', 'CSS'],
    ['an inner dot', 'a.b'],
    ['an empty extension', ''],
    ['a non-string extension', 5],
  ])('refuses %s', (_label, extension) => {
    expect(() => new ServingPolicy(policyPushing('extensions', extension))).toThrow(
      /policy\.extensions entry must be lowercase/
    );
  });

  test.each([
    ['a percent escape', '/%73w.js', /must not contain "%"/],
    ['an encoded dot segment', '/%2e%2e/x.js', /must not contain "%"/],
    ['a parent segment', '/a/../b.js', /"\." or "\.\." segments/],
    ['a leading parent segment', '/../b.js', /"\." or "\.\." segments/],
    ['a current segment', '/./b.js', /"\." or "\.\." segments/],
    ['a trailing parent segment', '/a/..', /"\." or "\.\." segments/],
    ['a relative path', 'sw.js', /must start with "\/"/],
    ['a glob', '/a/*.js', /characters outside/],
    ['a brace glob', '/a.{js,css}', /characters outside/],
    ['a space', '/a b.js', /characters outside/],
    ['a quote', '/a"b.js', /characters outside/],
    ['a newline', '/a\nb.js', /control characters/],
    ['an empty path', '', /must be a non-empty string/],
    ['a non-string', 4, /must be a non-empty string/],
  ])('refuses a file path with %s', (_label, file, message) => {
    expect(() => new ServingPolicy(policyPushing('files', file))).toThrow(message);
  });

  test('names the list entry in a file path error', () => {
    expect(() => new ServingPolicy(policyPushing('files', 'sw.js'))).toThrow(
      'policy.files entry must start with "/": sw.js'
    );
  });

  test('accepts a dot-prefixed segment such as .well-known', () => {
    expect(new ServingPolicy(rawPolicy).files).toContain('/.well-known/security.txt');
  });

  test.each(['/assets/app.js.map', '/APP.MAP', '/.well-known/x.map'])(
    'refuses the source map %s in the exact-file list',
    file => {
      expect(() => new ServingPolicy(policyPushing('files', file))).toThrow(
        `policy.files must never contain a source map: ${file}`
      );
    }
  );

  test('still allows other files that merely mention map', () => {
    const { files } = new ServingPolicy(policyPushing('files', '/roadmap.txt'));
    expect(files).toContain('/roadmap.txt');
    expect(new ServingPolicy(policyPushing('files', '/.map')).files).toContain('/.map');
  });

  test('refuses duplicate entries', () => {
    expect(() => new ServingPolicy(policyPushing('files', '/sw.js'))).toThrow(
      'policy.files must not contain duplicates'
    );
    expect(() => new ServingPolicy(policyPushing('directories', 'en'))).toThrow(
      'policy.directories must not contain duplicates'
    );
    expect(() => new ServingPolicy(policyPushing('extensions', 'css'))).toThrow(
      'policy.extensions must not contain duplicates'
    );
  });

  test.each([
    ['a slash', 'a/b'],
    ['a dot', '.en'],
    ['an empty name', ''],
    ['a non-string', 3],
  ])('refuses a directory with %s', (_label, directory) => {
    expect(() => new ServingPolicy(policyPushing('directories', directory))).toThrow(
      /policy\.directories entry must match/
    );
  });

  test.each([
    ['a route path', '/en'],
    ['a route-map key', 'routeMap'],
    ['a routes key', 'routes'],
    ['a rewrites key', 'rewrites'],
    ['a capitalised Route key', 'Routes'],
  ])('refuses %s as a policy key', (_label, key) => {
    expect(() => new ServingPolicy(policyWith([key, { '/x': '/x.html' }]))).toThrow(
      `policy key "${key}" looks like a route; routes come from config/routes.json only`
    );
  });

  test('refuses any other unknown policy key', () => {
    expect(() => new ServingPolicy(policyWith(['surprise', 1]))).toThrow(
      'policy key "surprise" is not part of the serving policy'
    );
  });

  test('only a leading slash makes a key look like a route', () => {
    expect(() => new ServingPolicy(policyWith(['x/y', 1]))).toThrow(
      'policy key "x/y" is not part of the serving policy'
    );
  });

  test.each([
    [
      'revalidate source',
      ['cacheClasses.revalidate.source', '/x/**'],
      /revalidate\.source must be "\*\*"/,
    ],
    [
      'immutable source without glob',
      ['cacheClasses.immutable.source', '/_next/static/'],
      /immutable\.source must be an absolute/,
    ],
    [
      'relative immutable source',
      ['cacheClasses.immutable.source', '_next/**'],
      /immutable\.source must be an absolute/,
    ],
    [
      'immutable source with a leading prefix',
      ['cacheClasses.immutable.source', 'x/_next/**'],
      /immutable\.source must be an absolute/,
    ],
    [
      'immutable source with a trailing suffix',
      ['cacheClasses.immutable.source', '/_next/**x'],
      /immutable\.source must be an absolute/,
    ],
    [
      'non-string immutable source',
      ['cacheClasses.immutable.source', 1],
      /immutable\.source must be an absolute/,
    ],
    [
      'missing revalidate class',
      ['cacheClasses.revalidate', undefined],
      /policy\.cacheClasses\.revalidate must be a JSON object/,
    ],
    [
      'missing immutable class',
      ['cacheClasses.immutable', undefined],
      /policy\.cacheClasses\.immutable must be a JSON object/,
    ],
    [
      'missing uncached class',
      ['cacheClasses.uncached', undefined],
      /policy\.cacheClasses\.uncached must be a JSON object/,
    ],
    [
      'uncached source that is not a served file',
      ['cacheClasses.uncached.sources', ['/versions.json']],
      /uncached\.sources entry is not a served file: \/versions\.json/,
    ],
    [
      'uncached source with a glob',
      ['cacheClasses.uncached.sources', ['/**']],
      /uncached\.sources entry contains characters outside/,
    ],
    [
      'no uncached sources',
      ['cacheClasses.uncached.sources', []],
      /uncached\.sources must be a non-empty array/,
    ],
    [
      'the same uncached source twice',
      ['cacheClasses.uncached.sources', ['/sw.js', '/sw.js']],
      /uncached\.sources must not contain duplicates/,
    ],
    [
      'empty uncached cache-control',
      ['cacheClasses.uncached.cacheControl', ''],
      /uncached\.cacheControl must be a non-empty string/,
    ],
    ['non-object classes', ['cacheClasses', []], /policy\.cacheClasses must be a JSON object/],
    [
      'empty revalidate cache-control',
      ['cacheClasses.revalidate.cacheControl', ''],
      /revalidate\.cacheControl must be a non-empty string/,
    ],
    [
      'CRLF immutable cache-control',
      ['cacheClasses.immutable.cacheControl', 'a\r\nX: y'],
      /immutable\.cacheControl must not contain control/,
    ],
  ] as Array<[string, Patch, RegExp]>)(
    'refuses a bad cache class: %s',
    (_label, patch, message) => {
      expect(() => new ServingPolicy(policyWith(patch))).toThrow(message);
    }
  );

  test.each([
    ['status', ['notFound.status', 410], /policy\.notFound\.status must be 404/],
    ['a missing 404 section', ['notFound', undefined], /policy\.notFound must be a JSON object/],
    ['content type', ['notFound.contentType', ''], /notFound\.contentType must be a non-empty/],
    [
      'a content type that is not HTML',
      ['notFound.contentType', 'text/plain; charset=utf-8'],
      /notFound\.contentType must be "text\/html; charset=utf-8"/,
    ],
    [
      'a content type without a charset',
      ['notFound.contentType', 'text/html'],
      /notFound\.contentType must be "text\/html; charset=utf-8"/,
    ],
    [
      'a content type with a leading prefix',
      ['notFound.contentType', 'x text/html; charset=utf-8'],
      /notFound\.contentType must be "text\/html; charset=utf-8"/,
    ],
    [
      'a content type with a trailing parameter',
      ['notFound.contentType', 'text/html; charset=utf-8; x=y'],
      /notFound\.contentType must be "text\/html; charset=utf-8"/,
    ],
    [
      'a content type with a non-UTF-8 charset',
      ['notFound.contentType', 'text/html; charset=iso-8859-1'],
      /notFound\.contentType must be "text\/html; charset=utf-8"/,
    ],
    [
      'a content type with a markup charset',
      ['notFound.contentType', 'text/html; charset="><x'],
      /notFound\.contentType must be "text\/html; charset=utf-8"/,
    ],
    [
      'cache control',
      ['notFound.cacheControl', 'a\nb'],
      /notFound\.cacheControl must not contain control/,
    ],
    [
      'hashed cache control',
      ['notFound.hashedMissCacheControl', undefined],
      /notFound\.hashedMissCacheControl must be a non-empty/,
    ],
    ['title', ['notFound.title', 5], /notFound\.title must be a non-empty/],
    ['no copies', ['notFound.copies', []], /notFound\.copies must be a non-empty array/],
    ['copy', ['notFound.copies.1', 'x'], /notFound\.copies\[1\] must be a JSON object/],
    ['no language', ['notFound.copies.0.lang', undefined], /copies\[0\]\.lang must be a non-empty/],
    ['language', ['notFound.copies.0.lang', 'uk"'], /copies\[0\]\.lang must be a two-letter/],
    ['long language', ['notFound.copies.0.lang', 'ukr'], /copies\[0\]\.lang must be a two-letter/],
    ['one language twice', ['notFound.copies.1.lang', 'uk'], /languages must not contain dupl/],
    ['heading', ['notFound.copies.0.heading', ''], /copies\[0\]\.heading must be a non-empty/],
    ['message', ['notFound.copies.0.message', ''], /copies\[0\]\.message must be a non-empty/],
    ['link text', ['notFound.copies.1.linkText', ''], /copies\[1\]\.linkText must be a non-empty/],
    [
      'link href',
      ['notFound.copies.1.linkHref', 'x'],
      /copies\[1\]\.linkHref must start with "\/"/,
    ],
    ['background', ['notFound.background', 'white'], /notFound\.background must be a hex colour/],
    ['background with a prefix', ['notFound.background', 'x#fff'], /must be a hex colour/],
    ['background with a suffix', ['notFound.background', '#fff;x'], /must be a hex colour/],
    ['foreground', ['notFound.foreground', 'red;x'], /notFound\.foreground must be a hex colour/],
    [
      'a missing background',
      ['notFound.background', undefined],
      /notFound\.background must be a non-empty/,
    ],
  ] as Array<[string, Patch, RegExp]>)(
    'refuses a bad 404 definition: %s',
    (_label, patch, message) => {
      expect(() => new ServingPolicy(policyWith(patch))).toThrow(message);
    }
  );

  test.each([
    ['port zero', ['server.port', 0], /port must be an integer between 1 and 65535/],
    ['port too high', ['server.port', 65536], /port must be an integer between 1 and 65535/],
    ['fractional port', ['server.port', 80.5], /port must be an integer/],
    ['string port', ['server.port', '8080'], /port must be an integer/],
    ['relative root', ['server.root', 'srv'], /policy\.server\.root must start with "\/"/],
    ['traversing config dir', ['server.configDir', '/etc/../x'], /configDir must not contain/],
    ['missing server', ['server', undefined], /policy\.server must be a JSON object/],
    [
      'a config dir equal to the root',
      ['server.configDir', '/srv/website/site'],
      /configDir must be outside policy\.server\.root/,
    ],
    [
      'a config dir under the root',
      ['server.configDir', '/srv/website/site/conf'],
      /configDir must be outside policy\.server\.root/,
    ],
  ] as Array<[string, Patch, RegExp]>)(
    'refuses a bad server section: %s',
    (_label, patch, message) => {
      expect(() => new ServingPolicy(policyWith(patch))).toThrow(message);
    }
  );

  test.each([
    ['a sibling of the root', '/srv/website/conf'],
    ['a prefix-sharing sibling', '/srv/website/site-conf'],
    ['a parent of the root', '/srv/website'],
    ['a dot-prefixed sibling', '/srv/website/..conf'],
  ])('accepts a config dir that is %s', (_label, configDir) => {
    expect(new ServingPolicy(policyWith(['server.configDir', configDir])).server.configDir).toBe(
      configDir
    );
  });

  test('accepts the boundary ports 1 and 65535', () => {
    expect(new ServingPolicy(policyWith(['server.port', 1])).server.port).toBe(1);
    expect(new ServingPolicy(policyWith(['server.port', 65535])).server.port).toBe(65535);
  });
});

describe('isAllowedFile judges an already-safe path', () => {
  const policy = new ServingPolicy(rawPolicy);

  test.each([
    ['/sw.js', true],
    ['/.well-known/security.txt', true],
    ['/_next/static/chunks/a.js', true],
    ['/_next/static/CHUNKS/A.JS', true],
    ['/en/docs/api.html', true],
    ['/images/logo.png', true],
    ['/images/logo.PNG', true],
    ['/_next/static/chunks/a.js.map', false],
    ['/_next/data/x.json', false],
    ['/en/README', false],
    ['/en/.css', false],
    ['/en/', false],
    ['/secret.js', false],
    ['/unknown/a.js', false],
    ['/sw.json', false],
  ])('%s -> %s', (requestPath, expected) => {
    expect(policy.isAllowedFile(requestPath)).toBe(expected);
  });
});

describe('the edge dynamic configuration', () => {
  const policy = new ServingPolicy(rawPolicy);
  const headerSet = new HeaderSet(rawSecurityHeaders, policy);
  const rendered = new EdgeConfig(policy, headerSet).render();
  const parsed = yaml.load(rendered) as {
    http: {
      routers: Record<string, Record<string, unknown>>;
      middlewares: Record<string, Record<string, Record<string, unknown>>>;
      services: Record<string, { loadBalancer: { servers: Array<{ url: string }> } }>;
    };
  };

  test('is valid YAML whose security headers equal config/security-headers.json', () => {
    const edgeHeaders = parsed.http.middlewares['security-headers']?.headers
      ?.customResponseHeaders as Record<string, string>;
    expect(edgeHeaders).toEqual(rawSecurityHeaders);
    expect(Object.keys(edgeHeaders)).toEqual(Object.keys(rawSecurityHeaders));
  });

  test('takes the 404 query paths from the exported constants', () => {
    expect(parsed.http.middlewares['not-found-page']?.errors).toEqual({
      status: ['404'],
      service: 'sws',
      query: ERROR_PATH_PAGE,
    });
    expect(parsed.http.middlewares['not-found-static']?.errors).toEqual({
      status: ['404'],
      service: 'sws',
      query: ERROR_PATH_STATIC,
    });
  });

  test('routes the site, the immutable chunks and the denied methods in priority order', () => {
    const { routers } = parsed.http;
    expect(routers.site).toEqual({
      rule: 'PathPrefix(`/`)',
      entryPoints: ['web'],
      priority: 1,
      service: 'sws',
      middlewares: ['security-headers', 'not-found-page'],
    });
    expect(routers.static).toEqual({
      rule: 'PathPrefix(`/_next/static/`)',
      entryPoints: ['web'],
      priority: 10,
      service: 'sws',
      middlewares: ['security-headers', 'not-found-static'],
    });
    expect(routers['deny-methods']).toEqual({
      rule: '!Method(`GET`) && !Method(`HEAD`)',
      entryPoints: ['web'],
      priority: 1000,
      service: 'sws',
      middlewares: ['security-headers', 'deny-all'],
    });
    expect(parsed.http.middlewares['deny-all']).toEqual({
      ipAllowList: { sourceRange: ['192.0.2.1/32'] },
    });
  });

  test('hides the health probe behind the 404 shape, above the site and below the deny', () => {
    const { routers, middlewares } = parsed.http;
    expect(HEALTH_PATH).toBe('/health');
    expect(routers['hide-health']).toEqual({
      rule: 'Path(`/health`)',
      entryPoints: ['web'],
      priority: 900,
      service: 'sws',
      // The errors middleware sits outside the path rewrite, so it replaces the unrouted 404.
      middlewares: ['security-headers', 'not-found-page', 'unrouted'],
    });
    expect(middlewares.unrouted).toEqual({ replacePath: { path: UNROUTED_PATH } });
    const priority = (name: string): number => routers[name]?.priority as number;
    expect(priority('hide-health')).toBeGreaterThan(priority('static'));
    expect(priority('hide-health')).toBeLessThan(priority('deny-methods'));
  });

  test('points the service at the server port of the policy', () => {
    expect(parsed.http.services.sws?.loadBalancer.servers).toEqual([
      { url: `http://127.0.0.1:${new ServingPolicy(rawPolicy).server.port}` },
    ]);
    const other = { ...rawPolicy, server: { ...(rawPolicy.server as object), port: 9090 } };
    const moved = new EdgeConfig(new ServingPolicy(other), headerSet).render();
    expect(moved).toContain('url: "http://127.0.0.1:9090"');
  });

  test('follows the headers and the immutable class it is generated from', () => {
    const changed = { ...rawSecurityHeaders, 'x-frame-options': 'SAMEORIGIN' };
    const text = new EdgeConfig(policy, new HeaderSet(changed, policy)).render();
    expect(text).toContain('x-frame-options: "SAMEORIGIN"');
    expect(text).not.toContain('"DENY"');
    const draft = rawPolicyCopy() as { cacheClasses: { immutable: { source: string } } };
    draft.cacheClasses.immutable.source = '/assets/**';
    const assets = new EdgeConfig(new ServingPolicy(draft), headerSet).render();
    expect(assets).toContain('PathPrefix(`/assets/`)');
  });

  test('is deterministic and ends with exactly one newline', () => {
    expect(new EdgeConfig(policy, headerSet).render()).toBe(rendered);
    expect(rendered.endsWith('\n')).toBe(true);
    expect(rendered.endsWith('\n\n')).toBe(false);
  });
});

describe('the YAML writer', () => {
  const writer = new YamlWriter();

  test('quotes strings, leaves numbers and booleans bare', () => {
    expect(writer.scalar('a "b"')).toBe('"a \\"b\\""');
    expect(writer.scalar(3)).toBe('3');
    expect(writer.scalar(true)).toBe('true');
  });

  test('quotes only the keys that are not plain names', () => {
    expect(writer.key('deny-methods')).toBe('deny-methods');
    expect(writer.key('a b')).toBe('"a b"');
  });

  test('emits nested maps, flow lists and sequences of maps', () => {
    expect(
      writer.document({
        a: { b: 1, 'c d': ['x', 2], e: [] },
        list: [{ u: 'p', v: { w: true } }, { u: 'q' }],
      })
    ).toBe(
      [
        'a:',
        '  b: 1',
        '  "c d": ["x", 2]',
        '  e: []',
        'list:',
        '  - u: "p"',
        '    v:',
        '      w: true',
        '  - u: "q"',
        '',
      ].join('\n')
    );
  });
});

describe('the rewrite sources shared with the served-root filter', () => {
  test('a route answers itself and its trailing-slash form, the root only itself', () => {
    expect(RewriteSources.forRoute('/')).toEqual(['/']);
    expect(RewriteSources.forRoute('/a')).toEqual(['/a', '/a/']);
  });

  test('denies the bare form of root-level .html files that are not route sources', () => {
    expect(
      RewriteSources.denied(
        ['/a.html', '/b.html', '/en/c.html', '/d.js', '/d.HTML', '/e.html.bak'],
        ['/a', '/a/']
      )
    ).toEqual(['/b', '/b/']);
  });
});

describe('the generator wiring', () => {
  test('an invalid input of any of the three kinds stops generation', () => {
    expect(() => generator({ policy: {} })).toThrow(/policy\.directories/);
    expect(() => generator({ routes: {} })).toThrow(/routes yield no rewrite/);
    expect(() => generator({ securityHeaders: {} })).toThrow(/is missing/);
  });
});

describe('runServingConfig on a checkout copy', () => {
  let root: string;

  function copyInputs(target: string): void {
    for (const relativePath of ALL_INPUTS) {
      fs.mkdirSync(path.dirname(path.join(target, relativePath)), { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, relativePath), path.join(target, relativePath));
    }
  }

  function outputPath(kind: 'toml' | 'html' | 'edge'): string {
    return path.join(root, SERVING_OUTPUTS[kind]);
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-config-'));
    copyInputs(root);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('writes both artefacts, creating the output directory', () => {
    const result = runServingConfig({ root });
    expect(result).toEqual({
      ok: true,
      notes: [
        `serving-config: wrote ${SERVING_OUTPUTS.toml}`,
        `serving-config: wrote ${SERVING_OUTPUTS.html}`,
        `serving-config: wrote ${SERVING_OUTPUTS.edge}`,
      ],
      errors: [],
    });
    expect(fs.readFileSync(outputPath('toml'), 'utf8')).toBe(generated().toml);
    expect(fs.readFileSync(outputPath('html'), 'utf8')).toBe(generated().html);
    expect(fs.readFileSync(outputPath('edge'), 'utf8')).toBe(generated().edge);
  });

  test('a second run reports up to date and is byte-identical', () => {
    runServingConfig({ root });
    const before = fs.readFileSync(outputPath('toml'));
    const result = runServingConfig({ root });
    expect(result.notes).toEqual([
      `serving-config: ${SERVING_OUTPUTS.toml} already up to date`,
      `serving-config: ${SERVING_OUTPUTS.html} already up to date`,
      `serving-config: ${SERVING_OUTPUTS.edge} already up to date`,
    ]);
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(outputPath('toml')).equals(before)).toBe(true);
  });

  test('check passes on current artefacts', () => {
    runServingConfig({ root });
    expect(runServingConfig({ root, check: true })).toEqual({
      ok: true,
      notes: [
        `serving-config: ${SERVING_OUTPUTS.toml} already up to date`,
        `serving-config: ${SERVING_OUTPUTS.html} already up to date`,
        `serving-config: ${SERVING_OUTPUTS.edge} already up to date`,
      ],
      errors: [],
    });
  });

  test('check fails on a stale artefact and does not repair it', () => {
    runServingConfig({ root });
    fs.appendFileSync(outputPath('toml'), '# drift\n');
    const stale = fs.readFileSync(outputPath('toml'), 'utf8');
    const result = runServingConfig({ root, check: true });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      `::error::serving-config: ${SERVING_OUTPUTS.toml} is stale; ` +
        'run `make generate-serving-config` and commit the result',
    ]);
    expect(result.notes).toEqual([
      `serving-config: ${SERVING_OUTPUTS.html} already up to date`,
      `serving-config: ${SERVING_OUTPUTS.edge} already up to date`,
    ]);
    expect(fs.readFileSync(outputPath('toml'), 'utf8')).toBe(stale);
  });

  test('check fails when the edge configuration was edited by hand', () => {
    runServingConfig({ root });
    fs.writeFileSync(
      outputPath('edge'),
      fs.readFileSync(outputPath('edge'), 'utf8').replace('"DENY"', '"SAMEORIGIN"')
    );
    const result = runServingConfig({ root, check: true });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      `::error::serving-config: ${SERVING_OUTPUTS.edge} is stale; ` +
        'run `make generate-serving-config` and commit the result',
    ]);
  });

  test('check fails on missing artefacts and writes nothing', () => {
    const result = runServingConfig({ root, check: true });
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(3);
    expect(result.errors[1]).toContain(`${SERVING_OUTPUTS.html} is stale`);
    expect(result.errors[2]).toContain(`${SERVING_OUTPUTS.edge} is stale`);
    expect(fs.existsSync(path.join(root, 'config/serving'))).toBe(false);
  });

  test('a changed input regenerates the artefact', () => {
    runServingConfig({ root });
    const routesPath = path.join(root, SERVING_INPUTS.routes);
    fs.writeFileSync(routesPath, JSON.stringify({ '/': '/index.html' }));
    expect(runServingConfig({ root, check: true }).ok).toBe(false);
    expect(runServingConfig({ root }).ok).toBe(true);
    expect(fs.readFileSync(outputPath('toml'), 'utf8')).not.toContain('/swagger.html');
  });

  test.each([...Object.entries(SERVING_INPUTS), ['compose', SERVING_COMPOSE]])(
    'reports a missing %s input',
    (_kind, relativePath) => {
      fs.rmSync(path.join(root, relativePath));
      expect(runServingConfig({ root })).toEqual({
        ok: false,
        notes: [],
        errors: [`::error::serving-config: ${relativePath} does not exist`],
      });
    }
  );

  test('reports an invalid policy as an error line without writing', () => {
    const policyPath = path.join(root, SERVING_INPUTS.policy);
    fs.writeFileSync(policyPath, JSON.stringify({ ...rawPolicy, extensions: ['css', 'map'] }));
    const result = runServingConfig({ root });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      '::error::serving-config: policy.extensions must never contain "map"',
    ]);
    expect(fs.existsSync(outputPath('toml'))).toBe(false);
  });

  test('reports a write failure as an error line per artefact instead of throwing', () => {
    fs.mkdirSync(path.join(root, 'config'), { recursive: true });
    fs.writeFileSync(path.join(root, 'config/serving'), 'a file where the directory belongs');
    const result = runServingConfig({ root });
    expect(result.ok).toBe(false);
    expect(result.notes).toEqual([]);
    expect(result.errors).toHaveLength(3);
    Object.values(SERVING_OUTPUTS).forEach((relativePath, index) => {
      expect(result.errors[index]).toMatch(
        new RegExp(`^::error::serving-config: could not write ${relativePath}: .+`)
      );
    });
  });

  test.each([false, true])(
    'reports an unreadable output and still handles the others (check: %s)',
    check => {
      runServingConfig({ root });
      const [blocked, ...others] = Object.values(SERVING_OUTPUTS) as [string, ...string[]];
      fs.rmSync(path.join(root, blocked));
      fs.mkdirSync(path.join(root, blocked));
      const result = runServingConfig({ root, check });
      expect(result.ok).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatch(
        new RegExp(`^::error::serving-config: could not read ${blocked}: .+`)
      );
      expect(result.notes).toEqual(
        others.map(relativePath => `serving-config: ${relativePath} already up to date`)
      );
    }
  );

  test('reports malformed JSON as an error line', () => {
    fs.writeFileSync(path.join(root, SERVING_INPUTS.routes), '{');
    const result = runServingConfig({ root });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/^::error::serving-config: /);
  });
});

describe('Annotation', () => {
  test('escapes %, CR and LF so a message cannot end its own workflow command', () => {
    expect(Annotation.error('a%b\r\nc\nd\re::warning::x')).toBe(
      '::error::a%25b%0D%0Ac%0Ad%0De::warning::x'
    );
    expect(Annotation.error('plain')).toBe('::error::plain');
    // `%` is escaped first, so the escapes it introduces are not escaped again.
    expect(Annotation.error('%0A')).toBe('::error::%250A');
  });

  test('escapes every error line of a run: a policy value holding % or a newline', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-annotation-'));
    try {
      for (const relativePath of ALL_INPUTS) {
        fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, relativePath), path.join(root, relativePath));
      }
      fs.writeFileSync(
        path.join(root, SERVING_INPUTS.policy),
        JSON.stringify({ ...rawPolicy, files: ['/a%2Eb.js'] })
      );
      const result = runServingConfig({ root });
      expect(result.errors).toEqual([
        '::error::serving-config: policy.files entry must not contain "%25": /a%252Eb.js',
      ]);
      expect(result.errors.join('')).not.toMatch(/[\r\n]/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('RewriteTable ordering', () => {
  test('emits the same entries whatever the key order of the route manifest', () => {
    const policy = new ServingPolicy(rawPolicy);
    const forward = Object.fromEntries(Object.entries(rawRoutes));
    const backward = Object.fromEntries(Object.entries(rawRoutes).reverse());
    expect(Object.keys(backward)).not.toEqual(Object.keys(forward));
    const table = new RewriteTable(backward, policy);
    expect(table.entries()).toEqual(new RewriteTable(forward, policy).entries());
    const routed = table.routes.map((entry: { source: string }) => entry.source);
    expect(routed).toEqual([...routed].sort());
  });
});

describe('ComposeContract', () => {
  const server = { port: 8080, root: '/srv/website/site', configDir: '/etc/static-web-server' };
  const committed = fs.readFileSync(path.join(REPO_ROOT, SERVING_COMPOSE), 'utf8');

  function compose(sws: Record<string, unknown> | null): string {
    return JSON.stringify({ services: sws === null ? {} : { sws } });
  }

  const DOLLAR = '$';
  const good = {
    command: ['--config-file', '/etc/static-web-server/static-web-server.toml'],
    volumes: [
      `${DOLLAR}{SERVING_SITE:-./.serving/site}:/srv/website/site:ro`,
      './config/serving:/etc/static-web-server:ro',
    ],
    ports: [`127.0.0.1:${DOLLAR}{SERVING_DIRECT_PORT:-18080}:8080`],
  };

  test('the committed compose file agrees with the policy', () => {
    expect(ComposeContract.problems(committed, rawPolicy.server as typeof server)).toEqual([]);
    expect(ComposeContract.problems(compose(good), server)).toEqual([]);
  });

  test('names the command when the config path or the flag differs', () => {
    expect(
      ComposeContract.problems(
        compose({ ...good, command: ['--config-file', '/etc/other/static-web-server.toml'] }),
        server
      )
    ).toEqual([
      'services.sws.command must be ' +
        '["--config-file","/etc/static-web-server/static-web-server.toml"] ' +
        '(policy server.configDir), got ["--config-file","/etc/other/static-web-server.toml"]',
    ]);
    expect(ComposeContract.problems(compose({ ...good, command: 'x' }), server)).toEqual([
      expect.stringContaining('got []'),
    ]);
  });

  test('names each volume target that is not mounted read-only', () => {
    expect(
      ComposeContract.problems(
        compose({ ...good, volumes: ['./a:/srv/other:ro', './b:/etc/static-web-server:rw'] }),
        server
      )
    ).toEqual([
      'services.sws.volumes must mount /srv/website/site read-only (policy server.root)',
      'services.sws.volumes must mount /etc/static-web-server read-only (policy server.configDir)',
    ]);
    expect(ComposeContract.problems(compose({ ...good, volumes: 'x' }), server)).toHaveLength(2);
    const lookalikes = [
      'junk\n./a:/srv/website/site:ro',
      './a:/srv/website/site:ro,z',
      './b:/etc/static-web-server:roz',
    ];
    expect(
      ComposeContract.problems(compose({ ...good, volumes: lookalikes }), server)
    ).toHaveLength(2);
  });

  test('names the container port when it is not published', () => {
    const expected = ['services.sws.ports must publish container port 8080 (policy server.port)'];
    expect(ComposeContract.problems(compose({ ...good, ports: ['18080:9090'] }), server)).toEqual(
      expected
    );
    expect(ComposeContract.problems(compose({ ...good, ports: ['8080:80801'] }), server)).toEqual(
      expected
    );
    expect(ComposeContract.problems(compose({ ...good, ports: 'x' }), server)).toEqual(expected);
    expect(ComposeContract.problems(compose({ ...good, ports: ['x'] }), server)).toEqual(expected);
    expect(ComposeContract.problems(compose({ ...good, ports: [18081, 8080] }), server)).toEqual(
      []
    );
  });

  test('reports YAML that does not parse and a missing server service', () => {
    expect(ComposeContract.problems('a: [', server)).toEqual([
      expect.stringMatching(/^docker-compose\.serving\.yml is not valid YAML: .+/),
    ]);
    const missing = ['docker-compose.serving.yml has no services.sws'];
    expect(ComposeContract.problems(compose(null), server)).toEqual(missing);
    expect(ComposeContract.problems('42', server)).toEqual(missing);
    expect(ComposeContract.problems('', server)).toEqual(missing);
    expect(ComposeContract.problems('services:\n  sws: [a]\n', server)).toEqual(missing);
  });

  describe('without js-yaml installed', () => {
    const MISSING_YAML =
      'js-yaml is needed to verify docker-compose.serving.yml; install the dependencies';
    type ComposeModule = {
      ComposeContract: { problems(text: string, server: unknown): string[] };
      runServingConfig(options: { root: string; check?: boolean }): {
        ok: boolean;
        errors: string[];
      };
    };

    /** A fresh copy of the module whose `require('js-yaml')` fails like an absent install. */
    function withoutYaml(run: (module: ComposeModule) => void): void {
      jest.isolateModules(() => {
        jest.doMock('node:module', () => ({
          createRequire: () => () => {
            throw Object.assign(new Error("Cannot find module 'js-yaml'"), {
              code: 'MODULE_NOT_FOUND',
            });
          },
        }));
        try {
          run(jest.requireActual<ComposeModule>('../../../../scripts/ci/serving-config.mjs'));
        } finally {
          jest.dontMock('node:module');
        }
      });
    }

    test('says js-yaml is missing instead of calling the compose file invalid YAML', () => {
      withoutYaml(module => {
        expect(() => module.ComposeContract.problems(committed, server)).toThrow(
          `${MISSING_YAML}: Cannot find module 'js-yaml'`
        );
        expect(() => module.ComposeContract.problems('a: [', server)).toThrow(/js-yaml is needed/);
      });
    });

    test('runServingConfig reports it as one error line', () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-noyaml-'));
      try {
        for (const relativePath of ALL_INPUTS) {
          fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
          fs.copyFileSync(path.join(REPO_ROOT, relativePath), path.join(root, relativePath));
        }
        withoutYaml(module => {
          const result = module.runServingConfig({ root });
          expect(result.ok).toBe(false);
          expect(result.errors).toEqual([
            `::error::serving-config: ${MISSING_YAML}: Cannot find module 'js-yaml'`,
          ]);
        });
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  });

  test('runServingConfig fails in both modes when the compose file drifts from the policy', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-compose-'));
    try {
      for (const relativePath of ALL_INPUTS) {
        fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, relativePath), path.join(root, relativePath));
      }
      expect(runServingConfig({ root }).ok).toBe(true);
      fs.writeFileSync(
        path.join(root, SERVING_COMPOSE),
        committed.replace(':/srv/website/site:ro', ':/srv/elsewhere:ro')
      );
      for (const check of [true, false]) {
        const result = runServingConfig({ root, check });
        expect(result.ok).toBe(false);
        expect(result.errors).toEqual([
          '::error::serving-config: services.sws.volumes must mount /srv/website/site ' +
            'read-only (policy server.root)',
        ]);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the generate-serving-config CLI', () => {
  test('--check passes on the committed artefacts without writing', () => {
    const before = fs.readFileSync(path.join(REPO_ROOT, SERVING_OUTPUTS.toml), 'utf8');
    const output = execFileSync(process.execPath, [CLI_PATH, '--check'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    expect(output).toContain('already up to date');
    expect(fs.readFileSync(path.join(REPO_ROOT, SERVING_OUTPUTS.toml), 'utf8')).toBe(before);
  });

  test('runs as the entry point when invoked through a symlinked path', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-cli-link-'));
    try {
      const link = path.join(directory, 'generate.mjs');
      fs.symlinkSync(CLI_PATH, link);
      const result = spawnSync(process.execPath, [link, '--check'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      expect(result.stdout).toContain('already up to date');
      expect(result.status).toBe(0);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('--check exits 1 and names the make target when an artefact is stale', () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-cli-'));
    try {
      for (const relativePath of [...ALL_INPUTS, ...Object.values(SERVING_OUTPUTS)]) {
        fs.mkdirSync(path.dirname(path.join(copy, relativePath)), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, relativePath), path.join(copy, relativePath));
      }
      fs.appendFileSync(path.join(copy, SERVING_OUTPUTS.html), '<!-- drift -->\n');
      const result = spawnSync(process.execPath, [CLI_PATH, '--check', '--root', copy], {
        encoding: 'utf8',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('::error::serving-config:');
      expect(result.stderr).toContain('run `make generate-serving-config`');
      expect(result.stdout).toContain(`${SERVING_OUTPUTS.toml} already up to date`);
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });

  test('without --check it regenerates a stale copy and exits 0', () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-cli-'));
    try {
      for (const relativePath of ALL_INPUTS) {
        fs.mkdirSync(path.dirname(path.join(copy, relativePath)), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, relativePath), path.join(copy, relativePath));
      }
      const result = spawnSync(process.execPath, [CLI_PATH, '--root', copy], { encoding: 'utf8' });
      expect(result.status).toBe(0);
      expect(fs.readFileSync(path.join(copy, SERVING_OUTPUTS.toml), 'utf8')).toBe(
        fs.readFileSync(path.join(REPO_ROOT, SERVING_OUTPUTS.toml), 'utf8')
      );
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });

  test('exits 2 with an escaped error line on an unknown argument', () => {
    const result = spawnSync(process.execPath, [CLI_PATH, '--root=a%b'], { encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stderr.trim()).toBe(
      '::error::unknown argument --root=a%25b%0A' +
        'usage: generate-serving-config.mjs [--check] [--root <dir>]'
    );
  });

  test('exits 1 with an error line when an input is missing', () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'serving-cli-'));
    try {
      const result = spawnSync(process.execPath, [CLI_PATH, '--root', copy], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        `::error::serving-config: ${SERVING_INPUTS.policy} does not exist`
      );
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });
});
