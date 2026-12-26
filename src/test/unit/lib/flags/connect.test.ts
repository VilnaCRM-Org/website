import { connectFlags, REQUEST_TIMEOUT_MS } from '@/lib/flags/connect';
import { FLAGS } from '@/lib/flags/flag-names';

const FLAGS_URL = 'https://flags.example.com';
const KEY = 'b'.repeat(32);

const mockSetProviderAndWait = jest.fn();
const mockGetBooleanValue = jest.fn();
const mockProvider = jest.fn();

jest.mock('../../../../lib/flags/session-key', () => ({ readSessionKey: () => 'b'.repeat(32) }));
jest.mock('@openfeature/web-sdk', () => ({
  OpenFeature: {
    setProviderAndWait: (...args: unknown[]) => mockSetProviderAndWait(...args),
    getClient: () => ({
      getBooleanValue: (name: string, fallback: boolean) => mockGetBooleanValue(name, fallback),
    }),
  },
}));
jest.mock('@openfeature/ofrep-web-provider', () => ({
  OFREPWebProvider: class {
    constructor(options: unknown) {
      mockProvider(options);
    }
  },
}));

const optionsOfProvider = (): Record<string, unknown> =>
  mockProvider.mock.calls[0]?.[0] as Record<string, unknown>;

beforeEach(() => {
  mockProvider.mockReset();
  mockGetBooleanValue.mockReset();
  mockSetProviderAndWait.mockReset().mockResolvedValue(undefined);
});

describe('connectFlags', () => {
  // In one call: `setContext` alone would make the provider of an earlier try ask once more.
  it('starts the provider with the session key as its only context (positive)', async () => {
    await connectFlags(FLAGS_URL);

    expect(mockSetProviderAndWait.mock.calls).toEqual([
      [expect.any(Object), { targetingKey: KEY }],
    ]);
  });

  it('neither polls nor stores flags, and limits every request (positive)', async () => {
    await connectFlags(FLAGS_URL);

    expect(optionsOfProvider()).toEqual({
      baseUrl: FLAGS_URL,
      pollInterval: 0,
      changeDetection: 'none',
      cacheMode: 'disabled',
      timeoutMs: REQUEST_TIMEOUT_MS,
      fetchImplementation: expect.any(Function),
    });
    expect(REQUEST_TIMEOUT_MS).toBe(3000);
  });

  it.each([`${FLAGS_URL}/`, `${FLAGS_URL}//`])(
    'cuts the slash at the end of %s (boundary)',
    async flagsUrl => {
      await connectFlags(flagsUrl);

      expect(optionsOfProvider().baseUrl).toBe(FLAGS_URL);
    }
  );

  it('sends no cookies and keeps the rest of the request (positive)', async () => {
    const realFetch = globalThis.fetch;
    const fetchMock = jest.fn().mockResolvedValue('answer');
    globalThis.fetch = fetchMock;
    const { signal } = new AbortController();
    await connectFlags(FLAGS_URL);
    const send = optionsOfProvider().fetchImplementation as typeof fetch;

    await expect(send(FLAGS_URL, { signal })).resolves.toBe('answer');

    expect(fetchMock).toHaveBeenCalledWith(FLAGS_URL, { signal, credentials: 'omit' });
    globalThis.fetch = realFetch;
  });

  it.each([true, false])('reads a flag, with false as its default: %p', async value => {
    mockGetBooleanValue.mockReturnValue(value);

    const read = await connectFlags(FLAGS_URL);

    expect(read(FLAGS.signUpBackend)).toBe(value);
    expect(mockGetBooleanValue).toHaveBeenCalledWith('user-service.k8s-exposure', false);
  });

  it('fails when the provider cannot start (negative)', async () => {
    mockSetProviderAndWait.mockRejectedValue(new Error('relay down'));

    await expect(connectFlags(FLAGS_URL)).rejects.toThrow('relay down');
  });
});
