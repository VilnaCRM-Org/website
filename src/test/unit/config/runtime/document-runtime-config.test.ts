import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { resolveDocumentRuntimeConfig } from '@/config/runtime/document-runtime-config';

const VALID_ENV = {
  RUNTIME_GRAPHQL_API_URL: 'http://localhost:4000/graphql',
};

describe('resolveDocumentRuntimeConfig (pages/_document.tsx dev path, #550 pass 4 item A)', () => {
  it('returns the neutral config in production, regardless of RUNTIME_* (positive)', () => {
    expect(resolveDocumentRuntimeConfig('production', VALID_ENV)).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('returns the neutral config when nodeEnv is undefined, e.g. an unrendered container (boundary)', () => {
    expect(resolveDocumentRuntimeConfig(undefined, VALID_ENV)).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('returns the neutral config for any other nodeEnv such as "test" (negative)', () => {
    expect(resolveDocumentRuntimeConfig('test', VALID_ENV)).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('builds and validates a config from RUNTIME_* in development (positive)', () => {
    expect(resolveDocumentRuntimeConfig('development', VALID_ENV)).toEqual({
      graphqlApiUrl: 'http://localhost:4000/graphql',
      sentryDsn: '',
      sentryTracesSampleRate: '',
      analyticsId: '',
      tracePropagationTargets: [],
      signUpEnabled: false,
      swaggerRequestsEnabled: false,
      flagsUrl: '',
    });
  });

  it('falls back to the neutral config in development when RUNTIME_GRAPHQL_API_URL is missing (negative)', () => {
    expect(resolveDocumentRuntimeConfig('development', {})).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('falls back to the neutral config in development on an invalid RUNTIME_* value (negative)', () => {
    expect(
      resolveDocumentRuntimeConfig('development', {
        RUNTIME_GRAPHQL_API_URL: 'http://remote.example.com/graphql',
      })
    ).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });
});
