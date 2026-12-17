import { NEUTRAL_RUNTIME_CONFIG } from './defaults';
import { buildRuntimeConfigFromEnv } from './from-env';
import { validateRuntimeConfig } from './schema';
import type { RuntimeConfig } from './types';

const DEVELOPMENT_NODE_ENV = 'development';

export function resolveDocumentRuntimeConfig(
  nodeEnv: string | undefined,
  env: Readonly<Record<string, string | undefined>>
): RuntimeConfig {
  if (nodeEnv !== DEVELOPMENT_NODE_ENV) {
    return NEUTRAL_RUNTIME_CONFIG;
  }
  try {
    return validateRuntimeConfig(buildRuntimeConfigFromEnv(env));
  } catch {
    return NEUTRAL_RUNTIME_CONFIG;
  }
}
