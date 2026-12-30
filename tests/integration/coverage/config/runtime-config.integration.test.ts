/**
 * Integration coverage for `src/config/runtime/*` (S19.1, docs/runtime-config.md).
 *
 * The https-or-loopback transport rule and the runtime-config shape validation
 * used to live on `src/config/env.ts` (`NEXT_PUBLIC_GRAPHQL_API_URL` /
 * `NEXT_PUBLIC_API_URL`, covered by the integration layer's old
 * `env.integration.test.ts`); both now live on `@/config/runtime/schema`.
 * `@/config/runtime/source` is exercised elsewhere in this layer through
 * `apollo.ts`'s module-level `readRuntimeConfig()` call, but only along the
 * "valid data block" path that `tests/integration/setup.ts` installs — the
 * negative/boundary branches (no document, no element, malformed JSON, wrong
 * shape) are exercised here directly so the integration layer's 100% coverage
 * threshold covers the whole module, not just its happy path.
 */
import { RUNTIME_CONFIG_ELEMENT_ID, RUNTIME_CONFIG_SCRIPT_SRC } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { resolveDocumentRuntimeConfig } from '@/config/runtime/document-runtime-config';
import { buildRuntimeConfigFromEnv, RUNTIME_ENV_VAR_NAMES } from '@/config/runtime/from-env';
import { runtimeConfigSchema, validateRuntimeConfig } from '@/config/runtime/schema';
import { serializeRuntimeConfig } from '@/config/runtime/serialize';
import { readRuntimeConfig } from '@/config/runtime/source';
import type { RuntimeConfig } from '@/config/runtime/types';

const VALID_CONFIG: RuntimeConfig = {
  graphqlApiUrl: 'https://api.example.com/graphql',
  sentryDsn: 'https://key@sentry.example.com/1',
  sentryTracesSampleRate: 0.2,
  analyticsId: 'G-ABC123',
  tracePropagationTargets: ['https://api.example.com'],
  signUpEnabled: true,
  swaggerRequestsEnabled: true,
  flagsUrl: '',
};

describe('runtime config schema validation (integration)', () => {
  it('accepts a fully populated config', () => {
    expect(validateRuntimeConfig(VALID_CONFIG)).toEqual(VALID_CONFIG);
  });

  it('rejects a missing graphqlApiUrl, naming the field', () => {
    const withoutUrl: Record<string, unknown> = { ...VALID_CONFIG };
    delete withoutUrl.graphqlApiUrl;
    expect(() => validateRuntimeConfig(withoutUrl)).toThrow(/graphqlApiUrl/);
  });

  it('rejects a remote http:// graphqlApiUrl (#378 transport rule)', () => {
    expect(() =>
      validateRuntimeConfig({ ...VALID_CONFIG, graphqlApiUrl: 'http://api.example.com/graphql' })
    ).toThrow(/https/);
  });

  it.each([
    ['http://localhost:4000/graphql'],
    ['http://127.0.0.1:4000/graphql'],
    ['http://[::1]:4000/graphql'],
  ])('accepts the loopback endpoint %s', endpoint => {
    expect(validateRuntimeConfig({ ...VALID_CONFIG, graphqlApiUrl: endpoint }).graphqlApiUrl).toBe(
      endpoint
    );
  });

  it('rejects a remote http:// entry inside tracePropagationTargets', () => {
    expect(() =>
      validateRuntimeConfig({
        ...VALID_CONFIG,
        tracePropagationTargets: ['http://api.example.com'],
        signUpEnabled: false,
        swaggerRequestsEnabled: false,
      })
    ).toThrow(/tracePropagationTargets/);
  });

  it('accepts an empty tracePropagationTargets array', () => {
    expect(
      validateRuntimeConfig({ ...VALID_CONFIG, tracePropagationTargets: [] })
        .tracePropagationTargets
    ).toEqual([]);
  });

  it.each([
    [0, 0],
    [1, 1],
    ['' as const, ''],
  ])('accepts sentryTracesSampleRate %p', (rate, expected) => {
    expect(
      validateRuntimeConfig({ ...VALID_CONFIG, sentryTracesSampleRate: rate })
        .sentryTracesSampleRate
    ).toBe(expected);
  });

  it.each([[-0.1], [1.01]])('rejects sentryTracesSampleRate %p outside 0..1', rate => {
    expect(() => validateRuntimeConfig({ ...VALID_CONFIG, sentryTracesSampleRate: rate })).toThrow(
      /sentryTracesSampleRate/
    );
  });

  it('rejects a non-object value', () => {
    expect(() => validateRuntimeConfig('not-an-object')).toThrow(/Invalid runtime config/);
  });

  it('exposes the same shape through the exported zod schema', () => {
    expect(runtimeConfigSchema.safeParse(VALID_CONFIG).success).toBe(true);
  });

  it.each([['G-ABC123'], ['G_ABC-123'], ['']])(
    'accepts an analyticsId of %p (#550 pass 4 item H)',
    analyticsId => {
      expect(validateRuntimeConfig({ ...VALID_CONFIG, analyticsId }).analyticsId).toBe(analyticsId);
    }
  );

  it.each([['G-ABC 123'], ['<script>']])(
    'rejects an analyticsId of %p, naming the field (#550 pass 4 item H)',
    analyticsId => {
      expect(() => validateRuntimeConfig({ ...VALID_CONFIG, analyticsId })).toThrow(/analyticsId/);
    }
  );
});

