import * as Sentry from '@sentry/react';
import { render, screen } from '@testing-library/react';
import React from 'react';

import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';

jest.mock('next/router', () => ({ useRouter: () => ({ pathname: '/' }) }));
jest.mock('next/dynamic', () => () => () => null);
jest.mock('@next/third-parties/google', () => ({
  GoogleAnalytics: ({ gaId }: { gaId: string }) => <span>analytics {gaId}</span>,
}));
jest.mock('../../lib/pwa/register-service-worker', () => ({ initServiceWorker: jest.fn() }));
jest.mock('../../lib/flags/flags', () => ({ startFlags: jest.fn() }));

const COOKIE = 'vilna_synthetic';
const ANALYTICS_ID = 'G-ABC123';
const DSN = 'https://key@o0.ingest.sentry.io/1';

const Page = (): string => 'Page content';

const initSentry = jest.fn();

type App = React.ComponentType<{ Component: () => string }>;

/** `pages/_app` reads the cookie and its settings when it loads, so both must exist before. */
function renderApp(): void {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = RUNTIME_CONFIG_ELEMENT_ID;
  block.textContent = JSON.stringify({
    ...NEUTRAL_RUNTIME_CONFIG,
    analyticsId: ANALYTICS_ID,
    sentryDsn: DSN,
  });
  document.head.append(block);
  jest.isolateModules(() => {
    jest.doMock('react', () => React);
    jest.doMock('@sentry/react', () => ({ ...Sentry, init: initSentry }));
    const { default: MyApp } = jest.requireActual<{ default: App }>('../../../pages/_app');
    render(<MyApp Component={Page} />);
  });
}

const tagsOfInit = (): unknown => initSentry.mock.calls.map(([options]) => options.initialScope);

afterEach(() => {
  document.cookie = `${COOKIE}=; max-age=0`;
  document.head.replaceChildren();
  initSentry.mockReset();
});

describe('pages/_app under the cookie of a QA run (S37.16)', () => {
  it('loads no analytics and tags every Sentry event (positive)', () => {
    document.cookie = `${COOKIE}=qa-agent`;

    renderApp();

    expect(screen.getByText('Page content')).toBeInTheDocument();
    expect(screen.queryByText(/analytics/)).not.toBeInTheDocument();
    expect(tagsOfInit()).toEqual([{ tags: { synthetic: 'qa-agent' } }]);
    expect(initSentry).toHaveBeenCalledWith(expect.objectContaining({ dsn: DSN, enabled: true }));
  });

  it.each(['', 'someone'])('changes nothing for a visitor with the value %p (negative)', value => {
    document.cookie = `${COOKIE}=${value}`;

    renderApp();

    expect(screen.getByText('Page content')).toBeInTheDocument();
    expect(screen.getByText(`analytics ${ANALYTICS_ID}`)).toBeInTheDocument();
    expect(tagsOfInit()).toEqual([{ tags: {} }]);
  });
});
