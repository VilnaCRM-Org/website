import type { RuntimeConfig } from './types';

const LESS_THAN = /</g;

export function serializeRuntimeConfig(config: RuntimeConfig): string {
  return JSON.stringify(config).replace(LESS_THAN, '\\u003C');
}
