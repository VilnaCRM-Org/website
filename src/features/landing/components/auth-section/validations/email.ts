import { t } from 'i18next';

const MAX_EMAIL_LENGTH = 255;

const LOCAL_PATTERN: RegExp = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;
const LABEL_PATTERN: RegExp = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

const isDomain: (domain: string) => boolean = (domain: string): boolean => {
  const labels: string[] = domain.split('.');
  return labels.length > 1 && labels.every(label => LABEL_PATTERN.test(label));
};

export const isValidEmailFormat: (email: string) => boolean = (email: string): boolean => {
  const at: number = email.indexOf('@');
  return (
    email.length <= MAX_EMAIL_LENGTH &&
    LOCAL_PATTERN.test(email.slice(0, Math.max(at, 0))) &&
    isDomain(email.slice(at + 1))
  );
};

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
