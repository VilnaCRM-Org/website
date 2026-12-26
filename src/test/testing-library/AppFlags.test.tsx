import { render, screen } from '@testing-library/react';
import React from 'react';

import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { startFlags } from '@/lib/flags/flags';

jest.mock('next/router', () => ({ useRouter: () => ({ pathname: '/' }) }));
jest.mock('next/dynamic', () => () => () => null);
jest.mock('../../lib/pwa/register-service-worker', () => ({ initServiceWorker: jest.fn() }));
jest.mock('../../lib/flags/flags', () => ({ startFlags: jest.fn() }));

const start = jest.mocked(startFlags);

/** `pages/_app` reads its settings when it loads, so the block must exist before. */
async function loadApp(
  flagsUrl: string
): Promise<React.ComponentType<{ Component: () => string }>> {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = RUNTIME_CONFIG_ELEMENT_ID;
  block.textContent = JSON.stringify({ ...NEUTRAL_RUNTIME_CONFIG, flagsUrl });
  document.head.append(block);
  const { default: MyApp } = await import('../../../pages/_app');
  return MyApp as React.ComponentType<{ Component: () => string }>;
}

describe('pages/_app and the flags', () => {
  it('starts them once, after the page is on the screen (positive)', async () => {
    const MyApp = await loadApp('https://flags.example.com');
    start.mockImplementation(() => {
      expect(screen.getByText('Page content')).toBeInTheDocument();
    });
    const Component = (): string => 'Page content';
    expect(start).not.toHaveBeenCalled();

    const { rerender } = render(<MyApp Component={Component} />);
    rerender(<MyApp Component={Component} />);

    expect(start.mock.calls).toEqual([['https://flags.example.com']]);
  });
});
