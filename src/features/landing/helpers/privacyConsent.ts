import { SignUpInput } from '../api/service/types';

export type PrivacyConsent = Pick<SignUpInput, 'acceptedPrivacyVersion'>;

export function buildPrivacyConsent(version: string | undefined): PrivacyConsent {
  return version ? { acceptedPrivacyVersion: version } : {};
}
