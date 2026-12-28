import type { RuntimeConfig } from './types';

export const NEUTRAL_RUNTIME_CONFIG: RuntimeConfig = {
  graphqlApiUrl: 'http://runtime-config-not-rendered.invalid/graphql',
  sentryDsn: '',
  sentryTracesSampleRate: '',
  analyticsId: '',
  tracePropagationTargets: [],
  signUpEnabled: false,
  swaggerRequestsEnabled: false,
  flagsUrl: '',
};
