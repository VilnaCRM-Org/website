/** The rules of the content check of a deployed site (S19.10, `make check-deployed-content`). */
import { resolveRouteLocale } from '@/config/locales';
import { RUNTIME_CONFIG_ELEMENT_ID, RUNTIME_CONFIG_SCRIPT_SRC } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';

import routes from '../../../../config/routes.json';
import {
  expectedPages,
  languageOf,
  markerProblems,
  MAX_BODY_BYTES,
  NEUTRAL_API_URL,
  printable,
  readBody,
  SETTINGS_PATH,
  settingsProblems,
} from '../../../../scripts/ci/deployed-content.mjs';

const LIVE: string = JSON.stringify({ graphqlApiUrl: 'https://api.example.test/graphql' });
const NEUTRAL: string = JSON.stringify(NEUTRAL_RUNTIME_CONFIG);
const PLACEHOLDER: string = '// Placeholder: does nothing.\n';

const page = (lang: string, route: string, settings: string = NEUTRAL): string =>
  `<!DOCTYPE html><html lang="${lang}"><script id="${RUNTIME_CONFIG_ELEMENT_ID}" type="application/json">` +
  `${settings}</script><script id="__NEXT_DATA__" type="application/json">{"page":"${route}"}</script></html>`;
const mounted = (settings: string): string =>
  `document.getElementById("${RUNTIME_CONFIG_ELEMENT_ID}").textContent = ${JSON.stringify(settings)};`;

describe('the rules agree with the site', () => {
  test.each([...Object.keys(routes), '/english', '/en/deep'])('the language of %s', route => {
    expect(languageOf(route)).toBe(resolveRouteLocale(route));
  });

  test('the neutral settings and the mounted file', () => {
    expect(NEUTRAL_API_URL).toBe(NEUTRAL_RUNTIME_CONFIG.graphqlApiUrl);
    expect(SETTINGS_PATH).toBe(RUNTIME_CONFIG_SCRIPT_SRC);
  });

  test('every route is expected once, and /offline under its file name', () => {
    expect(expectedPages(routes)).toEqual([
      { path: '/', lang: 'uk', page: '/' },
      { path: '/en', lang: 'en', page: '/en' },
      { path: '/en/docs/api', lang: 'en', page: '/en/docs/api' },
      { path: '/en/privacy', lang: 'en', page: '/en/privacy' },
      { path: '/en/terms', lang: 'en', page: '/en/terms' },
      { path: '/offline.html', lang: 'uk', page: '/offline' },
      { path: '/privacy', lang: 'uk', page: '/privacy' },
      { path: '/swagger', lang: 'en', page: '/swagger' },
      { path: '/terms', lang: 'uk', page: '/terms' },
    ]);
  });
});

describe('markerProblems', () => {
  test('accepts the page of the route', () => {
    expect(markerProblems({ lang: 'en', page: '/en' }, page('en', '/en'))).toEqual([]);
  });

  test('names both markers when the home page answers for another route', () => {
    expect(markerProblems({ lang: 'en', page: '/en' }, page('uk', '/'))).toEqual([
      'expected <html lang> en, got uk',
      'expected __NEXT_DATA__.page /en, got /',
    ]);
  });

  test.each([
    ['no document', ''],
    ['data that is not JSON', '<html><script id="__NEXT_DATA__">{</script></html>'],
    ['data that is null', '<html><script id="__NEXT_DATA__">null</script></html>'],
    ['a block that is never closed', '<html><script id="__NEXT_DATA__">{"page":"/"}'],
    ['a tag that is never closed', '<html><script id="__NEXT_DATA__"'],
  ])('reports missing markers: %s', (_, html) => {
    expect(markerProblems({ lang: 'uk', page: '/' }, html)).toEqual([
      'expected <html lang> uk, got <none>',
      'expected __NEXT_DATA__.page /, got <none>',
    ]);
  });
});

describe('a page that is made to break the check', () => {
  test.each(['{"toString":1}', '["/"]', '7', 'null'])('a route that is no text: %s', value => {
    const html: string = page('uk', '/').replace('{"page":"/"}', `{"page":${value}}`);

    expect(markerProblems({ lang: 'uk', page: '/' }, html)).toEqual([
      'expected __NEXT_DATA__.page /, got a value that is not text',
    ]);
  });

  test.each(['<script', '<html', '<script id="', '<script id="x">', '<html lang="'])(
    'the largest page full of %s is read in linear time',
    part => {
      const html: string = part.repeat(MAX_BODY_BYTES / part.length);
      const start: number = performance.now();

      expect(markerProblems({ lang: 'uk', page: '/' }, html)).toHaveLength(2);
      expect(settingsProblems(html, html)).toEqual(['no runtime-config block']);
      expect(performance.now() - start).toBeLessThan(2000);
    }
  );
});

describe('readBody', () => {
  const bytes = (text: string): Uint8Array => Buffer.from(text);

  test('joins the parts, also in the middle of a letter', async () => {
    const [first, ...rest] = bytes('їжак');

    await expect(readBody([Uint8Array.of(first as number), Uint8Array.from(rest)])).resolves.toBe(
      'їжак'
    );
    await expect(readBody([])).resolves.toBe('');
  });

  test('refuses an answer above the limit and reads no further', async () => {
    const read: string[] = [];
    const parts = function* partsOf(): Generator<Uint8Array> {
      for (const text of ['ab', 'cd', 'ef']) {
        read.push(text);
        yield bytes(text);
      }
    };

    await expect(readBody(parts(), 6)).resolves.toBe('abcdef');
    read.length = 0;
    await expect(readBody(parts(), 3)).resolves.toBeUndefined();
    expect(read).toEqual(['ab', 'cd']);
  });
});

describe('settingsProblems', () => {
  const NOT_SET: string = 'the settings are the neutral defaults: no environment has set them';
  const NO_ADDRESS: string = 'the settings name no graphqlApiUrl';

  test.each([
    ['the mounted script wins over a neutral block', page('uk', '/'), mounted(LIVE), []],
    ['a rendered block without a script', page('uk', '/', LIVE), '', []],
    ['a rendered block beside the placeholder', page('uk', '/', LIVE), PLACEHOLDER, []],
    ['a neutral block without a script', page('uk', '/'), '', [NOT_SET]],
    ['a neutral block beside the placeholder', page('uk', '/'), PLACEHOLDER, [NOT_SET]],
    ['a mounted script with the defaults', page('uk', '/', LIVE), mounted(NEUTRAL), [NOT_SET]],
    ['a page without a block', '<html></html>', mounted(LIVE), ['no runtime-config block']],
    ['a block that is not JSON', page('uk', '/', '{'), '', [NO_ADDRESS]],
    ['a block that is null', page('uk', '/', 'null'), '', [NO_ADDRESS]],
    ['an empty address', page('uk', '/', '{"graphqlApiUrl":""}'), '', [NO_ADDRESS]],
    ['a script JSON cannot read', page('uk', '/', LIVE), 'x.textContent = "\\x7b"', [NO_ADDRESS]],
  ])('%s', (_, html, script, problems) => {
    expect(settingsProblems(html, script)).toEqual(problems);
  });
});

describe('printable', () => {
  test('removes what a job log could read as a command, and limits the length', () => {
    expect(printable('\n::error::x\u001b[31m##[group]')).toBe('errorx31mgroup');
    expect(printable('a'.repeat(200))).toHaveLength(80);
    expect(printable(undefined)).toBe('<none>');
    expect(printable('::')).toBe('<none>');
  });
});
