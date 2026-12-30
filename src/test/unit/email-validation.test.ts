import { t } from 'i18next';

import { validateEmail } from '@landing/auth-section/validations';
import { isValidEmailFormat } from '@landing/auth-section/validations/email';

const emailStepError: string = t('sign_up.form.email_input.email_format_error');
const emailInvalidError: string = t('sign_up.form.email_input.invalid_message');
const invalidTestEmailWithoutDot: string = 'test@example';
const invalidTestEmailWithDot: string = 'test@example.';
const correctEmail: string = 'valid.user@example.com';

describe('Email Tests', () => {
  describe('isValidEmailFormat', () => {
    it('should return true for valid email formats', () => {
      expect(isValidEmailFormat(`${correctEmail}`)).toBe(true);
      expect(isValidEmailFormat('user.name@example.com')).toBe(true);
      expect(isValidEmailFormat('user123@example.co.uk')).toBe(true);
      expect(isValidEmailFormat('user@example-domain.com')).toBe(true);
    });

    it('should return false for invalid email formats', () => {
      expect(isValidEmailFormat(invalidTestEmailWithoutDot)).toBe(false);
      expect(isValidEmailFormat(invalidTestEmailWithDot)).toBe(false);
      expect(isValidEmailFormat('user@.com')).toBe(false);
      expect(isValidEmailFormat('user@domain')).toBe(false);
      expect(isValidEmailFormat('@example-domain.com')).toBe(false);
      expect(isValidEmailFormat('prefix user@example.com')).toBe(false);
      expect(isValidEmailFormat('user@example.com suffix')).toBe(false);
    });
  });

  // The rules of NormalizedEmail in user-service.
  describe('addresses that user-service refuses', () => {
    const label = (length: number): string => 'a'.repeat(length);

    it.each([
      ['a Cyrillic local part', 'пошта@example.com'],
      ['a Cyrillic domain', 'user@пошта.укр'],
      ['two at signs', 'user@one@example.com'],
      ['an empty label', 'user@example..com'],
      ['a label that starts with a hyphen', 'user@-example.com'],
      ['a label that ends with a hyphen', 'user@example-.com'],
      ['a last label that ends with a hyphen', 'user@example.com-'],
      ['a quoted local part', '"user"@example.com'],
      ['a label of 64 characters', `user@${label(64)}.com`],
      ['a last label of 64 characters', `user@example.${label(64)}`],
      ['256 characters', `${label(244)}@example.com`],
    ])('refuses %s', (_name: string, email: string) => {
      expect(validateEmail(email)).toBe(emailInvalidError);
    });

    it.each([
      ['every symbol of a local part', "a.!#$%&'*+/=?^_`{|}~-b@example.com"],
      ['capitals', 'User@Example.COM'],
      ['a label of one character', 'user@a.b'],
      ['labels of 63 characters', `user@${label(63)}.${label(63)}`],
      ['255 characters', `${label(243)}@example.com`],
    ])('accepts %s', (_name: string, email: string) => {
      expect(validateEmail(email)).toBe(true);
    });
  });

  describe('validateEmail', () => {
    it('should return localized error message when email is an empty string', () => {
      expect(validateEmail('')).toBe(emailStepError);
    });

    it('should return true when email is valid', () => {
      expect(validateEmail(correctEmail)).toBe(true);
      expect(validateEmail('user.name@example.com')).toBe(true);
      expect(validateEmail('user123@example.co.uk')).toBe(true);
      expect(validateEmail('user@example-domain.com')).toBe(true);
    });

    it("should return localized error message when email does not contain '@' or '.'", () => {
      expect(validateEmail(invalidTestEmailWithoutDot)).toBe(emailStepError);
      expect(validateEmail('test.example')).toBe(emailStepError);
    });

    it("should return localized error message when email does not contain '@' and '.'", () => {
      expect(validateEmail(invalidTestEmailWithDot)).toBe(emailInvalidError);
      expect(validateEmail('example@.com')).toBe(emailInvalidError);
      expect(validateEmail('@domain.com')).toBe(emailInvalidError);
      expect(validateEmail('example@domain.')).toBe(emailInvalidError);
      expect(validateEmail('user@example.com suffix')).toBe(emailInvalidError);
    });
  });
});
