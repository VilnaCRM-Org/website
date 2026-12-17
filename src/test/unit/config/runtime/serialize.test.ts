import { serializeRuntimeConfig } from '@/config/runtime/serialize';
import type { RuntimeConfig } from '@/config/runtime/types';

const BASE_CONFIG: RuntimeConfig = {
  graphqlApiUrl: 'https://api.example.com/graphql',
  sentryDsn: '',
  sentryTracesSampleRate: '',
  analyticsId: '',
  tracePropagationTargets: [],
};

describe('serializeRuntimeConfig', () => {
  it('round-trips an ordinary config through JSON.parse (positive)', () => {
    const serialized = serializeRuntimeConfig(BASE_CONFIG);

    expect(JSON.parse(serialized)).toEqual(BASE_CONFIG);
  });

  it('contains no literal "<" character, so "</script>" cannot form (positive)', () => {
    const serialized = serializeRuntimeConfig(BASE_CONFIG);

    expect(serialized).not.toContain('<');
  });

  it.each([
    ['</script>'],
    ['<script>alert(1)</script>'],
    ['<!-- comment -->'],
    ['plain, no markup'],
  ])('round-trips a sentryDsn value containing %j unchanged (boundary)', value => {
    const config: RuntimeConfig = { ...BASE_CONFIG, sentryDsn: value };
    const serialized = serializeRuntimeConfig(config);

    expect(serialized).not.toContain('<');
    expect(JSON.parse(serialized)).toEqual(config);
  });

  it('escapes "<" inside an array entry too (boundary)', () => {
    const config: RuntimeConfig = {
      ...BASE_CONFIG,
      tracePropagationTargets: ['https://example.com/</script>'],
    };
    const serialized = serializeRuntimeConfig(config);

    expect(serialized).not.toContain('<');
    expect(JSON.parse(serialized)).toEqual(config);
  });
});
