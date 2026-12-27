import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import type { RuntimeConfig } from '@/config/runtime/types';
import {
  configForVisit,
  isSyntheticVisit,
  sentryTagsForVisit,
} from '@/lib/telemetry/synthetic-visit';

/**
 * The website part of S37.16: the cookie that the browser of a QA run sets before the first page
 * (docs/runtime-config.md, "The visit of a QA run").
 *
 * Not applicable: loading, retry and timeout states — one synchronous read at module load.
 */
const CONFIG: RuntimeConfig = { ...NEUTRAL_RUNTIME_CONFIG, analyticsId: 'G-ABC123' };

const withCookies = (cookies: string): void => {
  jest.spyOn(document, 'cookie', 'get').mockReturnValue(cookies);
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('isSyntheticVisit', () => {
  it.each([
    'vilna_synthetic=qa-agent',
    'a=1; vilna_synthetic=qa-agent',
    'vilna_synthetic=qa-agent; b=2',
    'a=1; vilna_synthetic=qa-agent; b=2',
  ])('recognises the cookie in %p (positive)', cookies => {
    withCookies(cookies);

    expect(isSyntheticVisit()).toBe(true);
  });

  it.each([
    '',
    'vilna_synthetic',
    'vilna_synthetic=',
    'vilna_synthetic=qa-agents',
    'vilna_synthetic=QA-AGENT',
    'vilna_synthetic=true',
    'not_vilna_synthetic=qa-agent',
    'a=vilna_synthetic=qa-agent',
  ])('counts a visitor with the cookies %p (negative)', cookies => {
    withCookies(cookies);

    expect(isSyntheticVisit()).toBe(false);
  });

  it('counts a visitor when the browser forbids cookies, instead of breaking the page (edge)', () => {
    jest.spyOn(document, 'cookie', 'get').mockImplementation(() => {
      throw new DOMException('The document is sandboxed', 'SecurityError');
    });

    expect(isSyntheticVisit()).toBe(false);
  });
});

describe('configForVisit', () => {
  it('removes only the analytics id from a synthetic visit (positive)', () => {
    expect(configForVisit(CONFIG, true)).toEqual({ ...CONFIG, analyticsId: '' });
    expect(CONFIG.analyticsId).toBe('G-ABC123');
  });

  it('returns the settings of a visitor untouched (negative)', () => {
    expect(configForVisit(CONFIG, false)).toBe(CONFIG);
  });
});

describe('sentryTagsForVisit', () => {
  it('tags a synthetic visit and nobody else', () => {
    expect(sentryTagsForVisit(true)).toEqual({ synthetic: 'qa-agent' });
    expect(sentryTagsForVisit(false)).toEqual({});
  });
});
