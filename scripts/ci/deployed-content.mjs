// What a deployed page must say about itself (S19.10): its language, its route and the settings of
// its environment. check-deployed-content.mjs asks the site and hands the answers to these functions.

/** The settings that the export carries until an environment replaces them (src/config/runtime/defaults.ts). */
export const NEUTRAL_API_URL = 'http://runtime-config-not-rendered.invalid/graphql';
/** The file that the chart mounts; its script fills the `runtime-config` block (ADR 0018). */
export const SETTINGS_PATH = '/layout/runtime-config.js';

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

function blockOf(html, id) {
  return new RegExp(`<script\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html)?.[1];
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
  const servedLang = /<html\b[^>]*\blang="([^"]*)"/.exec(html)?.[1];
  const servedPage = parseJson(blockOf(html, '__NEXT_DATA__'))?.page;
  return [
    ...(servedLang === lang ? [] : [`expected <html lang> ${lang}, got ${printable(servedLang)}`]),
    ...(servedPage === page
      ? []
      : [`expected __NEXT_DATA__.page ${page}, got ${printable(servedPage)}`]),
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
