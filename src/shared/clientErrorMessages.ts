import { t } from 'i18next';

export type ClientErrorKeys = {
  readonly NETWORK: 'network';
  readonly UNAUTHORIZED: 'unauthorized';
  readonly DENIED: 'denied';
  readonly UNEXPECTED: 'unexpected';
  readonly WENT_WRONG: 'went_wrong';
  readonly SERVER_ERROR: 'server_error';
  readonly UNAVAILABLE: 'unavailable';
  readonly TOO_MANY_REQUESTS: 'too_many_requests';
  readonly EMAIL_TAKEN: 'email_taken';
  readonly INVALID_INPUT: 'invalid_input';
  readonly PRIVACY_OUTDATED: 'privacy_outdated';
  readonly DAILY_LIMIT: 'daily_limit';
  readonly RECIPIENT_LIMIT: 'recipient_limit';
  readonly CLIENT_LIMIT: 'client_limit';
};
export const CLIENT_ERROR_KEYS: ClientErrorKeys = {
  NETWORK: 'network',
  UNAUTHORIZED: 'unauthorized',
  DENIED: 'denied',
  UNEXPECTED: 'unexpected',
  WENT_WRONG: 'went_wrong',
  SERVER_ERROR: 'server_error',
  UNAVAILABLE: 'unavailable',
  TOO_MANY_REQUESTS: 'too_many_requests',
  EMAIL_TAKEN: 'email_taken',
  INVALID_INPUT: 'invalid_input',
  PRIVACY_OUTDATED: 'privacy_outdated',
  DAILY_LIMIT: 'daily_limit',
  RECIPIENT_LIMIT: 'recipient_limit',
  CLIENT_LIMIT: 'client_limit',
} as const;

export type ClientErrorKey = (typeof CLIENT_ERROR_KEYS)[keyof typeof CLIENT_ERROR_KEYS];

export type ClientErrorMessages = Record<ClientErrorKey, string>;
export type GetClientsErrorMessages = () => ClientErrorMessages;

export const getClientErrorMessages: GetClientsErrorMessages = () => ({
  [CLIENT_ERROR_KEYS.UNAUTHORIZED]: t(
    'failure_responses.authentication_errors.unauthorized_access'
  ),
  [CLIENT_ERROR_KEYS.DENIED]: t('failure_responses.authentication_errors.access_denied'),
  [CLIENT_ERROR_KEYS.WENT_WRONG]: t('failure_responses.client_errors.something_went_wrong'),
  [CLIENT_ERROR_KEYS.UNEXPECTED]: t('failure_responses.client_errors.unexpected_error'),
  [CLIENT_ERROR_KEYS.NETWORK]: t('failure_responses.network_errors.network_error'),
  [CLIENT_ERROR_KEYS.SERVER_ERROR]: t('failure_responses.server_errors.server_error'),
  [CLIENT_ERROR_KEYS.UNAVAILABLE]: t('failure_responses.server_errors.service_unavailable'),
  [CLIENT_ERROR_KEYS.TOO_MANY_REQUESTS]: t('failure_responses.client_errors.too_many_requests'),
  [CLIENT_ERROR_KEYS.EMAIL_TAKEN]: t('failure_responses.client_errors.email_already_registered'),
  [CLIENT_ERROR_KEYS.INVALID_INPUT]: t('failure_responses.client_errors.invalid_input'),
  [CLIENT_ERROR_KEYS.PRIVACY_OUTDATED]: t('failure_responses.client_errors.privacy_outdated'),
  [CLIENT_ERROR_KEYS.DAILY_LIMIT]: t('failure_responses.client_errors.sign_up_daily_limit'),
  [CLIENT_ERROR_KEYS.RECIPIENT_LIMIT]: t('failure_responses.client_errors.sign_up_recipient_limit'),
  [CLIENT_ERROR_KEYS.CLIENT_LIMIT]: t('failure_responses.client_errors.sign_up_client_limit'),
});
