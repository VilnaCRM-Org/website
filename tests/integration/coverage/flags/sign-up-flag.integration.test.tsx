/**
 * Integration coverage: the sign-up form with the REAL OpenFeature client and OFREP provider
 * (docs/feature-flags.md). Only `fetch` is a stub: it answers for the flag service and for the API.
 *
 * Each case loads new copies of the modules, like a new page load, because the client keeps its
 * connection for the life of the page.
 */
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { t } from 'i18next';

import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { REQUEST_TIMEOUT_MS } from '@/lib/flags/connect';
import { FLAGS } from '@/lib/flags/flag-names';
import { ANSWER_LIMIT_MS, isFlagOn } from '@/lib/flags/flags';
import { SESSION_KEY_STORAGE_NAME } from '@/lib/flags/session-key';
import { withTimeLimit } from '@/lib/flags/with-time-limit';

import {
  FetchMock,
  graphqlData,
  installFetchMock,
  readGraphQLRequest,
  restoreFetch,
} from '../../utils/graphql-network';

// Each case loads the flag client from scratch, which takes longer than the default of one second.
configure({ asyncUtilTimeout: 4000 });

const FLAGS_URL = 'https://flags.integration.test';
const FLAGS_ENDPOINT = `${FLAGS_URL}/ofrep/v1/evaluate/flags`;
const FLAG = 'user-service.k8s-exposure';

const errorTitle: string = t('notifications.error.title');
const successTitle: string = t('notifications.success.title');

const block = (): HTMLElement => document.getElementById(RUNTIME_CONFIG_ELEMENT_ID) as HTMLElement;
const originalConfig: string = block().textContent ?? '';

type FlagAnswer = () => Promise<Response>;

