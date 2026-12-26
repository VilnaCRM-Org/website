import { SESSION_KEY_STORAGE_NAME } from '@/lib/flags/session-key';

type SessionKeyModule = typeof import('@/lib/flags/session-key');

const KEY = /^[0-9a-f]{32}$/;
const TESTER_KEY = 'a'.repeat(32);

/** A new copy of the module stands for a new page load: its key in memory is gone. */
function loadPage(): SessionKeyModule['readSessionKey'] {
  let loaded: SessionKeyModule | undefined;
  jest.isolateModules(() => {
    loaded = jest.requireActual<SessionKeyModule>('../../../../lib/flags/session-key');
  });
  return (loaded as SessionKeyModule).readSessionKey;
}

const storedKey = (): string | null => sessionStorage.getItem(SESSION_KEY_STORAGE_NAME);

afterEach(() => {
  jest.restoreAllMocks();
  sessionStorage.clear();
});

describe('readSessionKey', () => {
  it('makes a random key of 32 hex characters and stores it (positive)', () => {
    const key = loadPage()();

    expect(key).toMatch(KEY);
    expect(storedKey()).toBe(key);
  });

  it('keeps leading zeros, so the key is always 32 characters (boundary)', () => {
    jest.spyOn(crypto, 'getRandomValues').mockImplementation(array => array);

    expect(loadPage()()).toBe('0'.repeat(32));
  });

  it('keeps the key for the session and makes another one for the next (positive)', () => {
    const first = loadPage()();
    expect(loadPage()()).toBe(first);

    sessionStorage.clear();
    expect(loadPage()()).not.toBe(first);
  });

  it('takes the key that a tester put into the storage (positive)', () => {
    sessionStorage.setItem(SESSION_KEY_STORAGE_NAME, TESTER_KEY);

    expect(loadPage()()).toBe(TESTER_KEY);
  });

  it.each([
    ['empty text', ''],
    ['an e-mail address', 'someone@example.com'],
    ['upper-case characters', 'A'.repeat(32)],
    ['one character too few', 'a'.repeat(31)],
    ['one character too many', 'a'.repeat(33)],
    ['a valid key inside other text', `x${TESTER_KEY}x`],
  ])('uses a key in memory when the storage holds %s (malformed)', (_label, value) => {
    sessionStorage.setItem(SESSION_KEY_STORAGE_NAME, value);
    const readSessionKey = loadPage();

    const key = readSessionKey();

    expect(key).toMatch(KEY);
    expect(readSessionKey()).toBe(key);
    expect(storedKey()).toBe(value);
  });

  it.each(['getItem', 'setItem'] as const)(
    'uses a key in memory when %s throws (fail safe)',
    method => {
      jest.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('storage is blocked');
      });
      const readSessionKey = loadPage();

      const key = readSessionKey();

      expect(key).toMatch(KEY);
      expect(readSessionKey()).toBe(key);
    }
  );
});
