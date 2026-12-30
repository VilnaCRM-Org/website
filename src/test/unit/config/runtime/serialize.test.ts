import { serializeRuntimeConfig } from '@/config/runtime/serialize';
import type { RuntimeConfig } from '@/config/runtime/types';

const BASE_CONFIG: RuntimeConfig = {
  graphqlApiUrl: 'https://api.example.com/graphql',
  sentryDsn: '',
  sentryTracesSampleRate: '',
  analyticsId: '',
  tracePropagationTargets: [],
  signUpEnabled: false,
  swaggerRequestsEnabled: false,
  flagsUrl: '',
};

const LINE_SEPARATOR = String.fromCharCode(8232);
const PARAGRAPH_SEPARATOR = String.fromCharCode(8233);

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
      signUpEnabled: false,
      swaggerRequestsEnabled: false,
    };
    const serialized = serializeRuntimeConfig(config);

    expect(serialized).not.toContain('<');
    expect(JSON.parse(serialized)).toEqual(config);
  });

  it.each([
    ['<', 'charCode 60'],
    ['>', 'charCode 62'],
    ['&', 'charCode 38'],
    [LINE_SEPARATOR, 'charCode 8232'],
    [PARAGRAPH_SEPARATOR, 'charCode 8233'],
  ])('escapes %j (%s) as a JSON unicode escape and round-trips it (boundary)', char => {
    const config: RuntimeConfig = { ...BASE_CONFIG, sentryDsn: `before${char}after` };
    const serialized = serializeRuntimeConfig(config);
    const expectedEscape = `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;

    expect(serialized).not.toContain(char);
    expect(serialized.toLowerCase()).toContain(expectedEscape.toLowerCase());
    expect(JSON.parse(serialized)).toEqual(config);
  });

  it('escapes "]]>" so a CDATA-closing sequence cannot form (boundary)', () => {
    const config: RuntimeConfig = { ...BASE_CONFIG, sentryDsn: ']]>' };
    const serialized = serializeRuntimeConfig(config);

    expect(serialized).not.toContain('>');
    expect(JSON.parse(serialized)).toEqual(config);
  });

  it('round-trips a config carrying every escaped character at once (boundary)', () => {
    const allChars = `<>&${LINE_SEPARATOR}${PARAGRAPH_SEPARATOR}`;
    const config: RuntimeConfig = {
      ...BASE_CONFIG,
      sentryDsn: `<script>${allChars}</script>`,
      tracePropagationTargets: [allChars],
      signUpEnabled: false,
      swaggerRequestsEnabled: false,
    };
    const serialized = serializeRuntimeConfig(config);

    [...allChars].forEach(char => expect(serialized).not.toContain(char));
    expect(JSON.parse(serialized)).toEqual(config);
  });
});
