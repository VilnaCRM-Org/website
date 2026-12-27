/**
 * Integration: the visit of a QA run (S37.16), from the cookie through the real Sentry SDK.
 *
 * `pages/_app.tsx` is outside this layer's coverage scope, so the same options are passed to the SDK
 * here. A stub transport stands in for the network: what it gets is what Sentry would get.
 */
import * as Sentry from '@sentry/react';

import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { scrubEvent } from '@/lib/telemetry/scrub-event';
import {
  configForVisit,
  isSyntheticVisit,
  sentryTagsForVisit,
} from '@/lib/telemetry/synthetic-visit';

interface SentEvent {
  type?: string;
  tags?: Record<string, unknown>;
}

async function sentEvents(): Promise<SentEvent[]> {
  const sent: SentEvent[] = [];
  Sentry.init({
    dsn: 'https://key@o0.ingest.sentry.io/1',
    tracesSampleRate: 1,
    initialScope: { tags: sentryTagsForVisit(isSyntheticVisit()) },
    beforeSend: scrubEvent,
    transport: () => ({
      send: envelope => {
        for (const [, payload] of envelope[1]) sent.push(payload as SentEvent);
        return Promise.resolve({});
      },
      flush: () => Promise.resolve(true),
    }),
  });
  Sentry.captureException(new Error('broken'), { tags: { feature: 'landing' } });
  Sentry.startSpan({ name: 'page load', forceTransaction: true }, () => undefined);
  await Sentry.flush();
  return sent.filter(event => event.type === 'transaction' || event.tags?.feature === 'landing');
}

afterEach(async () => {
  document.cookie = 'vilna_synthetic=; max-age=0';
  jest.restoreAllMocks();
  await Sentry.close();
  Sentry.getCurrentScope().clear();
});

describe('integration: the visit of a QA run', () => {
  it('tags the errors and the page loads that reach Sentry (positive)', async () => {
    document.cookie = 'vilna_synthetic=qa-agent';

    const events = await sentEvents();

    expect(events).toHaveLength(2);
    for (const event of events) expect(event.tags).toMatchObject({ synthetic: 'qa-agent' });
  });

  it('adds no tag to the events of a visitor (negative)', async () => {
    const events = await sentEvents();

    expect(events).toHaveLength(2);
    for (const event of events) expect(event.tags ?? {}).not.toHaveProperty('synthetic');
  });

  it('takes the analytics id only from a visit with the cookie', () => {
    const config = { ...NEUTRAL_RUNTIME_CONFIG, analyticsId: 'G-ABC123' };

    expect(configForVisit(config, isSyntheticVisit()).analyticsId).toBe('G-ABC123');
    document.cookie = 'vilna_synthetic=qa-agent';
    expect(configForVisit(config, isSyntheticVisit()).analyticsId).toBe('');
  });

  it('counts a visitor when the browser forbids cookies (edge)', () => {
    jest.spyOn(document, 'cookie', 'get').mockImplementation(() => {
      throw new DOMException('The document is sandboxed', 'SecurityError');
    });

    expect(isSyntheticVisit()).toBe(false);
  });
});
