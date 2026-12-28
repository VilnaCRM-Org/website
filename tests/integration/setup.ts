/**
 * Integration-layer test setup.
 *
 * Runs before `jest.setup.ts` (jest-dom matchers + i18next bootstrap) for the
 * `TEST_ENV=integration` Jest project.
 *
 * Integration tests exercise the *real* Apollo Client transport
 * (`src/features/landing/api/graphql/apollo.ts`) and the real cross-module
 * wiring around it, while stubbing the single external resource — the network —
 * at the `fetch` boundary. No HTTP server is contacted, so the GraphQL endpoint
 * only needs to be stable and well-formed.
 *
 * Since S19.1 (docs/runtime-config.md) the endpoint is runtime config, read via
 * `readRuntimeConfig()` from the single `<script id="runtime-config">` data
 * block rather than from `process.env` — `src/config/env.ts` no longer
 * declares a GraphQL endpoint at all, and `apollo.ts` no longer reads
 * `process.env`. This file installs that data block deterministically before
 * `apollo.ts` is first imported, so request-contract assertions can compare
 * against a known URL:
 *
 * - Under jsdom (the default integration environment), the block is a real
 *   element appended to `document.head`, exercising the production DOM-read
 *   path in `src/config/runtime/source.ts`.
 * - Under `@jest-environment node` (registration-api.integration.test.ts),
 *   there is no `document` at all, so a minimal stand-in exposing only
 *   `getElementById` is installed instead — enough for `readRuntimeConfig()`
 *   to find the same block without a real DOM.
 */
import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { serializeRuntimeConfig } from '@/config/runtime/serialize';
import type { RuntimeConfig } from '@/config/runtime/types';

export const INTEGRATION_GRAPHQL_URL = 'https://graphql.integration.test/graphql';

const INTEGRATION_RUNTIME_CONFIG: RuntimeConfig = {
  graphqlApiUrl: INTEGRATION_GRAPHQL_URL,
  sentryDsn: '',
  sentryTracesSampleRate: '',
  analyticsId: '',
  tracePropagationTargets: [],
  signUpEnabled: true,
  swaggerRequestsEnabled: true,
  flagsUrl: '',
};

const serializedConfig: string = serializeRuntimeConfig(INTEGRATION_RUNTIME_CONFIG);

if (typeof document === 'undefined') {
  (globalThis as { document?: unknown }).document = {
    getElementById: (id: string) =>
      id === RUNTIME_CONFIG_ELEMENT_ID ? { textContent: serializedConfig } : null,
  };
} else {
  const script: HTMLScriptElement = document.createElement('script');
  script.type = 'application/json';
  script.id = RUNTIME_CONFIG_ELEMENT_ID;
  script.textContent = serializedConfig;
  document.head.appendChild(script);
}
