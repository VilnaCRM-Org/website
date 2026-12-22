import { renderHook } from '@testing-library/react';
import * as React from 'react';
import { renderToString } from 'react-dom/server';

import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { useSignUpEnabled } from '@/hooks/use-sign-up-enabled';

jest.mock('react', () => {
  const actual = jest.requireActual<typeof React>('react');
  return { ...actual, useSyncExternalStore: jest.fn(actual.useSyncExternalStore) };
});

function installSwitch(signUpEnabled: boolean): void {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = RUNTIME_CONFIG_ELEMENT_ID;
  block.textContent = JSON.stringify({ ...NEUTRAL_RUNTIME_CONFIG, signUpEnabled });
  document.head.append(block);
}

function Probe(): string {
  return JSON.stringify({ enabled: useSignUpEnabled() });
}

afterEach(() => {
  document.head.innerHTML = '';
});

describe('useSignUpEnabled', () => {
  it.each([true, false])('returns the runtime setting %p in the browser', signUpEnabled => {
    installSwitch(signUpEnabled);

    expect(renderHook(() => useSignUpEnabled()).result.current).toBe(signUpEnabled);
  });

  it('returns exactly false while the page is exported, whatever the setting says', () => {
    installSwitch(true);

    expect(renderToString(React.createElement(Probe))).toBe('{&quot;enabled&quot;:false}');
  });

  it('gives React a subscription that it can end', () => {
    renderHook(() => useSignUpEnabled());

    const [subscribe] = jest.mocked(React.useSyncExternalStore).mock.calls[0] ?? [];
    const unsubscribe = subscribe?.(() => undefined);

    expect(unsubscribe).toBeInstanceOf(Function);
    expect(unsubscribe?.()).toBeUndefined();
  });
});
