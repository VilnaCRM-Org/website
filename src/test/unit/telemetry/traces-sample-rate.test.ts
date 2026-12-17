import {
  DEVELOPMENT_TRACES_SAMPLE_RATE,
  PRODUCTION_TRACES_SAMPLE_RATE,
  resolveTracesSampleRate,
} from '@/lib/telemetry/traces-sample-rate';

/**
 * Permission / auth — Not applicable: build-time config, no user or role state.
 * Loading / retry — Not applicable: synchronous parse at module load.
 *
 * The `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`-parsing coverage that used to live here
 * moved with the field itself to the S19.1 runtime config
 * (`src/test/unit/config/runtime/schema.test.ts`, docs/runtime-config.md); this file
 * now covers only the pure resolver.
 */
describe('resolveTracesSampleRate', () => {
  it('uses a configured rate in every environment', () => {
    expect(resolveTracesSampleRate(0.05, 'production')).toBe(0.05);
    expect(resolveTracesSampleRate(0.5, 'development')).toBe(0.5);
  });

  it('falls back to the production default of at most 0.2 when unset', () => {
    expect(resolveTracesSampleRate('', 'production')).toBe(PRODUCTION_TRACES_SAMPLE_RATE);
    expect(PRODUCTION_TRACES_SAMPLE_RATE).toBe(0.1);
    expect(PRODUCTION_TRACES_SAMPLE_RATE).toBeLessThanOrEqual(0.2);
  });

  it('traces every page load in development when unset', () => {
    expect(resolveTracesSampleRate('', 'development')).toBe(DEVELOPMENT_TRACES_SAMPLE_RATE);
    expect(DEVELOPMENT_TRACES_SAMPLE_RATE).toBe(1);
  });

  it('keeps an explicit 0, which switches tracing off, instead of the default', () => {
    expect(resolveTracesSampleRate(0, 'production')).toBe(0);
    expect(resolveTracesSampleRate(1, 'production')).toBe(1);
  });
});
