/**
 * The reader of the generated server configuration (S19.4). The gates trust it to report what the
 * server loads, so every line that it does not understand must be an error and never a skipped one.
 */
import fs from 'node:fs';
import path from 'node:path';

import { SERVING_OUTPUTS } from '../../../../scripts/ci/serving-config.mjs';
import { HeaderRules, ServingToml } from '../../../../scripts/ci/serving-toml.mjs';

const REPO_ROOT: string = path.resolve(__dirname, '../../../..');
const committed: string = fs.readFileSync(path.join(REPO_ROOT, SERVING_OUTPUTS.toml), 'utf8');

const REWRITE = '[[advanced.rewrites]]\nsource = "/a"\ndestination = "/a.html"\n';
const RULE = '[[advanced.headers]]\nsource = "**"\n[advanced.headers.headers]\n';

describe('ServingToml.parse', () => {
  test('reads the committed configuration', () => {
    const { general, rewrites, headers } = ServingToml.parse(committed);

    expect(general).toMatchObject({ port: 8080, health: true, metrics: false, host: '0.0.0.0' });
    expect(rewrites).toHaveLength(21);
    expect(rewrites[0]).toEqual({ source: '/', destination: '/index.html' });
    expect(headers.rules.map(rule => rule.source)).toEqual([
      '**',
      '/_next/static/**',
      '/version.json',
      '/sw.js',
      '/layout/runtime-config.js',
      '/__errors/404-page',
      '/__errors/404-static',
    ]);
  });

  test('decodes the escapes of the writer and ignores comments and blank lines', () => {
    const text = `# x = 1\n\n${RULE}X-A = "a\\"b\\\\c\\u000ad"\nX-B = "a # b"\n`;

    expect(ServingToml.parse(text).headers.of('/')).toEqual({
      'x-a': 'a"b\\c\nd',
      'x-b': 'a # b',
    });
  });

  test.each([
    ['an unknown table', '[advanced.redirects]\n', 'line 1: unexpected table'],
    ['an unknown array of tables', '[[advanced.redirects]]\n', 'line 1: unexpected table'],
    ['a table named like an object property', '[constructor]\n', 'line 1: unexpected table'],
    ['headers without a rule', '[advanced.headers.headers]\n', 'line 1: unexpected table'],
    ['headers twice in a rule', `${RULE}[advanced.headers.headers]\n`, 'line 4: unexpected table'],
    ['a key outside a table', 'port = 1\n', 'line 1: key outside a table'],
    ['a duplicate key', '[general]\nport = 1\nport = 2\n', 'line 3: duplicate key'],
    ['a comment after a value', '[general]\nport = 1 # x\n', 'line 2: not a table header'],
    ['a literal string', "[general]\nhost = 'x'\n", 'line 2: not a table header'],
    ['an array', '[general]\nhost = ["x"]\n', 'line 2: not a table header'],
    ['an unclosed string', '[general]\nhost = "x\n', 'line 2: not a table header'],
    ['no spaces around the equals sign', '[general]\nport=1\n', 'line 2: not a table header'],
    ['an indented line', '[general]\n  port = 1\n', 'line 2: not a table header'],
    ['a rewrite without a destination', '[[advanced.rewrites]]\nsource = "/a"\n', 'a rewrite'],
    ['a rewrite without a source', '[[advanced.rewrites]]\ndestination = "/a"\n', 'a rewrite'],
    ['a rule without headers', '[[advanced.headers]]\nsource = "**"\n', 'a header rule'],
    ['a rule without a source', '[[advanced.headers]]\n[advanced.headers.headers]\n', 'a header'],
  ])('refuses %s', (_label, text, message) => {
    expect(() => ServingToml.parse(text)).toThrow(message);
  });
});

describe('HeaderRules', () => {
  const rules = new HeaderRules([
    { source: '**', headers: { 'X-Frame-Options': 'DENY', 'Cache-Control': 'a' } },
    { source: '/dir/**', headers: { 'cache-control': 'b' } },
    { source: '/dir/file.js', headers: { 'CACHE-CONTROL': 'c' } },
  ]);

  test.each([
    ['/', 'a'],
    ['/dir/x/y.js', 'b'],
    ['/dir', 'a'],
    ['/directory/x.js', 'a'],
    ['/dir/file.js', 'c'],
    ['/dir/file.js.map', 'b'],
  ])('the last rule that matches %s wins, whatever the case of the name', (path_, expected) => {
    expect(rules.of(path_)).toEqual({ 'x-frame-options': 'DENY', 'cache-control': expected });
  });

  test('a path that no rule names has no headers', () => {
    expect(new HeaderRules([{ source: '/a', headers: { x: '1' } }]).of('/b')).toEqual({});
  });

  test.each(['*', '/a*', '/a/*', '/**/b', '/{a,b}', '/a?', '/[ab]', '**/a', '/a/*/**'])(
    'refuses the pattern %s instead of guessing what it matches',
    source => {
      expect(() => new HeaderRules([{ source, headers: {} }]).of('/')).toThrow(
        `header rule source is not "**", "/directory/**" or a plain path: ${source}`
      );
    }
  );
});

describe('ServingToml.routeMap', () => {
  test('gives the routes of the committed configuration without the denied paths', () => {
    expect(ServingToml.routeMap(committed)).toEqual({
      '/': '/index.html',
      '/en': '/en.html',
      '/en/': '/en.html',
      '/en/docs/api': '/en/docs/api.html',
      '/en/docs/api/': '/en/docs/api.html',
      '/en/privacy': '/en/privacy.html',
      '/en/privacy/': '/en/privacy.html',
      '/en/terms': '/en/terms.html',
      '/en/terms/': '/en/terms.html',
      '/privacy': '/privacy.html',
      '/privacy/': '/privacy.html',
      '/swagger': '/swagger.html',
      '/swagger/': '/swagger.html',
      '/terms': '/terms.html',
      '/terms/': '/terms.html',
    });
  });

  test.each([
    ['no rewrite', RULE],
    ['only denied paths', REWRITE.replace('/a.html', '/__unrouted')],
    ['one path twice', `${REWRITE}${REWRITE}`],
  ])('refuses a configuration with %s', (_label, text) => {
    expect(() => ServingToml.routeMap(text)).toThrow('absent or name a path twice');
  });
});
