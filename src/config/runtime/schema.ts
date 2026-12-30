import { z } from 'zod';

import type { RuntimeConfig } from './types';

z.config({ jitless: true });

const ENCRYPTED_OR_LOOPBACK =
  /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$))/i;

function isEncryptedOrLoopback(value: string): boolean {
  return ENCRYPTED_OR_LOOPBACK.test(value);
}

const CLEARTEXT_ENDPOINT_MESSAGE =
  'must use https:// — cleartext http:// is accepted only for loopback hosts, ' +
  'because the browser sends user data or trace headers to this endpoint';

const credentialEndpoint: () => z.ZodType<string> = () =>
  z.url().refine(isEncryptedOrLoopback, { message: CLEARTEXT_ENDPOINT_MESSAGE });

const optionalEndpoint: () => z.ZodType<string> = () =>
  z.union([z.literal(''), credentialEndpoint()]);

const sampleRate: () => z.ZodType<number | ''> = () =>
  z.union([z.literal(''), z.number().min(0).max(1)]);

const ANALYTICS_ID_PATTERN = /^[A-Za-z0-9_-]*$/;

export const runtimeConfigSchema = z.object({
  graphqlApiUrl: credentialEndpoint(),
  sentryDsn: z.string(),
  sentryTracesSampleRate: sampleRate(),
  analyticsId: z.string().regex(ANALYTICS_ID_PATTERN, {
    message: 'must contain only letters, digits, "_" or "-"',
  }),
  tracePropagationTargets: z.array(credentialEndpoint()),
  signUpEnabled: z.boolean(),
  swaggerRequestsEnabled: z.boolean(),
  flagsUrl: optionalEndpoint(),
});

export function validateRuntimeConfig(value: unknown): RuntimeConfig {
  const result = runtimeConfigSchema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues
      .map(issue => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid runtime config:\n${details}`);
  }
  return result.data;
}
