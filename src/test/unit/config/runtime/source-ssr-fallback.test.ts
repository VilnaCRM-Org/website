/**
 * @jest-environment node
 */
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { readRuntimeConfig } from '@/config/runtime/source';

describe('readRuntimeConfig without a document (Next.js static-export prerender)', () => {
  it('falls back to the neutral config (boundary)', () => {
    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });
});
