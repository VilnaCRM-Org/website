export interface RuntimeConfigCandidate {
  graphqlApiUrl: string;
  sentryDsn: string;
  sentryTracesSampleRate: number | string;
  analyticsId: string;
  tracePropagationTargets: string[];
}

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

export function buildRuntimeConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>
): RuntimeConfigCandidate {
  return {
    graphqlApiUrl: env.RUNTIME_GRAPHQL_API_URL ?? '',
    sentryDsn: (env.RUNTIME_SENTRY_DSN ?? '').trim(),
    sentryTracesSampleRate: numberOrEmpty(env.RUNTIME_SENTRY_TRACES_SAMPLE_RATE),
    analyticsId: (env.RUNTIME_ANALYTICS_ID ?? '').trim(),
    tracePropagationTargets: splitTargets(env.RUNTIME_TRACE_PROPAGATION_TARGETS ?? ''),
  };
}
