import { t } from 'i18next';

const MAX_EMAIL_LENGTH = 255;

const EMAIL_PATTERN: RegExp =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export const isValidEmailFormat: (email: string) => boolean = (email: string): boolean =>
  email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);

const validateEmail: (email: string) => string | boolean = (email: string): string | boolean => {
  if (!isValidEmailFormat(email)) {
    if (!email.includes('@') || !email.includes('.')) {
      return t('sign_up.form.email_input.email_format_error');
    }
    return t('sign_up.form.email_input.invalid_message');
  }
  return true;
};

export default validateEmail;
