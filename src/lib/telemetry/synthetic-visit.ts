import type { RuntimeConfig } from '@/config/runtime/types';

const SYNTHETIC_VALUE = 'qa-agent';

const SYNTHETIC_COOKIE = `vilna_synthetic=${SYNTHETIC_VALUE}`;

export function isSyntheticVisit(): boolean {
  try {
    return document.cookie.split(';').some(cookie => cookie.trim() === SYNTHETIC_COOKIE);
  } catch {
    return false;
  }
}

export function configForVisit(config: RuntimeConfig, synthetic: boolean): RuntimeConfig {
  return synthetic ? { ...config, analyticsId: '' } : config;
}

export function sentryTagsForVisit(synthetic: boolean): Record<string, string> {
  return synthetic ? { synthetic: SYNTHETIC_VALUE } : {};
}
