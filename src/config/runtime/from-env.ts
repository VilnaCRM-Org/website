export interface RuntimeConfigCandidate {
  graphqlApiUrl: string;
  sentryDsn: string;
  sentryTracesSampleRate: number | string;
  analyticsId: string;
  tracePropagationTargets: string[];
  signUpEnabled: boolean;
  swaggerRequestsEnabled: boolean;
  flagsUrl: string;
}

export const RUNTIME_ENV_VAR_NAMES: Readonly<Record<keyof RuntimeConfigCandidate, string>> = {
  graphqlApiUrl: 'RUNTIME_GRAPHQL_API_URL',
  sentryDsn: 'RUNTIME_SENTRY_DSN',
  sentryTracesSampleRate: 'RUNTIME_SENTRY_TRACES_SAMPLE_RATE',
  analyticsId: 'RUNTIME_ANALYTICS_ID',
  tracePropagationTargets: 'RUNTIME_TRACE_PROPAGATION_TARGETS',
  signUpEnabled: 'RUNTIME_SIGN_UP_ENABLED',
  swaggerRequestsEnabled: 'RUNTIME_SWAGGER_REQUESTS_ENABLED',
  flagsUrl: 'RUNTIME_FLAGS_URL',
};

function splitTargets(raw: string): string[] {
  return raw
    .split(',')
    .map(value => value.trim())
    .filter(value => value.length > 0);
}

function numberOrEmpty(raw: string | undefined): number | string {
  if (raw === undefined || raw.trim() === '') {
    return '';
  }
  const parsed = Number(raw);
  return Number.isNaN(parsed) ? raw : parsed;
}

function isEnabled(raw: string | undefined): boolean {
  return (raw ?? '').trim().toLowerCase() === 'true';
}

export function buildRuntimeConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>
): RuntimeConfigCandidate {
  return {
    graphqlApiUrl: env[RUNTIME_ENV_VAR_NAMES.graphqlApiUrl] ?? '',
    sentryDsn: (env[RUNTIME_ENV_VAR_NAMES.sentryDsn] ?? '').trim(),
    sentryTracesSampleRate: numberOrEmpty(env[RUNTIME_ENV_VAR_NAMES.sentryTracesSampleRate]),
    analyticsId: (env[RUNTIME_ENV_VAR_NAMES.analyticsId] ?? '').trim(),
    tracePropagationTargets: splitTargets(env[RUNTIME_ENV_VAR_NAMES.tracePropagationTargets] ?? ''),
    signUpEnabled: isEnabled(env[RUNTIME_ENV_VAR_NAMES.signUpEnabled]),
    swaggerRequestsEnabled: isEnabled(env[RUNTIME_ENV_VAR_NAMES.swaggerRequestsEnabled]),
    flagsUrl: (env[RUNTIME_ENV_VAR_NAMES.flagsUrl] ?? '').trim(),
  };
}
