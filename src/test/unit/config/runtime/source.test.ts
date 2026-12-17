import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { readRuntimeConfig } from '@/config/runtime/source';
import type { RuntimeConfig } from '@/config/runtime/types';

const REAL_CONFIG: RuntimeConfig = {
  graphqlApiUrl: 'https://api.example.com/graphql',
  sentryDsn: 'https://key@sentry.example.com/1',
  sentryTracesSampleRate: 0.3,
  analyticsId: 'G-ABC123',
  tracePropagationTargets: ['https://api.example.com'],
};

function installBlock(content: string): void {
  document.body.innerHTML = `<script type="application/json" id="${RUNTIME_CONFIG_ELEMENT_ID}">${content}</script>`;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('readRuntimeConfig', () => {
  it('reads a valid embedded config (positive)', () => {
    installBlock(JSON.stringify(REAL_CONFIG));

    expect(readRuntimeConfig()).toEqual(REAL_CONFIG);
  });

  it('falls back to the neutral config when the element is absent (negative)', () => {
    document.body.innerHTML = '';

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('falls back to the neutral config on malformed JSON (negative)', () => {
    installBlock('{not json');

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it.each([
    ['missing a required field', JSON.stringify({ sentryDsn: '' })],
    [
      'the wrong type for a field',
      JSON.stringify({ ...REAL_CONFIG, tracePropagationTargets: 'not-an-array' }),
    ],
    ['a JSON array instead of an object', JSON.stringify(['a', 'b'])],
  ])('falls back to the neutral config when the shape is wrong: %s (boundary)', (_label, json) => {
    installBlock(json);

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('accepts an empty tracePropagationTargets array (boundary)', () => {
    installBlock(JSON.stringify({ ...REAL_CONFIG, tracePropagationTargets: [] }));

    expect(readRuntimeConfig().tracePropagationTargets).toEqual([]);
  });

  it('accepts an empty-string sentryTracesSampleRate (boundary)', () => {
    installBlock(JSON.stringify({ ...REAL_CONFIG, sentryTracesSampleRate: '' }));

    expect(readRuntimeConfig().sentryTracesSampleRate).toBe('');
  });
});
