import { createHash } from 'node:crypto';

import candidate from '../../../../config/csp-candidate.json';

export type Directives = Record<string, string[]>;

export const ANALYTICS: Directives = candidate.analytics;

/** The candidate policy with more sources, as one header value (docs/security-headers.md). */
export function cspCandidate(...additions: Directives[]): string {
  const { directives }: { directives: Directives } = candidate;
  return Object.entries(directives)
    .map(([name, sources]) =>
      [name, ...sources, ...additions.flatMap(addition => addition[name] ?? [])].join(' ')
    )
    .join('; ');
}

/** What a page needs for its API: the origin of the GraphQL address. */
export function apiSource(graphqlApiUrl: string): Directives {
  return { 'connect-src': [new URL(graphqlApiUrl).origin] };
}

/** Allows one inline script by its text. */
export function inlineScriptSource(text: string): Directives {
  return { 'script-src': [`'sha256-${createHash('sha256').update(text).digest('base64')}'`] };
}
