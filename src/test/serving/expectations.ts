import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect } from '@playwright/test';

import { headerValue, type RawResponse } from './raw-http';

/**
 * Shared assertions of the serving spec: the 404 shape (WEB-FR-12), the six headers
 * (WEB-FR-13).
 */

export const NOT_FOUND_MARKER: string = 'Page not found - VilnaCRM';
export const NOT_FOUND_CONTENT_TYPE: string = 'text/html; charset=utf-8';
export const NOT_FOUND_CACHE: string = 'public, max-age=60';
export const HASHED_MISS_CACHE: string = 'no-store';
export const CLASS_1_CACHE: string = 'public, max-age=31536000, immutable';
export const CLASS_2_CACHE: string = 'public, max-age=0, must-revalidate';
export const UNCACHED: string = 'no-store';

/** Methods the static server must never advertise in `Allow` (WEB-FR-11). */
export const FORBIDDEN_ALLOW: readonly string[] = ['POST', 'PUT', 'PATCH', 'DELETE', 'TRACE'];

const META_TAG: RegExp = /<meta\b[^>]*>/gi;
const ROBOTS_NAME: RegExp = /\sname\s*=\s*["']robots["']/i;
const CONTENT_VALUE: RegExp = /\scontent\s*=\s*["']([^"']*)["']/i;

/**
 * True when a `<meta>` tag is named `robots` (its own `name` attribute, not `data-name`) and its
 * `content` lists `noindex` as a whole directive, not `noindexing` or another tag's value.
 */
export function hasNoindexMeta(html: string): boolean {
  return (html.match(META_TAG) ?? []).some(tag => {
    const directives: string[] = (CONTENT_VALUE.exec(tag)?.[1] ?? '').toLowerCase().split(/[\s,]+/);

    return ROBOTS_NAME.test(tag) && directives.includes('noindex');
  });
}

export function securityHeaders(): Record<string, string> {
  const policy: { headers: Record<string, string> } = JSON.parse(
    readFileSync(resolve(process.cwd(), 'config/security-headers.json'), 'utf8')
  ) as { headers: Record<string, string> };

  return policy.headers;
}

export function sixHeadersOf(response: RawResponse): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.keys(securityHeaders()).map(name => [name, headerValue(response.headers, name)])
  );
}

export function hasSixHeaders(response: RawResponse): boolean {
  return JSON.stringify(sixHeadersOf(response)) === JSON.stringify(securityHeaders());
}

export function expectSixHeaders(response: RawResponse): void {
  expect(sixHeadersOf(response)).toEqual(securityHeaders());
}

export function hasNotFoundMarker(response: RawResponse): boolean {
  return response.body.toString('utf8').includes(NOT_FOUND_MARKER);
}

/**
 * The synthetic 404 of WEB-FR-12. `hashed` selects the `no-store` exception for
 * paths under `/_next/static/`. HEAD carries the same status and headers and no
 * body.
 */
export function expectNotFoundShape(
  response: RawResponse,
  options: { readonly hashed: boolean; readonly head: boolean }
): void {
  expect(response.status).toBe(404);
  expect(headerValue(response.headers, 'content-type')).toBe(NOT_FOUND_CONTENT_TYPE);
  expect(headerValue(response.headers, 'cache-control')).toBe(
    options.hashed ? HASHED_MISS_CACHE : NOT_FOUND_CACHE
  );
  expectSixHeaders(response);

  if (options.head) {
    expect(response.body.length).toBe(0);

    return;
  }

  const html: string = response.body.toString('utf8');

  expect(html.length).toBeGreaterThan(0);
  expect(html).toContain(NOT_FOUND_MARKER);
  expect(hasNoindexMeta(html)).toBe(true);
}

/** Tokens of an `Allow` header, upper-cased. */
export function allowTokens(response: RawResponse): string[] {
  const allow: string | undefined = headerValue(response.headers, 'allow');

  return allow === undefined
    ? []
    : allow
        .split(',')
        .map(token => token.trim().toUpperCase())
        .filter(token => token !== '');
}
