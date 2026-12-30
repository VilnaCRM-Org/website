/**
 * `acceptedPrivacyVersion` came to user-service after the release that `USER_SERVICE_VERSION` pins,
 * and the sign-up form sends it. The mock adds the field to the pinned schema until a pin has it.
 * Then the server refuses to start, because the field is defined twice: delete this file.
 */
export const CONSENT_EXTENSION: string = `
  extend input createUserInput {
    acceptedPrivacyVersion: String
  }
`;
