import type { Provider } from '@openfeature/web-sdk';

import { readSessionKey } from './session-key';
import type { FlagReader } from './types';

export const REQUEST_TIMEOUT_MS = 3000;

const fetchWithoutCredentials: typeof fetch = (input, init) =>
  fetch(input, { ...init, credentials: 'omit' });

interface FlagClient {
  readonly OpenFeature: typeof import('@openfeature/web-sdk').OpenFeature;
  readonly OFREPWebProvider: typeof import('@openfeature/ofrep-web-provider').OFREPWebProvider;
}

export async function loadFlagClient(): Promise<FlagClient> {
  const [{ OpenFeature }, { OFREPWebProvider }] = await Promise.all([
    import('@openfeature/web-sdk'),
    import('@openfeature/ofrep-web-provider'),
  ]);
  return { OpenFeature, OFREPWebProvider };
}

export async function connectFlags(flagsUrl: string): Promise<FlagReader> {
  const { OpenFeature, OFREPWebProvider } = await loadFlagClient();
  const provider = new OFREPWebProvider({
    baseUrl: flagsUrl.replace(/\/+$/, ''),
    pollInterval: 0,
    changeDetection: 'none',
    cacheMode: 'disabled',
    timeoutMs: REQUEST_TIMEOUT_MS,
    fetchImplementation: fetchWithoutCredentials,
  }) as Provider;
  await OpenFeature.setProviderAndWait(provider, { targetingKey: readSessionKey() });
  const client = OpenFeature.getClient();
  return name => client.getBooleanValue(name, false);
}
