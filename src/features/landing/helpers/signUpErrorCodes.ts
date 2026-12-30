import { CLIENT_ERROR_KEYS, ClientErrorKey } from '@/shared/clientErrorMessages';

const KEYS_BY_CODE: ReadonlyMap<unknown, ClientErrorKey> = new Map<unknown, ClientErrorKey>([
  ['EMAIL_ALREADY_REGISTERED', CLIENT_ERROR_KEYS.EMAIL_TAKEN],
  ['PRIVACY_VERSION_UNKNOWN', CLIENT_ERROR_KEYS.PRIVACY_OUTDATED],
  ['SIGNUP_DAILY_LIMIT_REACHED', CLIENT_ERROR_KEYS.DAILY_LIMIT],
  ['SIGNUP_RECIPIENT_LIMIT_REACHED', CLIENT_ERROR_KEYS.RECIPIENT_LIMIT],
  ['SIGNUP_CLIENT_LIMIT_REACHED', CLIENT_ERROR_KEYS.CLIENT_LIMIT],
]);

type Coded = { code?: unknown; violations?: unknown } | null | undefined;

export function getKeyByCode(answer: Coded): ClientErrorKey | undefined {
  const violations: unknown = answer?.violations;
  const coded: Coded[] = [answer, ...(Array.isArray(violations) ? violations : [])];
  const match = coded.find(item => KEYS_BY_CODE.has(item?.code));
  return KEYS_BY_CODE.get(match?.code);
}

export function getKeyByBody(bodyText: unknown): ClientErrorKey | undefined {
  try {
    return getKeyByCode(JSON.parse(String(bodyText)));
  } catch {
    return undefined;
  }
}
