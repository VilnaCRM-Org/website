/**
 * @jest-environment node
 *
 * Integration coverage for `src/config/runtime/source.ts`'s SSR/prerender
 * fallback: with no `document` at all (the Node prerender pass during
 * `next build`'s static export), `readRuntimeConfig()` must fall back to
 * `NEUTRAL_RUNTIME_CONFIG` rather than throwing. A real Node environment is
 * used (rather than deleting `document` under jsdom, where it is a
 * non-configurable property of the Window) so `typeof document` genuinely
 * resolves to `'undefined'`.
 *
 * `tests/integration/setup.ts` installs a `globalThis.document` stand-in for
 * node-environment files so `apollo.ts`'s module-level `readRuntimeConfig()`
 * call resolves deterministically elsewhere in this layer; that stand-in is a
 * plain own property this file deletes for the one assertion that needs it
 * genuinely absent, then restores.
 */
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { readRuntimeConfig } from '@/config/runtime/source';

describe('readRuntimeConfig without a document (integration, SSR/prerender boundary)', () => {
  it('falls back to the neutral config when no document exists at all', () => {
    const originalDocument: unknown = (globalThis as { document?: unknown }).document;
    delete (globalThis as { document?: unknown }).document;

    try {
      expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
    } finally {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  });
});
