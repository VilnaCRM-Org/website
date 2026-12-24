// What a deployed page must say about itself (S19.10): its language, its route and the settings of
// its environment. check-deployed-content.mjs asks the site and hands the answers to these functions.

/** The settings that the export carries until an environment replaces them (src/config/runtime/defaults.ts). */
export const NEUTRAL_API_URL = 'http://runtime-config-not-rendered.invalid/graphql';
/** The file that the chart mounts; its script fills the `runtime-config` block (ADR 0018). */
export const SETTINGS_PATH = '/layout/runtime-config.js';

/** A page or settings file above this size is refused before anything reads it. */
export const MAX_BODY_BYTES = 2_000_000;

const MAIN_LANGUAGE = 'uk';
const OFFLINE = '/offline';

/** The language rule of `src/config/locales.ts`; a unit test compares the two on every route. */
export function languageOf(route) {
  return route === '/swagger' || route === '/en' || route.startsWith('/en/') ? 'en' : MAIN_LANGUAGE;
}

/**
 * The pages to ask for, from `config/routes.json`. `/offline` answers 404 on purpose: the service
 * worker loads the page under its file name, so that name is asked for instead.
 */
export function expectedPages(routes) {
  return Object.entries(routes).map(([route, file]) => ({
    path: route === OFFLINE ? file : route,
    lang: languageOf(route),
    page: route,
  }));
}

/** `text` for a job log, where `::` and `##[` start a command: harmless characters, at most 80. */
export function printable(text) {
  return (
    String(text ?? '')
      .replace(/[^A-Za-z0-9 ._/()-]/g, '')
      .trim()
      .slice(0, 80) || '<none>'
  );
}

/** The body of an answer as text, or nothing when it is larger than `limit`; then reading stops. */
export async function readBody(stream, limit = MAX_BODY_BYTES) {
  const parts = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) {
      return undefined;
    }
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** Every opening tag `name` of `html`, in one pass, so that a broken page costs no more time. */
function* openingTags(html, name) {
  let start = html.indexOf(`<${name}`);
  while (start !== -1) {
    const end = html.indexOf('>', start);
    if (end === -1) {
      return;
    }
    yield { tag: html.slice(start, end), end: end + 1 };
    start = html.indexOf(`<${name}`, end);
  }
}

function attributeOf(tag, name) {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

function blockOf(html, id) {
  for (const { tag, end } of openingTags(html, 'script')) {
    if (attributeOf(tag, 'id') === id) {
      const close = html.indexOf('</script>', end);
      return close === -1 ? undefined : html.slice(end, close);
    }
  }
  return undefined;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** What is wrong with the language and the route that `html` names; empty when both are right. */
export function markerProblems({ lang, page }, html) {
  const [root] = openingTags(html, 'html');
  const servedLang = root && attributeOf(root.tag, 'lang');
  const servedPage = parseJson(blockOf(html, '__NEXT_DATA__'))?.page;
  const served =
    servedPage === undefined || typeof servedPage === 'string'
      ? printable(servedPage)
      : 'a value that is not text';
  return [
    ...(servedLang === lang ? [] : [`expected <html lang> ${lang}, got ${printable(servedLang)}`]),
    ...(servedPage === page ? [] : [`expected __NEXT_DATA__.page ${page}, got ${served}`]),
  ];
}

/** The text that the mounted script writes into the block, or nothing for the placeholder file. */
function textOfScript(script) {
  const literal = /\.textContent\s*=\s*("(?:[^"\\]|\\.)*")/.exec(script)?.[1];
  return literal === undefined ? undefined : (parseJson(literal) ?? '');
}

/**
 * What is wrong with the settings that a visitor of the page gets. The mounted script wins over the
 * block of the page, as in the browser; the local stack has no such script and renders the block.
 */
export function settingsProblems(html, script) {
  const block = blockOf(html, 'runtime-config');
  if (block === undefined) {
    return ['no runtime-config block'];
  }
  const settings = parseJson(textOfScript(script) ?? block);
  if (typeof settings?.graphqlApiUrl !== 'string' || settings.graphqlApiUrl === '') {
    return ['the settings name no graphqlApiUrl'];
  }
  return settings.graphqlApiUrl === NEUTRAL_API_URL
    ? ['the settings are the neutral defaults: no environment has set them']
    : [];
}
