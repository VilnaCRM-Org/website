/**
 * Integration coverage for the typed config layer (`src/config/env.ts`, #328).
 *
 * `env.ts` validates `process.env` once at module load. These tests re-import it
 * in isolation to exercise both the happy path (the validated, typed object the
 * app consumes) and the fail-fast path — a missing or malformed required
 * variable must throw a descriptive error, which is what makes `next build`
 * fail loudly instead of shipping a silent production no-op.
 *
 * Since S19.1 (docs/runtime-config.md) the GraphQL/API endpoints and the
 * https-or-loopback transport rule moved to `@/config/runtime/schema`
 * (`validateRuntimeConfig`), covered by
 * `tests/integration/coverage/config/runtime-schema.integration.test.ts`.
 * `env.ts` itself now declares only locale and contact/policy-link fields.
 */
describe('config/env (integration)', () => {
  const originalMainLanguage: string | undefined = process.env.NEXT_PUBLIC_MAIN_LANGUAGE;
  const originalPrivacyPolicyUrl: string | undefined =
    process.env.NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL;

  beforeEach(() => {
    jest.resetModules();
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_MAIN_LANGUAGE = originalMainLanguage;
    process.env.NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL = originalPrivacyPolicyUrl;
  });

  it('exposes the validated, typed environment', async () => {
    const { env } = await import('@/config/env');

    expect(env.NEXT_PUBLIC_MAIN_LANGUAGE).toBe(process.env.NEXT_PUBLIC_MAIN_LANGUAGE);
    expect(env.NEXT_PUBLIC_VILNACRM_GMAIL).toBe(process.env.NEXT_PUBLIC_VILNACRM_GMAIL);
    expect(env.NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL).toBe(
      process.env.NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL
    );
  });

  it('throws a descriptive error listing a missing required variable', async () => {
    delete process.env.NEXT_PUBLIC_MAIN_LANGUAGE;

    await expect(import('@/config/env')).rejects.toThrow(/Invalid environment configuration/);
    await expect(import('@/config/env')).rejects.toThrow(/NEXT_PUBLIC_MAIN_LANGUAGE/);
  });

  it('rejects a malformed URL variable', async () => {
    process.env.NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL = 'not-a-url';

    await expect(import('@/config/env')).rejects.toThrow(/NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL/);
  });

  it('exposes isProductionBuild derived from NODE_ENV', async () => {
    const { isProductionBuild } = await import('@/config/env');

    expect(isProductionBuild()).toBe(process.env.NODE_ENV === 'production');
  });

  it('exposes getNodeEnv reading NODE_ENV (#550 pass 4 item A)', async () => {
    const { getNodeEnv } = await import('@/config/env');

    expect(getNodeEnv()).toBe(process.env.NODE_ENV);
  });

  it('exposes getRuntimeEnv reading the live process.env (#550 pass 4 item A)', async () => {
    const { getRuntimeEnv } = await import('@/config/env');

    expect(getRuntimeEnv()).toBe(process.env);
  });
});
