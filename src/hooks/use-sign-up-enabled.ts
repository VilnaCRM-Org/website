import { useSyncExternalStore } from 'react';

import { readRuntimeConfig } from '@/config/runtime/source';

function subscribe(): () => void {
  return () => undefined;
}

function readSignUpEnabled(): boolean {
  return readRuntimeConfig().signUpEnabled;
}

function readServerSignUpEnabled(): boolean {
  return false;
}

export function useSignUpEnabled(): boolean {
  return useSyncExternalStore(subscribe, readSignUpEnabled, readServerSignUpEnabled);
}
