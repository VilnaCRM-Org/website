/**
 * Covers the REAL `scripts/lint-runtime-config.mjs` — the gate that scans a built
 * `out/` directory for a build-time env value or the legacy API origin leaking into
 * the static export (S19.1 T19.1.6, docs/runtime-config.md).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface LiteralHit {
  filePath: string;
  literal: string;
  envVar?: string;
}

type LintModule = {
  FORBIDDEN_LITERALS: string[];
  LEAK_CHECK_ENV_VARS: string[];
  listFiles: (dir: string) => string[];
  scanOutDir: (
    outDir: string,
    env?: Readonly<Record<string, string | undefined>>,
    readFile?: (filePath: string) => string
  ) => LiteralHit[];
  run: (outDir?: string) => void;
};

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('lint-runtime-config script', () => {
  let scanOutDir: LintModule['scanOutDir'];
  let listFiles: LintModule['listFiles'];
  let run: LintModule['run'];
  let outDir: string;

  beforeAll(async () => {
    const lintModule: LintModule =
      (await import('../../../scripts/lint-runtime-config.mjs')) as unknown as LintModule;

    scanOutDir = lintModule.scanOutDir;
    listFiles = lintModule.listFiles;
    run = lintModule.run;
  });

  beforeEach(() => {
    outDir = makeTempDir('lint-runtime-config-out-');
  });

  afterEach(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  describe('listFiles', () => {
    it('returns an empty array for a directory that does not exist (boundary)', () => {
      expect(listFiles(path.join(outDir, 'missing'))).toEqual([]);
    });

    it('lists every file recursively (positive)', () => {
      fs.writeFileSync(path.join(outDir, 'index.html'), 'ok');
      fs.mkdirSync(path.join(outDir, '_next'));
      fs.writeFileSync(path.join(outDir, '_next', 'chunk.js'), 'ok');

      expect(listFiles(outDir).sort()).toEqual(
        [path.join(outDir, 'index.html'), path.join(outDir, '_next', 'chunk.js')].sort()
      );
    });
  });

  describe('scanOutDir', () => {
    it('reports nothing over a clean export (positive)', () => {
      fs.writeFileSync(path.join(outDir, 'index.html'), '<html>clean</html>');

      expect(scanOutDir(outDir, {})).toEqual([]);
    });

    it('reports the legacy API origin unconditionally (negative)', () => {
      fs.writeFileSync(path.join(outDir, 'index.html'), 'fetch("https://api.vilnacrm.com")');

      const hits = scanOutDir(outDir, {});

      expect(hits).toEqual([
        { filePath: path.join(outDir, 'index.html'), literal: 'api.vilnacrm.com' },
      ]);
    });

    it('reports a leaked NEXT_PUBLIC_* value only when the build env still sets it (negative)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var u="https://leaked.example.com/graphql"');

      const hits = scanOutDir(outDir, {
        NEXT_PUBLIC_GRAPHQL_API_URL: 'https://leaked.example.com/graphql',
      });

      expect(hits).toEqual([
        {
          filePath: path.join(outDir, 'chunk.js'),
          literal: 'https://leaked.example.com/graphql',
          envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL',
        },
      ]);
    });

    it('does not report a leak-check var when the build env does not set it (boundary)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var u="https://leaked.example.com/graphql"');

      expect(scanOutDir(outDir, { NEXT_PUBLIC_GRAPHQL_API_URL: '' })).toEqual([]);
    });

    it.each([['0.1'], ['1'], ['en'], ['uk']])(
      'does not report a short scalar leak-check value %p, a near-guaranteed false positive (negative, #550 pass 4 item D)',
      value => {
        fs.writeFileSync(
          path.join(outDir, 'chunk.js'),
          `var n=${JSON.stringify(value)}; /* unrelated numeric literal */`
        );

        expect(scanOutDir(outDir, { NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: value })).toEqual([]);
      }
    );

    it('still reports a long host-like leak-check value with no scheme (positive, #550 pass 4 item D)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var u="leaked.example.com"');

      const hits = scanOutDir(outDir, { NEXT_PUBLIC_API_URL: 'leaked.example.com' });

      expect(hits).toEqual([
        {
          filePath: path.join(outDir, 'chunk.js'),
          literal: 'leaked.example.com',
          envVar: 'NEXT_PUBLIC_API_URL',
        },
      ]);
    });

    it('still reports a long non-URL scalar leak-check value at least 8 chars (positive, #550 pass 4 item D)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var id="G-ABCDEFGHIJ"');

      const hits = scanOutDir(outDir, { NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-ABCDEFGHIJ' });

      expect(hits).toEqual([
        {
          filePath: path.join(outDir, 'chunk.js'),
          literal: 'G-ABCDEFGHIJ',
          envVar: 'NEXT_PUBLIC_GA_MEASUREMENT_ID',
        },
      ]);
    });
  });

  describe('run', () => {
    it('exits non-zero, naming the file and literal, on a hit (negative)', () => {
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit was called');
      });
      const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      fs.writeFileSync(path.join(outDir, 'index.html'), 'https://api.vilnacrm.com');

      const expectedMessage = `❌ ${path.join(outDir, 'index.html')}: forbidden literal ("api.vilnacrm.com")\n`;

      expect(() => run(outDir)).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]) === expectedMessage)).toBe(true);

      mockExit.mockRestore();
      stderr.mockRestore();
    });

    it('exits zero over a clean export (positive)', () => {
      const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
      fs.writeFileSync(path.join(outDir, 'index.html'), '<html>clean</html>');

      expect(() => run(outDir)).not.toThrow();
      expect(stdout.mock.calls.some(call => String(call[0]).includes('No build-time'))).toBe(true);

      stdout.mockRestore();
    });
  });
});
