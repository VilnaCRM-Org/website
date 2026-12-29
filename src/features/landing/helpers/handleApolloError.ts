import { CombinedGraphQLErrors } from '@apollo/client';
import { GraphQLFormattedError } from 'graphql';

import {
  ClientErrorMessages,
  getClientErrorMessages,
  CLIENT_ERROR_KEYS,
} from '@/shared/clientErrorMessages';
import HTTPStatusCodes from '@/shared/httpStatusCodes';

import { getErrorStatus } from './graphQLErrorExtensions';
import { getKeyByBody, getKeyByCode } from './signUpErrorCodes';

export type ServerErrorShape = { statusCode?: number; message?: string };

export function isServerError(error: unknown): error is ServerErrorShape {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const { statusCode, message } = error as { statusCode?: unknown; message?: unknown };

  return (
    (statusCode === undefined || typeof statusCode === 'number') &&
    (message === undefined || typeof message === 'string') &&
    (statusCode !== undefined || message !== undefined)
  );
}

export type HandleApolloErrorProps = { error: unknown };
export type HandleApolloErrorType = (props: HandleApolloErrorProps) => string;

type HandleNetworkErrorProps = ServerErrorShape | unknown;

type HandleNetworkErrorType = (props: HandleNetworkErrorProps) => string;

export const NETWORK_ERROR_PATTERNS: readonly string[] = Object.freeze([
  'failed to fetch',
  'network request failed',
  'fetch failed',
  'network error',
  'networkerror',
  'load failed',
  'request to',
] as const);

const TIMEOUT_ERROR_NAME = 'TimeoutError';

const STATUS_CODE_KEYS: ReadonlyMap<number | undefined, keyof ClientErrorMessages> = new Map([
  [HTTPStatusCodes.UNAUTHORIZED, CLIENT_ERROR_KEYS.UNAUTHORIZED],
  [HTTPStatusCodes.FORBIDDEN, CLIENT_ERROR_KEYS.DENIED],
  [HTTPStatusCodes.UNPROCESSABLE_ENTITY, CLIENT_ERROR_KEYS.INVALID_INPUT],
  [HTTPStatusCodes.TOO_MANY_REQUESTS, CLIENT_ERROR_KEYS.TOO_MANY_REQUESTS],
  [HTTPStatusCodes.BAD_GATEWAY, CLIENT_ERROR_KEYS.UNAVAILABLE],
  [HTTPStatusCodes.SERVICE_UNAVAILABLE, CLIENT_ERROR_KEYS.UNAVAILABLE],
  [HTTPStatusCodes.GATEWAY_TIMEOUT, CLIENT_ERROR_KEYS.UNAVAILABLE],
]);

function getMessageByStatusCode(
  statusCode: number | undefined,
  messages: ClientErrorMessages
): string | null {
  const isServerFailure = statusCode !== undefined && statusCode >= 500 && statusCode < 600;
  const key =
    STATUS_CODE_KEYS.get(statusCode) ??
    (isServerFailure ? CLIENT_ERROR_KEYS.SERVER_ERROR : undefined);
  return key === undefined ? null : messages[key];
}

function isNetworkErrorMessage(message: string): boolean {
  const lowered = message.toLowerCase();
  return NETWORK_ERROR_PATTERNS.some(pattern => lowered.includes(pattern));
}

export const handleNetworkError: HandleNetworkErrorType = (
  networkError: HandleNetworkErrorProps
): string => {
  const messages: ClientErrorMessages = getClientErrorMessages();

  if (!isServerError(networkError)) return messages[CLIENT_ERROR_KEYS.WENT_WRONG];

  const { statusCode, message } = networkError;
  const statusMessage = getMessageByStatusCode(statusCode, messages);
  const fallbackMessage =
    message && isNetworkErrorMessage(message)
      ? messages[CLIENT_ERROR_KEYS.NETWORK]
      : messages[CLIENT_ERROR_KEYS.WENT_WRONG];

  return statusMessage ?? fallbackMessage;
};

function handleGraphQLErrors(
  graphQLErrors: readonly GraphQLFormattedError[],
  messages: ClientErrorMessages
): string | null {
  const firstError = graphQLErrors[0];
  if (firstError === undefined) return null;

  const { extensions, message } = firstError;
  const codeKey = getKeyByCode(extensions);
  if (codeKey) return messages[codeKey];

  const statusMessage = getMessageByStatusCode(getErrorStatus(extensions), messages);
  const isUnauthorized =
    typeof message === 'string' && message.toUpperCase().includes('UNAUTHORIZED');

  const fallback = isUnauthorized
    ? messages[CLIENT_ERROR_KEYS.UNAUTHORIZED]
    : messages[CLIENT_ERROR_KEYS.WENT_WRONG];

  return statusMessage ?? fallback;
}

function getTransportErrorKey(name: unknown, message: unknown): keyof ClientErrorMessages {
  if (name === TIMEOUT_ERROR_NAME) return CLIENT_ERROR_KEYS.UNAVAILABLE;

  return typeof message === 'string' && isNetworkErrorMessage(message)
    ? CLIENT_ERROR_KEYS.NETWORK
    : CLIENT_ERROR_KEYS.UNEXPECTED;
}

function resolveErrorMessage(error: object, messages: ClientErrorMessages): string {
  const graphQLMessage = CombinedGraphQLErrors.is(error)
    ? handleGraphQLErrors(error.errors, messages)
    : null;
  if (graphQLMessage) return graphQLMessage;

  const { name, message, bodyText } = error as Partial<Error> & { bodyText?: unknown };
  const bodyKey = getKeyByBody(bodyText);
  if (bodyKey) return messages[bodyKey];

  return name !== TIMEOUT_ERROR_NAME && isServerError(error)
    ? handleNetworkError(error)
    : messages[getTransportErrorKey(name, message)];
}

export const handleApolloError: HandleApolloErrorType = ({
  error,
}: HandleApolloErrorProps): string => {
  const messages: ClientErrorMessages = getClientErrorMessages();

  if (!error || typeof error !== 'object') {
    return messages[CLIENT_ERROR_KEYS.UNEXPECTED];
  }

  return resolveErrorMessage(error, messages);
};