const flagsAnswer =
  (flags: unknown[]): FlagAnswer =>
  async () =>
    new Response(JSON.stringify({ flags }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

const flagIs = (value: unknown): FlagAnswer =>
  flagsAnswer([{ key: FLAG, value, reason: 'STATIC', variant: value === true ? 'on' : 'off' }]);

const urlOf = (input: Parameters<typeof fetch>[0]): string =>
  input instanceof Request ? input.url : String(input);

function signedUp(): Response {
  return graphqlData({
    createUser: {
      user: {
        id: '1',
        email: 'new.user@example.com',
        initials: 'New User',
        confirmed: true,
        __typename: 'User',
      },
      clientMutationId: 'id',
      __typename: 'createUserPayload',
    },
  });
}

describe('integration: the sign-up form and the flag service', () => {
  let network: FetchMock;

  beforeEach(() => {
    network = installFetchMock();
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    restoreFetch();
    block().textContent = originalConfig;
    jest.restoreAllMocks();
  });

  const callsTo = (url: string): number[] =>
    network.mock.calls.flatMap(([input], index) => (urlOf(input) === url ? [index] : []));
  const apiCalls = (): number[] =>
    network.mock.calls.flatMap(([input], index) =>
      urlOf(input) === FLAGS_ENDPOINT ? [] : [index]
    );

  function openPage(flagsUrl: string, answer: FlagAnswer): void {
    block().textContent = JSON.stringify({ ...JSON.parse(originalConfig), flagsUrl });
    network.mockImplementation(async input =>
      urlOf(input) === FLAGS_ENDPOINT ? answer() : signedUp()
    );
    // One page has one React and one set of translations, also here.
    const shared: string[] = ['react', 'react-dom', 'react-i18next', 'i18next'];
    const loaded = new Map(shared.map(name => [name, jest.requireActual<object>(name)]));
    jest.isolateModules(() => {
      shared.forEach(name => jest.doMock(name, () => loaded.get(name)));
      const { ApolloProvider } =
        jest.requireActual<typeof import('@apollo/client/react')>('@apollo/client/react');
      const { default: client } = jest.requireActual<
        typeof import('../../../../src/features/landing/api/graphql/apollo')
      >('../../../../src/features/landing/api/graphql/apollo');
      const { default: AuthLayout } = jest.requireActual<
        typeof import('../../../../src/features/landing/components/auth-section/auth-form/auth-layout')
      >('../../../../src/features/landing/components/auth-section/auth-form/auth-layout');
      const flags = jest.requireActual<typeof import('../../../../src/lib/flags/flags')>(
        '../../../../src/lib/flags/flags'
      );
      render(
        <ApolloProvider client={client}>
          <AuthLayout />
        </ApolloProvider>
      );
      flags.startFlags(flagsUrl);
    });
  }

  function submitForm(): void {
    const fields: [string, string][] = [
      ['name_input', 'New User'],
      ['email_input', 'new.user@example.com'],
      ['password_input', 'Integration123'],
      ['confirm_password_input', 'Integration123'],
    ];
    fields.forEach(([field, value]) => {
      fireEvent.change(screen.getByPlaceholderText(t(`sign_up.form.${field}.placeholder`)), {
        target: { value },
      });
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: t('sign_up.form.button_text') }));
  }

  const isSignedUp = (): Promise<void> =>
    waitFor(() => expect(screen.getByText(successTitle)).toBeVisible());

  it('asks no service and stores nothing without an address', async () => {
    openPage('', flagIs(false));

    submitForm();
    await isSignedUp();

    expect(callsTo(FLAGS_ENDPOINT)).toEqual([]);
    expect(sessionStorage).toHaveLength(0);
    expect(localStorage).toHaveLength(0);
  });

  it('sends the sign-up when the flag is on, after one flag request without cookies', async () => {
    openPage(FLAGS_URL, flagIs(true));

    submitForm();
    await isSignedUp();

    const [flagCall, ...others] = callsTo(FLAGS_ENDPOINT);
    expect(others).toEqual([]);
    const [request, init] = network.mock.calls[flagCall as number] as [Request, RequestInit];
    expect(request.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    const key = sessionStorage.getItem(SESSION_KEY_STORAGE_NAME);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(await request.json()).toEqual({ context: { targetingKey: key } });
    expect(localStorage).toHaveLength(0);
    expect(apiCalls()).toHaveLength(1);
    expect(readGraphQLRequest(network, apiCalls()[0]).body.operationName).toBeDefined();
  });

  it.each<[string, FlagAnswer]>([
    ['is off', flagIs(false)],
    ['is unknown to the service', flagsAnswer([])],
    ['has a value of another type', flagIs('on')],
    ['cannot be read, because the service is down', () => Promise.reject(new TypeError('down'))],
    ['cannot be read, because the service fails', async () => new Response('', { status: 500 })],
    ['cannot be read, because the answer is no JSON', async () => new Response('<html>')],
  ])('sends no sign-up and shows the error notice when the flag %s', async (_label, answer) => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    openPage(FLAGS_URL, answer);

    submitForm();

    expect(await screen.findByText(errorTitle)).toBeInTheDocument();
    expect(apiCalls()).toEqual([]);
  });

  it('asks the service again on a retry and then signs up', async () => {
    const answers = [flagIs(false), flagIs(true)];
    openPage(FLAGS_URL, () => (answers.shift() ?? flagIs(true))());
    submitForm();

    fireEvent.click(
      await screen.findByRole('button', { name: t('notifications.error.retry_button') })
    );
    await isSignedUp();

    expect(callsTo(FLAGS_ENDPOINT)).toHaveLength(2);
    expect(apiCalls()).toHaveLength(1);
  });

  it.each<[string, FlagAnswer]>([
    ['is switched off', flagIs(false)],
    ['cannot be read any more', () => Promise.reject(new TypeError('down'))],
  ])('sends no second sign-up when the flag %s after an on', async (_label, later) => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const answers = [flagIs(true)];
    openPage(FLAGS_URL, () => (answers.shift() ?? later)());
    submitForm();
    await isSignedUp();
    fireEvent.click(screen.getByRole('button', { name: t('notifications.success.button') }));

    await waitFor(() => screen.getByRole('button', { name: t('sign_up.form.button_text') }));
    submitForm();

    expect(await screen.findByText(errorTitle)).toBeInTheDocument();
    expect(apiCalls()).toHaveLength(1);
  });

  it('uses a key in memory when the storage is blocked or holds something else', async () => {
    sessionStorage.setItem(SESSION_KEY_STORAGE_NAME, 'someone@example.com');
    openPage(FLAGS_URL, flagIs(true));
    submitForm();
    await isSignedUp();

    const request = network.mock.calls[0]?.[0] as Request;
    const { context } = (await request.json()) as { context: { targetingKey: string } };

    expect(context.targetingKey).toMatch(/^[0-9a-f]{32}$/);
  });

  it('still asks when the storage throws', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage is blocked');
    });
    openPage(FLAGS_URL, flagIs(true));

    submitForm();
    await isSignedUp();

    expect(apiCalls()).toHaveLength(1);
  });
});

describe('integration: the flag client without a page', () => {
  it('is off without an address', async () => {
    await expect(isFlagOn('', FLAGS.signUpBackend)).resolves.toBe(false);
  });

  it('ends a request before the form stops waiting', () => {
    expect(REQUEST_TIMEOUT_MS).toBeLessThan(ANSWER_LIMIT_MS);
  });

  it('leaves no unhandled error when its code cannot be loaded ahead', async () => {
    const onUnhandled = jest.fn();
    process.on('unhandledRejection', onUnhandled);
    const load = jest.fn(() => {
      throw new Error('chunk not loaded');
    });

    await jest.isolateModulesAsync(async () => {
      jest.doMock('@openfeature/web-sdk', load);
      const flags = await import('@/lib/flags/flags');
      flags.startFlags(FLAGS_URL);
    });
    await new Promise(resolve => {
      setTimeout(resolve, 20);
    });

    process.off('unhandledRejection', onUnhandled);
    expect(load).toHaveBeenCalled();
    expect(onUnhandled).not.toHaveBeenCalled();
    jest.dontMock('@openfeature/web-sdk');
  });
});

describe('integration: withTimeLimit', () => {
  it('fails when the work takes longer than the limit', async () => {
    await expect(withTimeLimit(new Promise(() => {}), 5)).rejects.toThrow('after 5 ms');
  });
});
