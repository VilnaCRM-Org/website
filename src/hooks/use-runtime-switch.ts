import { useSyncExternalStore } from 'react';

import { readRuntimeConfig } from '@/config/runtime/source';

export type RuntimeSwitch = 'signUpEnabled' | 'swaggerRequestsEnabled';

function subscribe(): () => void {
  return () => undefined;
}

function readServerSwitch(): boolean {
  return false;
}

export function useRuntimeSwitch(name: RuntimeSwitch): boolean {
  return useSyncExternalStore(subscribe, () => readRuntimeConfig()[name], readServerSwitch);
}
