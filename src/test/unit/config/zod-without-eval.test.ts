/**
 * Zod builds code from strings unless `jitless` is set, and it already tries that when a schema is
 * created. A strict Content-Security-Policy blocks it (docs/security-headers.md). Each module can be
 * the first one that a page loads, so each has to set it.
 */
describe('zod in the browser', () => {
  it.each(['config/env', 'config/runtime/schema'])('%s builds no code from strings', module => {
    const realFunction = globalThis.Function;
    const built: unknown[][] = [];
    globalThis.Function = new Proxy(realFunction, {
      apply: (_target, _self, args: unknown[]) => built.push(args),
      construct: (_target, args: unknown[]) => {
        built.push(args);
        return {};
      },
    });

    try {
      jest.isolateModules(() => {
        jest.requireActual(`../../../${module}`);
      });
    } finally {
      globalThis.Function = realFunction;
    }

    expect(built).toEqual([]);
  });
});
