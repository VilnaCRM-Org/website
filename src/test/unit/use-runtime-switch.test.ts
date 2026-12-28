import { renderHook } from '@testing-library/react';

import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { RuntimeSwitch, useRuntimeSwitch } from '@/hooks/use-runtime-switch';

const SWITCHES: RuntimeSwitch[] = ['signUpEnabled', 'swaggerRequestsEnabled'];

function installConfig(settings: Partial<Record<RuntimeSwitch, boolean>>): void {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = RUNTIME_CONFIG_ELEMENT_ID;
  block.textContent = JSON.stringify({ ...NEUTRAL_RUNTIME_CONFIG, ...settings });
  document.head.append(block);
}

afterEach(() => {
  document.head.innerHTML = '';
});

describe('useRuntimeSwitch', () => {
  it.each(SWITCHES)('reads only %s', name => {
    installConfig({ [name]: true });

    const values = SWITCHES.map(other => renderHook(() => useRuntimeSwitch(other)).result.current);

    expect(values).toEqual(SWITCHES.map(other => other === name));
  });

  it.each(SWITCHES)('keeps %s off without a config', name => {
    expect(renderHook(() => useRuntimeSwitch(name)).result.current).toBe(false);
  });
});
