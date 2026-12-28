import { runtimeConfigSchema, validateRuntimeConfig } from '@/config/runtime/schema';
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

describe('runtimeConfigSchema sign-up switch', () => {
  it.each([true, false])('accepts the boolean %p (positive)', signUpEnabled => {
    expect(validateRuntimeConfig({ ...VALID_CONFIG, signUpEnabled }).signUpEnabled).toBe(
      signUpEnabled
    );
  });

  it.each(['true', 1, null, undefined])('rejects %p, naming the field (negative)', value => {
    expect(() => validateRuntimeConfig({ ...VALID_CONFIG, signUpEnabled: value })).toThrow(
      /signUpEnabled/
    );
  });
});

describe('runtimeConfigSchema flags address', () => {
  it.each(['', 'https://flags.example.com', 'http://localhost:8016', 'http://127.0.0.1:8016'])(
    'accepts %p (positive)',
    flagsUrl => {
      expect(validateRuntimeConfig({ ...VALID_CONFIG, flagsUrl }).flagsUrl).toBe(flagsUrl);
    }
  );

  it('rejects a remote http:// address and says why (negative)', () => {
    expect(() =>
      validateRuntimeConfig({ ...VALID_CONFIG, flagsUrl: 'http://flags.example.com' })
    ).toThrow(/flagsUrl: must use https/);
  });

  it.each(['flags.example.com', ' ', null, undefined, false])(
    'rejects %p, naming the field (negative)',
    flagsUrl => {
      expect(() => validateRuntimeConfig({ ...VALID_CONFIG, flagsUrl })).toThrow(/flagsUrl/);
    }
  );
});

describe('runtimeConfigSchema', () => {
  it('accepts a fully populated config (positive)', () => {
    expect(validateRuntimeConfig(VALID_CONFIG)).toEqual(VALID_CONFIG);
  });

  it('accepts the all-empty/neutral shape (boundary)', () => {
    const neutral: RuntimeConfig = {
      graphqlApiUrl: 'http://localhost:4000/graphql',
      sentryDsn: '',
      sentryTracesSampleRate: '',
      analyticsId: '',
      tracePropagationTargets: [],
      signUpEnabled: false,
      swaggerRequestsEnabled: false,
      flagsUrl: '',
    };
    expect(validateRuntimeConfig(neutral)).toEqual(neutral);
  });

  it('rejects a missing graphqlApiUrl, naming the field (negative)', () => {
    const withoutUrl: Record<string, unknown> = { ...VALID_CONFIG };
    delete withoutUrl.graphqlApiUrl;
    expect(() => validateRuntimeConfig(withoutUrl)).toThrow(/graphqlApiUrl/);
  });

  it('rejects a remote http:// graphqlApiUrl (negative, #378 transport rule)', () => {
    expect(() =>
      validateRuntimeConfig({ ...VALID_CONFIG, graphqlApiUrl: 'http://api.example.com/graphql' })
    ).toThrow(/graphqlApiUrl/);
  });

  it.each([
    ['http://localhost:4000/graphql'],
    ['http://127.0.0.1:4000/graphql'],
    ['http://[::1]:4000/graphql'],
  ])('accepts the loopback endpoint %s (boundary)', endpoint => {
    expect(validateRuntimeConfig({ ...VALID_CONFIG, graphqlApiUrl: endpoint }).graphqlApiUrl).toBe(
      endpoint
    );
  });

  it('rejects a remote http:// entry inside tracePropagationTargets (negative)', () => {
    expect(() =>
      validateRuntimeConfig({
        ...VALID_CONFIG,
        tracePropagationTargets: ['http://api.example.com'],
        signUpEnabled: false,
        swaggerRequestsEnabled: false,
      })
    ).toThrow(/tracePropagationTargets/);
  });

  it('accepts an empty tracePropagationTargets array (boundary)', () => {
    expect(
      validateRuntimeConfig({ ...VALID_CONFIG, tracePropagationTargets: [] })
        .tracePropagationTargets
    ).toEqual([]);
  });

  it.each([
    [0, 0],
    [1, 1],
    [0.5, 0.5],
    ['' as const, ''],
  ])('accepts sentryTracesSampleRate %p (boundary)', (rate, expected) => {
    expect(validateRuntimeConfig({ ...VALID_CONFIG, sentryTracesSampleRate: rate })).toEqual({
      ...VALID_CONFIG,
      sentryTracesSampleRate: expected,
    });
  });

  it.each([[-0.1], [1.01], [2]])(
    'rejects sentryTracesSampleRate %p outside 0..1 (negative)',
    rate => {
      expect(() =>
        validateRuntimeConfig({ ...VALID_CONFIG, sentryTracesSampleRate: rate })
      ).toThrow(/sentryTracesSampleRate/);
    }
  );

  it('rejects a non-object value (boundary)', () => {
    expect(() => validateRuntimeConfig('not-an-object')).toThrow(/Invalid runtime config/);
  });

  it.each([['G-ABC123'], ['G_ABC-123'], ['']])(
    'accepts an analyticsId of %p (boundary, #550 pass 4 item H)',
    analyticsId => {
      expect(validateRuntimeConfig({ ...VALID_CONFIG, analyticsId }).analyticsId).toBe(analyticsId);
    }
  );

  it.each([['G-ABC 123'], ['G-ABC!123'], ['<script>']])(
    'rejects an analyticsId of %p, naming the field (negative, #550 pass 4 item H)',
    analyticsId => {
      expect(() => validateRuntimeConfig({ ...VALID_CONFIG, analyticsId })).toThrow(/analyticsId/);
    }
  );

  it('exposes the same shape through the exported zod schema', () => {
    expect(runtimeConfigSchema.safeParse(VALID_CONFIG).success).toBe(true);
  });
});
