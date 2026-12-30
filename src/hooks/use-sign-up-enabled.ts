import { useRuntimeSwitch } from './use-runtime-switch';

export function useSignUpEnabled(): boolean {
  return useRuntimeSwitch('signUpEnabled');
}
