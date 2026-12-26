import { connectFlags, loadFlagClient } from './connect';
import type { FlagName } from './types';
import { withTimeLimit } from './with-time-limit';

export const ANSWER_LIMIT_MS = 5000;

const ignoreFailedPreload = (): void => undefined;

export function startFlags(flagsUrl: string): void {
  if (flagsUrl) {
    loadFlagClient().catch(ignoreFailedPreload);
  }
}

export async function isFlagOn(flagsUrl: string, name: FlagName): Promise<boolean> {
  if (!flagsUrl) {
    return false;
  }
  try {
    const isOn = await withTimeLimit(connectFlags(flagsUrl), ANSWER_LIMIT_MS);
    return isOn(name);
  } catch {
    return false;
  }
}
