import { z } from 'zod';

z.config({ jitless: true });

const clientEnvSchema = z.object({
  NEXT_PUBLIC_MAIN_LANGUAGE: z.string().trim().min(1),
  NEXT_PUBLIC_FALLBACK_LANGUAGE: z.string().trim().min(1),

  NEXT_PUBLIC_VILNACRM_GMAIL: z.email(),
  NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL: z.url(),
  NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_VERSION: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{0,64}$/)
    .default(''),
  NEXT_PUBLIC_VILNACRM_USE_POLICY_URL: z.url(),
});

export type ClientEnv = z.infer<typeof clientEnvSchema>;

const parsed = clientEnvSchema.safeParse({
  NEXT_PUBLIC_MAIN_LANGUAGE: process.env.NEXT_PUBLIC_MAIN_LANGUAGE,
  NEXT_PUBLIC_FALLBACK_LANGUAGE: process.env.NEXT_PUBLIC_FALLBACK_LANGUAGE,
  NEXT_PUBLIC_VILNACRM_GMAIL: process.env.NEXT_PUBLIC_VILNACRM_GMAIL,
  NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL: process.env.NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL,
  NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_VERSION:
    process.env.NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_VERSION,
  NEXT_PUBLIC_VILNACRM_USE_POLICY_URL: process.env.NEXT_PUBLIC_VILNACRM_USE_POLICY_URL,
});

if (!parsed.success) {
  const details = parsed.error.issues
    .map(issue => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(
    `Invalid environment configuration. Fix the offending variables in .env / .env.production:\n${details}`
  );
}

export const env: ClientEnv = parsed.data;

export function isProductionBuild(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function getNodeEnv(): string | undefined {
  return process.env.NODE_ENV;
}

export function getRuntimeEnv(): NodeJS.ProcessEnv {
  return process.env;
}
