import { RUNTIME_CONFIG_ELEMENT_ID } from './constants';
import { NEUTRAL_RUNTIME_CONFIG } from './defaults';
import type { RuntimeConfig } from './types';

function readEmbeddedJson(): unknown {
  if (typeof document === 'undefined') {
    return undefined;
  }
  const element = document.getElementById(RUNTIME_CONFIG_ELEMENT_ID);
  if (!element?.textContent) {
    return undefined;
  }
  try {
    return JSON.parse(element.textContent);
  } catch {
    return undefined;
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string');
}

type OptionalSetting = 'signUpEnabled' | 'swaggerRequestsEnabled' | 'flagsUrl';
type RequiredRuntimeConfig = Omit<RuntimeConfig, OptionalSetting>;

function isRuntimeConfigShape(value: unknown): value is RequiredRuntimeConfig {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.graphqlApiUrl === 'string' &&
    typeof candidate.sentryDsn === 'string' &&
    (candidate.sentryTracesSampleRate === '' ||
      typeof candidate.sentryTracesSampleRate === 'number') &&
    typeof candidate.analyticsId === 'string' &&
    isStringArray(candidate.tracePropagationTargets)
  );
}

export function readRuntimeConfig(): RuntimeConfig {
  const parsed = readEmbeddedJson();
  if (!isRuntimeConfigShape(parsed)) {
    return NEUTRAL_RUNTIME_CONFIG;
  }
  const { signUpEnabled, swaggerRequestsEnabled, flagsUrl } = parsed as Partial<
    Record<OptionalSetting, unknown>
  >;
  return {
    ...parsed,
    signUpEnabled: signUpEnabled === true,
    swaggerRequestsEnabled: swaggerRequestsEnabled === true,
    flagsUrl: typeof flagsUrl === 'string' ? flagsUrl : '',
  };
}
