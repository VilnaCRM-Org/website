export const SESSION_KEY_STORAGE_NAME = 'website.flags.session-key';

const SESSION_KEY_BYTES = 16;
const SESSION_KEY_PATTERN = /^[0-9a-f]{32}$/;

let keyInMemory: string | undefined;

function createKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(SESSION_KEY_BYTES)), byte =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function readKeyInMemory(): string {
  keyInMemory ??= createKey();
  return keyInMemory;
}

function readStoredKey(): string {
  const stored = sessionStorage.getItem(SESSION_KEY_STORAGE_NAME);
  if (stored !== null) {
    return SESSION_KEY_PATTERN.test(stored) ? stored : readKeyInMemory();
  }
  const created = readKeyInMemory();
  sessionStorage.setItem(SESSION_KEY_STORAGE_NAME, created);
  return created;
}

export function readSessionKey(): string {
  try {
    return readStoredKey();
  } catch {
    return readKeyInMemory();
  }
}
