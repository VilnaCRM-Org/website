export interface RuntimeConfig {
  readonly graphqlApiUrl: string;
  readonly sentryDsn: string;
  readonly sentryTracesSampleRate: number | '';
  readonly analyticsId: string;
  readonly tracePropagationTargets: readonly string[];
  readonly signUpEnabled: boolean;
  readonly swaggerRequestsEnabled: boolean;
  readonly flagsUrl: string;
}
