import { connectFlags } from './connect';
import type { FlagName, FlagReader } from './types';
import { withTimeLimit } from './with-time-limit';

export const START_LIMIT_MS = 5000;

const NO_FLAG_IS_ON: FlagReader = () => false;

let connection: Promise<FlagReader> | undefined;

function forgetConnection(): FlagReader {
  connection = undefined;
  return NO_FLAG_IS_ON;
}

function connect(flagsUrl: string): Promise<FlagReader> {
  connection ??= withTimeLimit(connectFlags(flagsUrl), START_LIMIT_MS).catch(forgetConnection);
  return connection;
}

export function startFlags(flagsUrl: string): void {
  if (flagsUrl) {
    connect(flagsUrl);
  }
}

export async function isFlagOn(flagsUrl: string, name: FlagName): Promise<boolean> {
  if (!flagsUrl) {
    return false;
  }
  const isOn = await connect(flagsUrl);
  if (isOn(name)) {
    return true;
  }
  forgetConnection();
  return false;
}
