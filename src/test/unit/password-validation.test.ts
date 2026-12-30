import { t } from 'i18next';

import { validatePassword } from '../../features/landing/components/auth-section/validations';

const tooShortPassword: string = 'Abc1234';

const tooLongPassword: string = `A1${'b'.repeat(63)}`;

const noNumbersPassword: string = 'PasswordOnly';

const noUppercasePassword: string = 'password1';

const noLowercasePassword: string = 'PASSWORD1';

const cyrillicPassword: string = 'Пароль123';

const cyrillicNoLowercase: string = 'ПАРОЛЬ123';

const onlyNumbers: string = '1234567890';

const onlyUppercase: string = 'ABCDEFGHIJ';

const correctPassword: string = 'ValidPassword123';
const shortestValidPassword: string = 'Abcdefg1';
const longestValidPassword: string = `A1${'b'.repeat(62)}`;

const passwordLengthError: string = t('sign_up.form.password_input.error_length');
const passwordNumbersError: string = t('sign_up.form.password_input.error_numbers');
const passwordUppercaseError: string = t('sign_up.form.password_input.error_uppercase');
const passwordLowercaseError: string = t('sign_up.form.password_input.error_lowercase');

describe('validatePassword', () => {
  it('should return true when password is valid', () => {
    expect(validatePassword(correctPassword)).toBe(true);
  });

  it('should return true for boundary valid lengths', () => {
    expect(validatePassword(shortestValidPassword)).toBe(true);
    expect(validatePassword(longestValidPassword)).toBe(true);
  });

  it('should return localized error message when password is empty', () => {
    expect(validatePassword('')).toBe(passwordLengthError);
  });

  it('should return localized error message when password is too short', () => {
    expect(validatePassword(tooShortPassword)).toBe(passwordLengthError);
  });

  it('should return localized error message when password is too long', () => {
    expect(validatePassword(tooLongPassword)).toBe(passwordLengthError);
  });

  it("should return localized error message when password doesn't contain numbers", () => {
    expect(validatePassword(noNumbersPassword)).toBe(passwordNumbersError);
  });

  it('should return a localized error when the password has no uppercase letter', () => {
    expect(validatePassword(noUppercasePassword)).toBe(passwordUppercaseError);
  });

  it('should return localized error message when password contains only numbers', () => {
    expect(validatePassword(onlyNumbers)).toBe(passwordUppercaseError);
  });

  it('should return localized error message when password contains only uppercase letters', () => {
    expect(validatePassword(onlyUppercase)).toBe(passwordNumbersError);
  });

  // #382 F4: length + digit + uppercase alone accepted PASSWORD1.
  it('should return a localized error when the password has no lowercase letter', () => {
    expect(validatePassword(noLowercasePassword)).toBe(passwordLowercaseError);
  });

  // user-service counts A-Z only, so a Cyrillic capital alone would be refused after the submit.
  it('asks for a Latin capital, as user-service does', () => {
    expect(validatePassword(cyrillicPassword)).toBe(passwordUppercaseError);
    expect(validatePassword(`Z${cyrillicPassword}`)).toBe(true);
    expect(validatePassword(`A${cyrillicPassword}`)).toBe(true);
  });

  it('accepts a lowercase letter of any alphabet', () => {
    expect(validatePassword('Aпароль1')).toBe(true);
    expect(validatePassword(`A${cyrillicNoLowercase}`)).toBe(passwordLowercaseError);
  });

  it('counts characters, not UTF-16 units, as user-service does', () => {
    expect(validatePassword('Aa1😀😀😀😀')).toBe(passwordLengthError);
    expect(validatePassword(`Aa1${'😀'.repeat(61)}`)).toBe(true);
    expect(validatePassword(`Aa1${'😀'.repeat(62)}`)).toBe(passwordLengthError);
  });
});
