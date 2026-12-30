/**
 * @jest-environment node
 *
 * Negative / error path — Not applicable: the ErrorLink report path is owned by
 * the telemetry specs; locale variants are the boundary cases covered here.
 *
 * The Apollo client reads its GraphQL endpoint from the S19.1 runtime config
 * (docs/runtime-config.md, `@/config/runtime/source`) once, at module load, so the
 * real runtime-config module is mocked here to pin a known endpoint rather than
 * depending on a DOM that a Node-environment spec does not have. `client` and
 * `SIGNUP_MUTATION` are loaded with a dynamic import inside `beforeAll`, after the
 * mock is registered, so `import/first` never has to be suppressed.
 */
import type { TypedDocumentNode } from '@apollo/client';
import i18n from 'i18next';

import { env } from '../../config/env';
import type { SignUpInput } from '../../features/landing/api/service/types';

type FetchMock = jest.Mock<ReturnType<typeof fetch>, Parameters<typeof fetch>>;

const MOCK_GRAPHQL_API_URL = 'https://runtime-config-test.example/graphql';

jest.mock('../../config/runtime/source', () => ({
  readRuntimeConfig: () => ({
    graphqlApiUrl: MOCK_GRAPHQL_API_URL,
    sentryDsn: '',
    sentryTracesSampleRate: '',
    analyticsId: '',
    tracePropagationTargets: [],
    signUpEnabled: false,
    swaggerRequestsEnabled: false,
    flagsUrl: '',
  }),
}));

const signUpInput = {
  email: 'client.layer@example.com',
  initials: 'Client Layer',
  password: 'Strong-Password-123',
  clientMutationId: 'client-layer-id',
  acceptedPrivacyVersion: '2026-12-30',
};

const createUserPayload = {
  createUser: {
    user: {
      email: signUpInput.email,
      initials: signUpInput.initials,
      id: 'server-issued-id',
      confirmed: false,
      __typename: 'User',
    },
    clientMutationId: signUpInput.clientMutationId,
    __typename: 'createUserPayload',
  },
};

type ApolloModule = typeof import('../../features/landing/api/graphql/apollo');

let client: ApolloModule['default'];
// Both type arguments, not just TData: an explicit TVariables is what makes
// `client.mutate({ variables: { input: signUpInput } })` below compile-time
// checked against the real mutation contract, rather than against the
// permissive default TVariables a one-argument TypedDocumentNode falls back to.
let SIGNUP_OPERATION: TypedDocumentNode<SignUpInput, { input: typeof signUpInput }>;

beforeAll(async () => {
  const [apolloModule, userServiceModule] = await Promise.all([
    import('../../features/landing/api/graphql/apollo'),
    import('../../features/landing/api/service/userService'),
  ]);
  client = apolloModule.default;
  SIGNUP_OPERATION = userServiceModule.default as unknown as TypedDocumentNode<
    SignUpInput,
    { input: typeof signUpInput }
  >;
});

const realFetch: typeof fetch = globalThis.fetch;
let fetchMock: FetchMock;

function installSuccessfulFetch(): FetchMock {
  const mock = jest.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify({ data: createUserPayload }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    )
  ) as unknown as FetchMock;
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}

function sentRequest(): { url: string; acceptLanguage: string | null } {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [input, init] = fetchMock.mock.calls[0] as Parameters<typeof fetch>;
  return {
    url: String(input),
    acceptLanguage: new Headers(init?.headers).get('accept-language'),
  };
}

async function signUp(): Promise<void> {
  await client.mutate({ mutation: SIGNUP_OPERATION, variables: { input: signUpInput } });
}

async function signUpWithIsolatedLanguage(language: string | undefined): Promise<void> {
  await jest.isolateModulesAsync(async () => {
    jest.doMock('i18next', () => ({ __esModule: true, default: { language } }));
    const { default: isolatedClient } = await import('../../features/landing/api/graphql/apollo');
    const { default: isolatedMutation } =
      await import('../../features/landing/api/service/userService');
    await isolatedClient.mutate({
      mutation: isolatedMutation as unknown as typeof SIGNUP_OPERATION,
      variables: { input: signUpInput },
    });
  });
}

beforeEach(() => {
  fetchMock = installSuccessfulFetch();
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  await client.clearStore();
});

describe('landing Apollo client request', () => {
  it('posts to the runtime-configured GraphQL endpoint, not the HttpLink default', async () => {
    await signUp();

    const { url } = sentRequest();
    expect(url).toBe(MOCK_GRAPHQL_API_URL);
    expect(url).not.toBe('/graphql');
  });

  it('negotiates the main language by default', async () => {
    await signUp();

    expect(sentRequest().acceptLanguage).toBe(env.NEXT_PUBLIC_MAIN_LANGUAGE);
  });

  it('reads the active language per request rather than at import time', async () => {
    const initialLanguage: string = i18n.language;

    try {
      await i18n.changeLanguage('en');
      await signUp();
    } finally {
      await i18n.changeLanguage(initialLanguage);
    }

    expect(sentRequest().acceptLanguage).toBe('en');
  });

  it('sends no credentials to the API', async () => {
    await signUp();

    const [, init] = fetchMock.mock.calls[0] as Parameters<typeof fetch>;
    expect(init?.credentials).toBeUndefined();
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
  });

  it('ends a request that gets no answer after the time limit', async () => {
    const limit = new AbortController();
    const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        })
    );

    const answer = signUp();
    const outcome = expect(answer).rejects.toHaveProperty('name', 'TimeoutError');
    await new Promise(resolve => {
      setImmediate(resolve);
    });
    limit.abort(new DOMException('signal timed out', 'TimeoutError'));
    await outcome;

    expect(timeout).toHaveBeenCalledTimes(1);
    // Longer than the 30 s of the gateway, so its own answer (504) comes first.
    expect(timeout).toHaveBeenCalledWith(35_000);
    timeout.mockRestore();
  });

  it.each([
    ['no language is active', undefined],
    ['the active language is an empty string', ''],
  ])('falls back to en-US when %s', async (_condition, language) => {
    await signUpWithIsolatedLanguage(language);

    expect(sentRequest().acceptLanguage).toBe('en-US');
  });
});
