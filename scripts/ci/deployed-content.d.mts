// Declaration shim for the sibling ESM module `deployed-content.mjs`, which stays plain JavaScript
// so it runs directly under Node with no build step.

export interface ExpectedPage {
  readonly path: string;
  readonly lang: string;
  readonly page: string;
}

export const NEUTRAL_API_URL: string;
export const SETTINGS_PATH: string;
export const MAX_BODY_BYTES: number;
export function languageOf(route: string): string;
export function expectedPages(routes: Readonly<Record<string, string>>): ExpectedPage[];
export function printable(text: unknown): string;
export function readBody(
  stream: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  limit?: number
): Promise<string | undefined>;
export function markerProblems(
  expected: Pick<ExpectedPage, 'lang' | 'page'>,
  html: string
): string[];
export function settingsProblems(html: string, script: string): string[];