describe('the mounted config script (integration, S19.5)', () => {
  it('is served from the public layout directory', () => {
    expect(RUNTIME_CONFIG_SCRIPT_SRC).toBe('/layout/runtime-config.js');
  });
});

describe('RUNTIME_ENV_VAR_NAMES (integration, #571 item 3)', () => {
  it('maps every RuntimeConfigCandidate key to its own RUNTIME_* env var', () => {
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
  });
});

describe('buildRuntimeConfigFromEnv (integration, #550 pass 4 items A/H)', () => {
  it('reads every RUNTIME_* variable', () => {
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

  it('defaults every optional field to empty when unset', () => {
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

  it('treats an explicit empty RUNTIME_SENTRY_TRACES_SAMPLE_RATE the same as unset', () => {
    expect(
      buildRuntimeConfigFromEnv({
        RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
        RUNTIME_SENTRY_TRACES_SAMPLE_RATE: '',
      }).sentryTracesSampleRate
    ).toBe('');
  });

  it('trims surrounding whitespace from sentryDsn and analyticsId', () => {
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

  it('passes through a non-numeric sample rate unparsed, for the schema to reject', () => {
    expect(
      buildRuntimeConfigFromEnv({
        RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
        RUNTIME_SENTRY_TRACES_SAMPLE_RATE: 'not-a-number',
      }).sentryTracesSampleRate
    ).toBe('not-a-number');
  });
});

describe('resolveDocumentRuntimeConfig (integration, pages/_document.tsx dev path, #550 pass 4 item A)', () => {
  const VALID_ENV = { RUNTIME_GRAPHQL_API_URL: 'http://localhost:4000/graphql' };

  it('returns the neutral config in production, regardless of RUNTIME_*', () => {
    expect(resolveDocumentRuntimeConfig('production', VALID_ENV)).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('returns the neutral config when nodeEnv is undefined, e.g. an unrendered container', () => {
    expect(resolveDocumentRuntimeConfig(undefined, VALID_ENV)).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('builds and validates a config from RUNTIME_* in development', () => {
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

  it('falls back to the neutral config in development when RUNTIME_GRAPHQL_API_URL is missing', () => {
    expect(resolveDocumentRuntimeConfig('development', {})).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });
});

describe('serializeRuntimeConfig (integration)', () => {
  it('round-trips a config with no special characters', () => {
    expect(JSON.parse(serializeRuntimeConfig(VALID_CONFIG))).toEqual(VALID_CONFIG);
  });

  it('escapes "<" so "</script>" cannot appear in the output', () => {
    const withScriptTag: RuntimeConfig = { ...VALID_CONFIG, sentryDsn: '</script>' };
    const serialized = serializeRuntimeConfig(withScriptTag);

    expect(serialized).not.toContain('</script>');
    expect(JSON.parse(serialized)).toEqual(withScriptTag);
  });
});

describe('readRuntimeConfig (integration, boundary/negative branches)', () => {
  // tests/integration/setup.ts already installed a real data block in
  // `<head>` (so apollo.ts's module-level read resolves deterministically);
  // these tests override that with their own block in `<body>`, so the
  // setup-installed one is removed first on every path, including "absent".
  function removeExistingBlock(): void {
    document.getElementById(RUNTIME_CONFIG_ELEMENT_ID)?.remove();
  }

  function installBlock(content: string): void {
    removeExistingBlock();
    const element = document.createElement('script');
    element.type = 'application/json';
    element.id = RUNTIME_CONFIG_ELEMENT_ID;
    element.textContent = content;
    document.body.appendChild(element);
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('reads a valid embedded config', () => {
    installBlock(JSON.stringify(VALID_CONFIG));

    expect(readRuntimeConfig()).toEqual(VALID_CONFIG);
  });

  it('has no flag service when an older config does not name one', () => {
    installBlock(JSON.stringify({ ...VALID_CONFIG, flagsUrl: undefined }));

    expect(readRuntimeConfig()).toEqual({ ...VALID_CONFIG, flagsUrl: '' });
  });

  it('falls back to the neutral config when the element is absent', () => {
    removeExistingBlock();
    document.body.innerHTML = '';

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('falls back to the neutral config when the element has no textContent', () => {
    removeExistingBlock();
    const element = document.createElement('script');
    element.id = RUNTIME_CONFIG_ELEMENT_ID;
    document.body.appendChild(element);

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('falls back to the neutral config on malformed JSON', () => {
    installBlock('{not json');

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it.each([
    ['a JSON array instead of an object', JSON.stringify(['a', 'b'])],
    ['a JSON null', 'null'],
    ['missing a required field', JSON.stringify({ sentryDsn: '' })],
    [
      'the wrong type for sentryTracesSampleRate',
      JSON.stringify({ ...VALID_CONFIG, sentryTracesSampleRate: 'not-a-number' }),
    ],
    [
      'the wrong type for tracePropagationTargets',
      JSON.stringify({ ...VALID_CONFIG, tracePropagationTargets: 'not-an-array' }),
    ],
    [
      'a non-string entry inside tracePropagationTargets',
      JSON.stringify({ ...VALID_CONFIG, tracePropagationTargets: [1, 2] }),
    ],
  ])('falls back to the neutral config when the shape is wrong: %s', (_label, json) => {
    installBlock(json);

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('accepts an empty-string sentryTracesSampleRate', () => {
    installBlock(JSON.stringify({ ...VALID_CONFIG, sentryTracesSampleRate: '' }));

    expect(readRuntimeConfig().sentryTracesSampleRate).toBe('');
  });
});
