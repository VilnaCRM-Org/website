import { env } from '@/config/env';

import { buildSubmitHandler } from '../../features/landing/components/auth-section/auth-form/submit-handler';
import { buildPrivacyConsent } from '../../features/landing/helpers/privacyConsent';
import { RegisterItem } from '../../features/landing/types/authentication/form';

jest.mock('../../config/env', () => ({
  env: { NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_VERSION: '' },
}));

const VERSION = '2026-12-30';

const entries: RegisterItem = {
  FullName: 'Test Person',
  Email: 'Person@example.com',
  Password: 'Abcdefg1',
  ConfirmPassword: 'Abcdefg1',
  Privacy: true,
  Referral: '',
};

async function sentInput(version: string): Promise<unknown> {
  (
    env as { NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_VERSION: string }
  ).NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_VERSION = version;
  const mutate = jest.fn().mockResolvedValue({});
  const notif = {
    setNotificationType: jest.fn(),
    setIsNotificationOpen: jest.fn(),
    setErrorText: jest.fn(),
  };
  await buildSubmitHandler(mutate, notif, () => Promise.resolve(true))(entries);
  expect(mutate).toHaveBeenCalledTimes(1);
  return mutate.mock.calls[0][0].variables.input;
}

describe('consent to the privacy text', () => {
  const input = {
    email: 'person@example.com',
    initials: entries.FullName,
    password: entries.Password,
    clientMutationId: expect.any(String),
  };

  it('sends the version of the text with the sign-up', async () => {
    expect(await sentInput(VERSION)).toStrictEqual({ ...input, acceptedPrivacyVersion: VERSION });
  });

  // user-service refuses a field that it does not know, so an empty value must not travel.
  it('sends no field at all without a version', async () => {
    expect(await sentInput('')).toStrictEqual(input);
  });

  it('adds nothing for a version that is not set', () => {
    expect(buildPrivacyConsent(undefined)).toStrictEqual({});
  });
});
