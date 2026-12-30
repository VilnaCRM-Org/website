import { buildRuntimeConfigFromEnv, RUNTIME_ENV_VAR_NAMES } from '@/config/runtime/from-env';

describe('RUNTIME_ENV_VAR_NAMES', () => {
  it('maps every RuntimeConfigCandidate key to its own RUNTIME_* env var, each named once (positive, #571 item 3)', () => {
    expect(RUNTIME_ENV_VAR_NAMES).toEqual({
      graphqlApiUrl: 'RUNTIME_GRAPHQL_API_URL',
      sentryDsn: 'RUNTIME_SENTRY_DSN',
      sentryTracesSampleRate: 'RUNTIME_SENTRY_TRACES_SAMPLE_RATE',
      analyticsId: 'RUNTIME_ANALYTICS_ID',
      tracePropagationTargets: 'RUNTIME_TRACE_PROPAGATION_TARGETS',
      signUpEnabled: 'RUNTIME_SIGN_UP_ENABLED',
      swaggerRequestsEnabled: 'RUNTIME_SWAGGER_REQUESTS_ENABLED',
      flagsUrl: 'RUNTIME_FLAGS_URL',
    });
    expect(new Set(Object.values(RUNTIME_ENV_VAR_NAMES)).size).toBe(
      Object.values(RUNTIME_ENV_VAR_NAMES).length
    );
  });
});

describe('buildRuntimeConfigFromEnv sign-up switch', () => {
  it.each(['true', 'TRUE', ' true '])('opens sign-up for %p (positive)', value => {
    expect(buildRuntimeConfigFromEnv({ RUNTIME_SIGN_UP_ENABLED: value }).signUpEnabled).toBe(true);
  });

  it.each(['', 'false', 'yes', '1', 'on', 'tru'])(
    'keeps sign-up closed for %p (fail safe)',
    value => {
      expect(buildRuntimeConfigFromEnv({ RUNTIME_SIGN_UP_ENABLED: value }).signUpEnabled).toBe(
        false
      );
    }
  );

  it('keeps sign-up closed when the variable is unset (fail safe)', () => {
    expect(buildRuntimeConfigFromEnv({}).signUpEnabled).toBe(false);
  });
});

describe('buildRuntimeConfigFromEnv Swagger requests', () => {
  it.each([
    ['true', true],
    [' TRUE ', true],
    ['1', false],
    ['', false],
    [undefined, false],
  ])('reads %p as %p', (value, expected) => {
    const config = buildRuntimeConfigFromEnv({ RUNTIME_SWAGGER_REQUESTS_ENABLED: value });

    expect(config.swaggerRequestsEnabled).toBe(expected);
    expect(config.signUpEnabled).toBe(false);
  });
});

describe('buildRuntimeConfigFromEnv flags address', () => {
  it('trims the address (boundary)', () => {
    expect(
      buildRuntimeConfigFromEnv({ RUNTIME_FLAGS_URL: '  https://flags.example.com  ' }).flagsUrl
    ).toBe('https://flags.example.com');
  });

  it.each([undefined, '', '   '])('keeps flags off for %p (fail safe)', value => {
    expect(buildRuntimeConfigFromEnv({ RUNTIME_FLAGS_URL: value }).flagsUrl).toBe('');
  });
});

describe('buildRuntimeConfigFromEnv', () => {
  it('reads every RUNTIME_* variable (positive)', () => {
    expect(
      buildRuntimeConfigFromEnv({
        RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
        RUNTIME_SENTRY_DSN: 'https://key@sentry.example.com/1',
        RUNTIME_SENTRY_TRACES_SAMPLE_RATE: '0.25',
        RUNTIME_ANALYTICS_ID: 'G-ABC123',
        RUNTIME_TRACE_PROPAGATION_TARGETS: 'https://a.example.com, https://b.example.com',
        RUNTIME_SIGN_UP_ENABLED: 'true',
        RUNTIME_SWAGGER_REQUESTS_ENABLED: 'true',
        RUNTIME_FLAGS_URL: 'https://flags.example.com',
      })
    ).toEqual({
      graphqlApiUrl: 'https://api.example.com/graphql',
      sentryDsn: 'https://key@sentry.example.com/1',
      sentryTracesSampleRate: 0.25,
      analyticsId: 'G-ABC123',
      tracePropagationTargets: ['https://a.example.com', 'https://b.example.com'],
      signUpEnabled: true,
      swaggerRequestsEnabled: true,
      flagsUrl: 'https://flags.example.com',
    });
  });

  it('defaults every optional field to empty when unset (boundary)', () => {
    expect(buildRuntimeConfigFromEnv({})).toEqual({
      graphqlApiUrl: '',
      sentryDsn: '',
      sentryTracesSampleRate: '',
      analyticsId: '',
      tracePropagationTargets: [],
      signUpEnabled: false,
      swaggerRequestsEnabled: false,
      flagsUrl: '',
    });
  });

  it('treats an explicit empty RUNTIME_SENTRY_TRACES_SAMPLE_RATE the same as unset (boundary)', () => {
    expect(
      buildRuntimeConfigFromEnv({
        RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
        RUNTIME_SENTRY_TRACES_SAMPLE_RATE: '',
      }).sentryTracesSampleRate
    ).toBe('');
  });

  it('trims surrounding whitespace from sentryDsn and analyticsId (boundary, #550 pass 4 item H)', () => {
    expect(
      buildRuntimeConfigFromEnv({
        RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
        RUNTIME_SENTRY_DSN: '  https://key@sentry.example.com/1  ',
        RUNTIME_ANALYTICS_ID: '  G-ABC123  ',
      })
    ).toEqual(
      expect.objectContaining({
        sentryDsn: 'https://key@sentry.example.com/1',
        analyticsId: 'G-ABC123',
      })
    );
  });

  it('passes through a non-numeric sample rate unparsed, for the schema to reject (negative)', () => {
    expect(
      buildRuntimeConfigFromEnv({
        RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
        RUNTIME_SENTRY_TRACES_SAMPLE_RATE: 'not-a-number',
      }).sentryTracesSampleRate
    ).toBe('not-a-number');
  });
});
