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

type ExpandOutcome = { ok: true; value: string } | { ok: false; missingVar: string };

type LintModule = {
  FORBIDDEN_LITERALS: string[];
  LEAK_CHECK_ENV_VARS: string[];
  PRODUCTION_ENV_FILES: string[];
  listFiles: (dir: string) => string[];
  parseDotenv: (contents: string) => Record<string, string>;
  expandDotenvValue: (value: string, lookup: (name: string) => string | undefined) => ExpandOutcome;
  loadProductionDotenv: (
    cwd?: string,
    env?: Readonly<Record<string, string | undefined>>
  ) => Record<string, string | undefined>;
  scanOutDir: (
    outDir: string,
    env?: Readonly<Record<string, string | undefined>>,
    readFile?: (filePath: string) => string
  ) => LiteralHit[];
  run: (outDir?: string, cwd?: string) => void;
};

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Builds a literal `${name}` reference without writing `${` in a plain string literal --
// ESLint's `no-template-curly-in-string` otherwise reads that as a forgotten template
// literal, even though these fixtures intentionally exercise dotenv-expand's own syntax.
function braceRef(name: string): string {
  return `${'$'}{${name}}`;
}

describe('lint-runtime-config script', () => {
  let scanOutDir: LintModule['scanOutDir'];
  let listFiles: LintModule['listFiles'];
  let run: LintModule['run'];
  let parseDotenv: LintModule['parseDotenv'];
  let expandDotenvValue: LintModule['expandDotenvValue'];
  let loadProductionDotenv: LintModule['loadProductionDotenv'];
  let PRODUCTION_ENV_FILES: LintModule['PRODUCTION_ENV_FILES'];
  let outDir: string;

  beforeAll(async () => {
    const lintModule: LintModule =
      (await import('../../../scripts/lint-runtime-config.mjs')) as unknown as LintModule;

    scanOutDir = lintModule.scanOutDir;
    listFiles = lintModule.listFiles;
    run = lintModule.run;
    parseDotenv = lintModule.parseDotenv;
    expandDotenvValue = lintModule.expandDotenvValue;
    loadProductionDotenv = lintModule.loadProductionDotenv;
    PRODUCTION_ENV_FILES = lintModule.PRODUCTION_ENV_FILES;
  });

  beforeEach(() => {
    outDir = makeTempDir('lint-runtime-config-out-');
  });

  afterEach(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
    // A test that fails before its own explicit `.mockRestore()` call would
    // otherwise leak a mocked `process.exit`/stdout/stderr into later tests.
    jest.restoreAllMocks();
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

    it('reports the removed NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME variable name unconditionally (negative, #571 item 2)', () => {
      fs.writeFileSync(
        path.join(outDir, 'chunk.js'),
        'var h="NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME";'
      );

      const hits = scanOutDir(outDir, {});

      expect(hits).toEqual([
        {
          filePath: path.join(outDir, 'chunk.js'),
          literal: 'NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER',
        },
      ]);
    });

    it('reports the removed aws-cf-cd- continuous-deployment header name unconditionally (negative, #571 item 2)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var h="aws-cf-cd-staging";');

      const hits = scanOutDir(outDir, {});

      expect(hits).toEqual([{ filePath: path.join(outDir, 'chunk.js'), literal: 'aws-cf-cd-' }]);
    });

    // Every LEAK_CHECK_ENV_VARS entry, not just one, must actually trip the
    // detector; NEXT_PUBLIC_DEVELOPMENT_API_URL and NEXT_PUBLIC_SENTRY_DSN had no
    // coverage at all before #550 pass 6 item 5 (both are URL-shaped, like the
    // other leak-check vars; the sample rate uses a long decimal since a realistic
    // short one, e.g. "0.25", is deliberately below the false-positive floor).
    const LEAK_CHECK_FIXTURES: ReadonlyArray<{ envVar: string; value: string }> = [
      { envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL', value: 'https://leaked.example.com/graphql' },
      { envVar: 'NEXT_PUBLIC_API_URL', value: 'https://leaked.example.com/api' },
      { envVar: 'NEXT_PUBLIC_DEVELOPMENT_API_URL', value: 'https://leaked-dev.example.com/api' },
      { envVar: 'NEXT_PUBLIC_SENTRY_DSN', value: 'https://examplekey@o0.ingest.sentry.io/1' },
      { envVar: 'NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE', value: '0.123456789' },
      { envVar: 'NEXT_PUBLIC_GA_MEASUREMENT_ID', value: 'G-ABCDEFGHIJ' },
    ];

    it('the fixtures above cover every LEAK_CHECK_ENV_VARS entry exactly once (boundary)', async () => {
      const lintModule: LintModule =
        (await import('../../../scripts/lint-runtime-config.mjs')) as unknown as LintModule;

      expect(LEAK_CHECK_FIXTURES.map(fixture => fixture.envVar).sort()).toEqual(
        [...lintModule.LEAK_CHECK_ENV_VARS].sort()
      );
    });

    it.each(LEAK_CHECK_FIXTURES)(
      'reports a leaked $envVar value only when the build env still sets it (negative, #550 pass 6 item 5)',
      ({ envVar, value }) => {
        fs.writeFileSync(path.join(outDir, 'chunk.js'), `var u=${JSON.stringify(value)};`);

        const hits = scanOutDir(outDir, { [envVar]: value });

        expect(hits).toEqual([{ filePath: path.join(outDir, 'chunk.js'), literal: value, envVar }]);
      }
    );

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

  describe('parseDotenv', () => {
    it('parses unquoted, single-quoted and double-quoted KEY=value lines (positive)', () => {
      const contents = [
        'NEXT_PUBLIC_API_URL=https://plain.example.com',
        "NEXT_PUBLIC_GA_MEASUREMENT_ID='G-SINGLE1234'",
        'NEXT_PUBLIC_SENTRY_DSN="https://double.example.com/dsn"',
      ].join('\n');

      expect(parseDotenv(contents)).toEqual({
        NEXT_PUBLIC_API_URL: 'https://plain.example.com',
        NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-SINGLE1234',
        NEXT_PUBLIC_SENTRY_DSN: 'https://double.example.com/dsn',
      });
    });

    it('ignores blank lines and whole-line comments (boundary)', () => {
      const contents = '\n# a comment\n   \nNEXT_PUBLIC_API_URL=https://plain.example.com\n';

      expect(parseDotenv(contents)).toEqual({ NEXT_PUBLIC_API_URL: 'https://plain.example.com' });
    });

    it('strips an inline comment from an unquoted value (positive)', () => {
      expect(parseDotenv('NEXT_PUBLIC_API_URL=https://plain.example.com # prod')).toEqual({
        NEXT_PUBLIC_API_URL: 'https://plain.example.com',
      });
    });

    it('keeps a quoted value as literal, including a `#` inside it (negative)', () => {
      expect(parseDotenv('NEXT_PUBLIC_API_URL="https://plain.example.com#fragment"')).toEqual({
        NEXT_PUBLIC_API_URL: 'https://plain.example.com#fragment',
      });
    });

    it('resolves \\n and \\r escapes only inside a double-quoted value (positive)', () => {
      expect(parseDotenv('NEXT_PUBLIC_API_URL="line1\\nline2"')).toEqual({
        NEXT_PUBLIC_API_URL: 'line1\nline2',
      });
    });

    it('does not resolve escapes inside a single-quoted value (negative)', () => {
      expect(parseDotenv("NEXT_PUBLIC_API_URL='line1\\nline2'")).toEqual({
        NEXT_PUBLIC_API_URL: 'line1\\nline2',
      });
    });

    it('resolves a leading `export` keyword (positive)', () => {
      expect(parseDotenv('export NEXT_PUBLIC_API_URL=https://plain.example.com')).toEqual({
        NEXT_PUBLIC_API_URL: 'https://plain.example.com',
      });
    });

    it('skips a line with no `=` rather than guessing a key (boundary)', () => {
      expect(parseDotenv('this is not an assignment')).toEqual({});
    });

    it('keeps a quoted value literal and drops a trailing comment outside the quotes (positive, #571 item 1)', () => {
      expect(parseDotenv('NEXT_PUBLIC_API_URL="https://x.example.com" # c')).toEqual({
        NEXT_PUBLIC_API_URL: 'https://x.example.com',
      });
    });

    it('parses the colon form of an assignment, matching real dotenv (positive, #571 item 1)', () => {
      expect(parseDotenv('NEXT_PUBLIC_API_URL: https://plain.example.com')).toEqual({
        NEXT_PUBLIC_API_URL: 'https://plain.example.com',
      });
    });

    it('reads a double-quoted value to its closing quote across physical lines (positive, #571 item 1)', () => {
      const contents =
        'NEXT_PUBLIC_API_URL="line1\nline2"\nNEXT_PUBLIC_GA_MEASUREMENT_ID=G-AFTER1234';

      expect(parseDotenv(contents)).toEqual({
        NEXT_PUBLIC_API_URL: 'line1\nline2',
        NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-AFTER1234',
      });
    });
  });

  describe('expandDotenvValue', () => {
    it('expands a brace-delimited VAR reference the lookup resolves (positive, #571 item 1)', () => {
      const value = `https://${braceRef('H')}/graphql`;

      expect(
        expandDotenvValue(value, name => (name === 'H' ? 'host.example.com' : undefined))
      ).toEqual({
        ok: true,
        value: 'https://host.example.com/graphql',
      });
    });

    it('expands a bare $VAR reference the lookup resolves (positive, #571 item 1)', () => {
      expect(
        expandDotenvValue('https://$H/graphql', name =>
          name === 'H' ? 'host.example.com' : undefined
        )
      ).toEqual({ ok: true, value: 'https://host.example.com/graphql' });
    });

    it('fails closed, naming the unresolved variable, when the lookup cannot resolve it (negative, #571 item 1)', () => {
      const value = `https://${braceRef('H')}/graphql`;

      expect(expandDotenvValue(value, () => undefined)).toEqual({
        ok: false,
        missingVar: 'H',
      });
    });

    it('returns a value with no reference unchanged (boundary)', () => {
      expect(expandDotenvValue('https://plain.example.com', () => undefined)).toEqual({
        ok: true,
        value: 'https://plain.example.com',
      });
    });

    it('fails closed instead of looping forever when a lookup keeps returning the same unresolved reference (boundary, #571 item 1)', () => {
      const value = braceRef('H');

      expect(expandDotenvValue(value, () => value)).toEqual({ ok: false, missingVar: 'H' });
    });
  });

  describe('loadProductionDotenv', () => {
    let cwd: string;

    beforeEach(() => {
      cwd = makeTempDir('lint-runtime-config-cwd-');
    });

    afterEach(() => {
      fs.rmSync(cwd, { recursive: true, force: true });
    });

    it('lists the real next build production precedence (boundary)', () => {
      expect(PRODUCTION_ENV_FILES).toEqual([
        '.env.production.local',
        '.env.local',
        '.env.production',
        '.env',
      ]);
    });

    it('reads a value declared only in .env.production (positive, #571 item 2)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_GRAPHQL_API_URL=https://leaked.example.com/graphql\n'
      );

      expect(loadProductionDotenv(cwd, {}).NEXT_PUBLIC_GRAPHQL_API_URL).toBe(
        'https://leaked.example.com/graphql'
      );
    });

    it('falls back to .env when .env.production declares nothing (positive)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env'),
        'NEXT_PUBLIC_API_URL=https://fallback.example.com\n'
      );

      expect(loadProductionDotenv(cwd, {}).NEXT_PUBLIC_API_URL).toBe(
        'https://fallback.example.com'
      );
    });

    it('prefers .env.production over .env for the same key (positive)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_API_URL=https://production.example.com\n'
      );
      fs.writeFileSync(path.join(cwd, '.env'), 'NEXT_PUBLIC_API_URL=https://base.example.com\n');

      expect(loadProductionDotenv(cwd, {}).NEXT_PUBLIC_API_URL).toBe(
        'https://production.example.com'
      );
    });

    it('lets the real process environment override every dotenv file (negative)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_API_URL=https://production.example.com\n'
      );

      expect(
        loadProductionDotenv(cwd, { NEXT_PUBLIC_API_URL: 'https://env-wins.example.com' })
          .NEXT_PUBLIC_API_URL
      ).toBe('https://env-wins.example.com');
    });

    it('returns an empty merge when no dotenv file exists under cwd (boundary)', () => {
      expect(loadProductionDotenv(cwd, {})).toEqual({});
    });

    it('expands a brace-delimited VAR / bare $VAR reference against the merged dotenv map (positive, #571 item 1)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        ['H=host.example.com', `NEXT_PUBLIC_API_URL=https://${braceRef('H')}/graphql`].join('\n')
      );

      expect(loadProductionDotenv(cwd, {}).NEXT_PUBLIC_API_URL).toBe(
        'https://host.example.com/graphql'
      );
    });

    it('lets process.env win over the dotenv map for a referenced variable (negative, #571 item 1)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        ['H=host.example.com', `NEXT_PUBLIC_API_URL=https://${braceRef('H')}/graphql`].join('\n')
      );

      expect(loadProductionDotenv(cwd, { H: 'env-wins.example.com' }).NEXT_PUBLIC_API_URL).toBe(
        'https://env-wins.example.com/graphql'
      );
    });

    it('fails closed, naming the variable, when a leak-check var references an undefined variable (negative, #571 item 1)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        `NEXT_PUBLIC_API_URL=https://${braceRef('MISSING')}/graphql\n`
      );

      expect(() => loadProductionDotenv(cwd, {})).toThrow(/NEXT_PUBLIC_API_URL/);
      expect(() => loadProductionDotenv(cwd, {})).toThrow(/MISSING/);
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
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    it('exits zero over a clean export (positive)', () => {
      const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
      fs.writeFileSync(path.join(outDir, 'index.html'), '<html>clean</html>');

      expect(() => run(outDir)).not.toThrow();
      expect(stdout.mock.calls.some(call => String(call[0]).includes('No build-time'))).toBe(true);
    });

    it('exits non-zero, naming OUT_DIR, when it does not exist (negative, #550 pass 6 item 4)', () => {
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit was called');
      });
      const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const missingDir = path.join(outDir, 'missing');

      expect(() => run(missingDir)).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]).includes(missingDir))).toBe(true);
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    it('exits non-zero, naming OUT_DIR, when it is a file rather than a directory (negative, #550 pass 6 item 4)', () => {
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit was called');
      });
      const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const fileNotDir = path.join(outDir, 'not-a-directory');
      fs.writeFileSync(fileNotDir, 'not a directory');

      expect(() => run(fileNotDir)).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]).includes(fileNotDir))).toBe(true);
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    it('exits non-zero on a value declared only in a fixture .env.production, not process.env (negative, #571 item 2)', () => {
      const cwd = makeTempDir('lint-runtime-config-run-cwd-');
      try {
        const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
          throw new Error('process.exit was called');
        });
        const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
        fs.writeFileSync(
          path.join(cwd, '.env.production'),
          'NEXT_PUBLIC_GRAPHQL_API_URL=https://leaked.example.com/graphql\n'
        );
        fs.writeFileSync(
          path.join(outDir, 'chunk.js'),
          'var u="https://leaked.example.com/graphql";'
        );

        expect(() => run(outDir, cwd)).toThrow('process.exit was called');
        expect(
          stderr.mock.calls.some(call =>
            String(call[0]).includes('NEXT_PUBLIC_GRAPHQL_API_URL value leaked into the bundle')
          )
        ).toBe(true);
        expect(mockExit).toHaveBeenCalledWith(1);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });

    it('exits non-zero, naming the variable, when a dotenv expansion cannot be resolved (negative, #571 item 1)', () => {
      const cwd = makeTempDir('lint-runtime-config-run-cwd-');
      try {
        const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
          throw new Error('process.exit was called');
        });
        const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
        fs.writeFileSync(
          path.join(cwd, '.env.production'),
          `NEXT_PUBLIC_API_URL=https://${braceRef('MISSING')}/graphql\n`
        );
        fs.writeFileSync(path.join(outDir, 'chunk.js'), 'ok');

        expect(() => run(outDir, cwd)).toThrow('process.exit was called');
        expect(
          stderr.mock.calls.some(
            call =>
              String(call[0]).includes('NEXT_PUBLIC_API_URL') && String(call[0]).includes('MISSING')
          )
        ).toBe(true);
        expect(mockExit).toHaveBeenCalledWith(1);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });
  });
});
