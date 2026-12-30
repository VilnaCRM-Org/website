import * as apolloClient from '@apollo/client';
import { GraphQLFormattedError } from 'graphql';

import {
  CLIENT_ERROR_KEYS,
  ClientErrorMessages,
  getClientErrorMessages,
} from '@/shared/clientErrorMessages';
import HTTPStatusCodes from '@/shared/httpStatusCodes';

import {
  handleApolloError,
  HandleApolloErrorProps,
  handleNetworkError,
  isServerError,
  ServerErrorShape,
} from '../../features/landing/helpers/handleApolloError';
import { networkMessage } from '../testing-library/fixtures/errors';

interface MockCombinedGraphQLErrors {
  readonly errors: GraphQLFormattedError[];
  readonly brand: 'CombinedGraphQLErrors';
}

function createMockCombinedGraphQLErrors(
  errors: GraphQLFormattedError[]
): MockCombinedGraphQLErrors {
  return {
    errors,
    brand: 'CombinedGraphQLErrors',
  };
}

const EMAIL_TAKEN = 'EMAIL_ALREADY_REGISTERED';

type StatusCode = Pick<ServerErrorShape, 'statusCode'>;

describe('Error Handling', () => {
  describe('isServerError', () => {
    it.each([
      ['undefined', undefined],
      ['null', null],
      ['a string', networkMessage],
      ['a number', HTTPStatusCodes.INTERNAL_SERVER_ERROR],
      ['an empty object', {}],
    ])('rejects %s without throwing', (_label: string, value: unknown) => {
      expect(isServerError(value)).toBe(false);
    });

    it('accepts an error that carries only a message', () => {
      expect(isServerError({ message: networkMessage })).toBe(true);
    });

    it('accepts an error that carries only a status code', () => {
      expect(isServerError({ statusCode: HTTPStatusCodes.INTERNAL_SERVER_ERROR })).toBe(true);
    });

    it('rejects a status code that is not a number', () => {
      expect(isServerError({ statusCode: '503' })).toBe(false);
    });

    it('rejects a message that is not a string', () => {
      expect(isServerError({ message: 42 })).toBe(false);
    });

    // One well-typed property does not vouch for the other: both must hold.
    it('rejects a numeric status code paired with a non-string message', () => {
      const error: unknown = { statusCode: HTTPStatusCodes.INTERNAL_SERVER_ERROR, message: 42 };
      expect(isServerError(error)).toBe(false);
    });

    it('rejects a string message paired with a non-numeric status code', () => {
      const error: unknown = { statusCode: '503', message: networkMessage };
      expect(isServerError(error)).toBe(false);
    });
  });

  describe('handleNetworkError', () => {
    let messages: ClientErrorMessages;

    beforeEach(() => {
      jest.clearAllMocks();
      messages = getClientErrorMessages();
    });

    it('should return network error for "Failed to fetch" message', () => {
      const error: ServerErrorShape = { statusCode: 400, message: networkMessage };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.NETWORK]);
    });

    it('should return unauthorized error for 401 status', () => {
      const error: StatusCode = { statusCode: HTTPStatusCodes.UNAUTHORIZED };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.UNAUTHORIZED]);
    });

    it('should return forbidden error for 403 status', () => {
      const error: StatusCode = { statusCode: HTTPStatusCodes.FORBIDDEN };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.DENIED]);
    });

    it('should return server error for 500 status', () => {
      const error: StatusCode = { statusCode: HTTPStatusCodes.INTERNAL_SERVER_ERROR };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.SERVER_ERROR]);
    });

    it('should return "went wrong" error for unknown status', () => {
      const error: StatusCode = { statusCode: 999 };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it('should return unexpected error for non-object input', () => {
      expect(handleNetworkError(null)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it('returns "went wrong" for an undefined error', () => {
      expect(handleNetworkError(undefined)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it('recognises a network failure carried by the message alone', () => {
      const error: ServerErrorShape = { message: networkMessage };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.NETWORK]);
    });

    it('treats 599 as the last server-error status', () => {
      const error: StatusCode = { statusCode: 599 };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.SERVER_ERROR]);
    });

    it('does not treat 600 as a server error', () => {
      const error: StatusCode = { statusCode: 600 };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it('does not treat 499 as a server error', () => {
      const error: StatusCode = { statusCode: 499 };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it.each([502, 503, 504])('says that the server is not responding for %i', statusCode => {
      expect(handleNetworkError({ statusCode })).toBe(messages[CLIENT_ERROR_KEYS.UNAVAILABLE]);
    });

    it.each([500, 501, 505])('keeps the server error for its neighbour %i', statusCode => {
      expect(handleNetworkError({ statusCode })).toBe(messages[CLIENT_ERROR_KEYS.SERVER_ERROR]);
    });

    it('asks to wait for 429, and not for its neighbours', () => {
      const limited = messages[CLIENT_ERROR_KEYS.TOO_MANY_REQUESTS];

      expect(handleNetworkError({ statusCode: 429 })).toBe(limited);
      expect(handleNetworkError({ statusCode: 428 })).not.toBe(limited);
      expect(handleNetworkError({ statusCode: 430 })).not.toBe(limited);
    });

    it('asks to check the entries for 422, and not for its neighbours', () => {
      const refused = messages[CLIENT_ERROR_KEYS.INVALID_INPUT];

      expect(handleNetworkError({ statusCode: 422 })).toBe(refused);
      expect(handleNetworkError({ statusCode: 421 })).not.toBe(refused);
      expect(handleNetworkError({ statusCode: 423 })).not.toBe(refused);
    });

    it.each([
      ['Chrome', 'Failed to fetch'],
      ['Firefox', 'NetworkError when attempting to fetch resource.'],
      ['Safari', 'Load failed'],
    ])('knows the message of %s for a server that cannot be reached', (_browser, message) => {
      expect(handleNetworkError({ message })).toBe(messages[CLIENT_ERROR_KEYS.NETWORK]);
    });

    it('should return "went wrong" error for undefined statusCode', () => {
      const error: ServerErrorShape = { message: 'Some error' };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it('should return network error for "network request failed" message', () => {
      const error: ServerErrorShape = { statusCode: 400, message: 'Network request failed' };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.NETWORK]);
    });

    it('should return network error for "fetch failed" message', () => {
      const error: ServerErrorShape = { statusCode: 400, message: 'Fetch failed' };
      expect(handleNetworkError(error)).toBe(messages[CLIENT_ERROR_KEYS.NETWORK]);
    });
  });

  describe('handleApolloError', () => {
    let messages: ClientErrorMessages;
    let combinedGraphQLErrorsSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.clearAllMocks();
      messages = getClientErrorMessages();
      combinedGraphQLErrorsSpy = jest
        .spyOn(apolloClient.CombinedGraphQLErrors, 'is')
        .mockImplementation(
          (err: unknown): err is apolloClient.CombinedGraphQLErrors =>
            err !== null &&
            typeof err === 'object' &&
            'brand' in err &&
            (err as MockCombinedGraphQLErrors).brand === 'CombinedGraphQLErrors'
        );
    });

    afterEach(() => {
      combinedGraphQLErrorsSpy.mockRestore();
    });

    it('should handle network error with statusCode (Apollo Client 4 direct error)', () => {
      const error: ServerErrorShape = {
        statusCode: HTTPStatusCodes.UNAUTHORIZED,
        message: 'Network Error',
      };

      const props: HandleApolloErrorProps = { error };
      expect(handleApolloError(props)).toBe(messages[CLIENT_ERROR_KEYS.UNAUTHORIZED]);
    });

    it('asks to check the entries when user-service refuses one of them', () => {
      const graphQLError: GraphQLFormattedError = {
        message: 'password: refused',
        extensions: {
          code: 'VALIDATION_FAILED',
          status: 422,
          violations: [{ path: 'password', message: 'refused', code: null }],
        },
      };
      const error = createMockCombinedGraphQLErrors([graphQLError]);
      expect(handleApolloError({ error })).toBe(messages[CLIENT_ERROR_KEYS.INVALID_INPUT]);
    });

    it('should handle graphQLErrors with statusCode', () => {
      const graphQLError: GraphQLFormattedError = {
        message: 'Server Error',
        extensions: { statusCode: HTTPStatusCodes.INTERNAL_SERVER_ERROR },
      };
      const error: HandleApolloErrorProps = {
        error: createMockCombinedGraphQLErrors([graphQLError]),
      };
      expect(handleApolloError(error)).toBe(messages[CLIENT_ERROR_KEYS.SERVER_ERROR]);
    });

    it('should handle graphQLErrors without statusCode but with UNAUTHORIZED message', () => {
      const graphQLError: GraphQLFormattedError = {
        message: 'UNAUTHORIZED',
      };
      const error: HandleApolloErrorProps = {
        error: createMockCombinedGraphQLErrors([graphQLError]),
      };
      expect(handleApolloError(error)).toBe(messages[CLIENT_ERROR_KEYS.UNAUTHORIZED]);
    });

    it('never surfaces raw server messages, however many arrive (#378 F2)', () => {
      const graphQLErrors: GraphQLFormattedError[] = [
        { message: 'Error 1' },
        { message: 'Error 2' },
      ];
      const error: HandleApolloErrorProps = {
        error: createMockCombinedGraphQLErrors(graphQLErrors),
      };

      const result: string = handleApolloError(error);

      expect(result).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
      expect(result).not.toContain('Error 1');
      expect(result).not.toContain('Error 2');
    });

    // The answers of user-service: `extensions.status` is its status, never `statusCode`.
    it.each([
      [
        'a violation of the address',
        {
          code: 'VALIDATION_FAILED',
          status: 422,
          violations: [
            { path: 'initials', code: null },
            { path: 'email', code: EMAIL_TAKEN },
          ],
        },
      ],
      ['a conflict', { code: EMAIL_TAKEN, status: 409 }],
    ])('says that the address is registered for %s', (_label, extensions) => {
      const taken = createMockCombinedGraphQLErrors([
        { message: 'secret@example.com is taken', extensions },
      ]);

      const result = handleApolloError({ error: taken });

      expect(result).toBe(messages[CLIENT_ERROR_KEYS.EMAIL_TAKEN]);
      expect(result).not.toContain('secret@example.com');
    });

    it.each([
      ['SIGNUP_DAILY_LIMIT_REACHED', CLIENT_ERROR_KEYS.DAILY_LIMIT],
      ['SIGNUP_RECIPIENT_LIMIT_REACHED', CLIENT_ERROR_KEYS.RECIPIENT_LIMIT],
      ['SIGNUP_CLIENT_LIMIT_REACHED', CLIENT_ERROR_KEYS.CLIENT_LIMIT],
    ])('has an own message for the limit %s', (code, key) => {
      const limited = createMockCombinedGraphQLErrors([
        { message: 'secret detail', extensions: { code, status: 429 } },
      ]);

      expect(handleApolloError({ error: limited })).toBe(messages[key]);
    });

    it('asks for a reload when the version of the privacy text is unknown', () => {
      const violations = [{ path: 'acceptedPrivacyVersion', code: 'PRIVACY_VERSION_UNKNOWN' }];
      const error = createMockCombinedGraphQLErrors([
        { message: 'refused', extensions: { code: 'VALIDATION_FAILED', status: 422, violations } },
      ]);

      expect(handleApolloError({ error })).toBe(messages[CLIENT_ERROR_KEYS.PRIVACY_OUTDATED]);
    });

    it.each([
      ['no violations', { code: 'VALIDATION_FAILED' }],
      ['an empty list', { violations: [] }],
      ['another violation', { violations: [{ path: 'email', code: 'other' }] }],
      ['a list with no objects', { violations: [null, undefined, EMAIL_TAKEN] }],
      ['violations that are no list', { violations: { code: EMAIL_TAKEN } }],
    ])('does not call the address registered for %s', (_label, extensions) => {
      const error = createMockCombinedGraphQLErrors([{ message: 'refused', extensions }]);

      expect(handleApolloError({ error })).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it.each([
      [429, CLIENT_ERROR_KEYS.TOO_MANY_REQUESTS],
      [500, CLIENT_ERROR_KEYS.SERVER_ERROR],
      [503, CLIENT_ERROR_KEYS.UNAVAILABLE],
    ])('reads the status %i of a GraphQL error of user-service', (status, key) => {
      const error = createMockCombinedGraphQLErrors([{ message: 'x', extensions: { status } }]);

      expect(handleApolloError({ error })).toBe(messages[key]);
    });

    it('says that the server is not responding when the time limit ends the request', () => {
      const error = new DOMException('signal timed out', 'TimeoutError');

      expect(handleApolloError({ error })).toBe(messages[CLIENT_ERROR_KEYS.UNAVAILABLE]);
    });

    it('does not leak an account-enumeration signal from an unmapped server error', () => {
      const enumerationMessage: string = 'user with this email already exists';
      const error: HandleApolloErrorProps = {
        error: createMockCombinedGraphQLErrors([{ message: enumerationMessage }]),
      };

      const result: string = handleApolloError(error);

      expect(result).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
      expect(result).not.toContain('email');
    });

    it('should return unexpected error for non-ApolloError', () => {
      const error: HandleApolloErrorProps = { error: null };
      expect(handleApolloError(error)).toBe(messages[CLIENT_ERROR_KEYS.UNEXPECTED]);

      const notApolloError: HandleApolloErrorProps = { error: {} };
      expect(handleApolloError(notApolloError)).toBe(messages[CLIENT_ERROR_KEYS.UNEXPECTED]);
    });

    // A function is the one non-object value that can carry properties; its
    // properties must never be read.
    it('never reads properties off a non-object error', () => {
      const error: unknown = Object.assign((): void => {}, { message: networkMessage });
      expect(handleApolloError({ error })).toBe(messages[CLIENT_ERROR_KEYS.UNEXPECTED]);
    });

    it('falls through to the unexpected message when the GraphQL error list is empty', () => {
      const error: HandleApolloErrorProps = { error: createMockCombinedGraphQLErrors([]) };
      expect(handleApolloError(error)).toBe(messages[CLIENT_ERROR_KEYS.UNEXPECTED]);
    });

    it('maps a GraphQL error that arrives without a message to the generic message', () => {
      const malformed: GraphQLFormattedError = {} as GraphQLFormattedError;
      const error: HandleApolloErrorProps = {
        error: createMockCombinedGraphQLErrors([malformed]),
      };
      expect(handleApolloError(error)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    // Wrong-typed statusCode fails the server-error guard, so the network-pattern
    // fallback is what maps the message.
    it('detects a network pattern in the message of a non-server-shaped object', () => {
      const error: { statusCode: string; message: string } = {
        statusCode: 'not-a-number',
        message: networkMessage,
      };
      expect(handleApolloError({ error })).toBe(messages[CLIENT_ERROR_KEYS.NETWORK]);
    });
    // `extensions` is untyped on the wire; a string statusCode must not select
    // the server-error copy.
    it('ignores a GraphQL statusCode that is not a number', () => {
      const graphQLError: GraphQLFormattedError = {
        message: 'Service Unavailable',
        extensions: { statusCode: '503' },
      };
      const error: HandleApolloErrorProps = {
        error: createMockCombinedGraphQLErrors([graphQLError]),
      };
      expect(handleApolloError(error)).toBe(messages[CLIENT_ERROR_KEYS.WENT_WRONG]);
    });

    it('should handle graphQLErrors with FORBIDDEN statusCode', () => {
      const graphQLError: GraphQLFormattedError = {
        message: 'Forbidden Access',
        extensions: { statusCode: HTTPStatusCodes.FORBIDDEN },
      };
      const error: HandleApolloErrorProps = {
        error: createMockCombinedGraphQLErrors([graphQLError]),
      };
      expect(handleApolloError(error)).toBe(messages[CLIENT_ERROR_KEYS.DENIED]);
    });

    it('should handle network error pattern in message', () => {
      const error: Error = new Error('Failed to fetch');
      const props: HandleApolloErrorProps = { error };
      expect(handleApolloError(props)).toBe(messages[CLIENT_ERROR_KEYS.NETWORK]);
    });
  });
});
