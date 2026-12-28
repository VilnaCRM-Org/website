/**
 * Integration: Sentry trace sample rate, from the runtime config schema
 * through to the resolved rate `pages/_app.tsx` passes to `Sentry.init`.
 *
 * Since S19.1 (docs/runtime-config.md) the configured rate is runtime config
 * (`RUNTIME_SENTRY_TRACES_SAMPLE_RATE`, validated by
 * `@/config/runtime/schema`), not a build-time `NEXT_PUBLIC_*` variable read
 * through `@/config/env` — that schema no longer declares this field at all.
 */
import { validateRuntimeConfig } from '@/config/runtime/schema';
import type { RuntimeConfig } from '@/config/runtime/types';
import {
  DEVELOPMENT_TRACES_SAMPLE_RATE,
  PRODUCTION_TRACES_SAMPLE_RATE,
  resolveTracesSampleRate,
} from '@/lib/telemetry/traces-sample-rate';

const BASE_CONFIG: Omit<RuntimeConfig, 'sentryTracesSampleRate'> = {
  graphqlApiUrl: 'https://graphql.integration.test/graphql',
  sentryDsn: '',
  analyticsId: '',
  tracePropagationTargets: [],
  signUpEnabled: false,
  swaggerRequestsEnabled: false,
  flagsUrl: '',
};

function resolveFromRuntimeValue(sentryTracesSampleRate: number | '', environment: string): number {
  const validated = validateRuntimeConfig({ ...BASE_CONFIG, sentryTracesSampleRate });
  return resolveTracesSampleRate(validated.sentryTracesSampleRate, environment);
}

describe('integration: Sentry trace sample rate from the runtime config', () => {
  it('uses the configured rate in production and development alike', () => {
    expect(resolveFromRuntimeValue(0.05, 'production')).toBe(0.05);
    expect(resolveFromRuntimeValue(0.5, 'development')).toBe(0.5);
  });

  it('falls back to the per-environment default when the value is empty', () => {
    expect(resolveFromRuntimeValue('', 'production')).toBe(PRODUCTION_TRACES_SAMPLE_RATE);
    expect(resolveFromRuntimeValue('', 'development')).toBe(DEVELOPMENT_TRACES_SAMPLE_RATE);
    expect(PRODUCTION_TRACES_SAMPLE_RATE).toBeLessThanOrEqual(0.2);
  });

  it('rejects a rate outside 0..1 at validation, so the init step fails instead of shipping it', () => {
    expect(() => resolveFromRuntimeValue(2, 'production')).toThrow(/sentryTracesSampleRate/);
  });
});
