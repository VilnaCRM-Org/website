import { buildPrivacyConsent } from '../../../../src/features/landing/helpers/privacyConsent';

describe('integration: consent to the privacy text', () => {
  it('sends the version of the text that the page shows', () => {
    expect(buildPrivacyConsent('2026-12-30')).toStrictEqual({
      acceptedPrivacyVersion: '2026-12-30',
    });
  });

  it('sends no field while there is no version', () => {
    expect(buildPrivacyConsent('')).toStrictEqual({});
  });
});
