import { useState } from 'react';

import { readRuntimeConfig } from '@/config/runtime/source';
import { FLAGS } from '@/lib/flags/flag-names';
import { isFlagOn } from '@/lib/flags/flags';

interface SignUpGate {
  readonly isChecking: boolean;
  readonly maySignUp: () => Promise<boolean>;
}

export default function useSignUpGate(): SignUpGate {
  const [isChecking, setIsChecking] = useState(false);

  const maySignUp = async (): Promise<boolean> => {
    const { flagsUrl } = readRuntimeConfig();
    if (!flagsUrl) {
      return true;
    }
    setIsChecking(true);
    const isOn = await isFlagOn(flagsUrl, FLAGS.signUpBackend);
    setIsChecking(false);
    return isOn;
  };

  return { isChecking, maySignUp };
}
