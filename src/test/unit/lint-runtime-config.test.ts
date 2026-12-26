/**
 * Covers the REAL `scripts/lint-runtime-config.mjs` — the gate that scans a built
 * `out/` directory for a build-time env value or the legacy API origin leaking into
 * the static export (S19.1 T19.1.6, docs/runtime-config.md).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Sourced from the real module's types (scripts/lint-runtime-config.d.mts) rather than a
// hand-maintained interface, so a dropped or renamed export turns this suite's own `tsc`
// red instead of silently drifting out of sync with the script it covers.
type LintModule = typeof import('../../../scripts/lint-runtime-config.mjs');

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Builds a literal `${name}` reference without writing `${` in a plain string literal --
// ESLint's `no-template-curly-in-string` otherwise reads that as a forgotten template
// literal, even though these fixtures intentionally exercise an unresolved dotenv-style
// reference the gate must now refuse rather than expand.
function braceRef(name: string): string {
  return `${'$'}{${name}}`;
}

describe('lint-runtime-config script', () => {
  let scanOutDir: LintModule['scanOutDir'];
  let listFiles: LintModule['listFiles'];
  let run: LintModule['run'];
  let parseDotenv: LintModule['parseDotenv'];
  let hasDollar: LintModule['hasDollar'];
  let collectLeakCheckCandidates: LintModule['collectLeakCheckCandidates'];
  let PRODUCTION_ENV_FILES: LintModule['PRODUCTION_ENV_FILES'];
  let outDir: string;

  beforeAll(async () => {
    const lintModule: LintModule = await import('../../../scripts/lint-runtime-config.mjs');

    scanOutDir = lintModule.scanOutDir;
    listFiles = lintModule.listFiles;
    run = lintModule.run;
    parseDotenv = lintModule.parseDotenv;
    hasDollar = lintModule.hasDollar;
    collectLeakCheckCandidates = lintModule.collectLeakCheckCandidates;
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

    it.each([
      ['the prod flags host', 'fetch("https://flags.vilnacrm.com/x")', 'flags.vilnacrm.com'],
      ['the test flags host', 'fetch("https://flags.vilnacrmtest.com")', 'flags.vilnacrmtest.com'],
      ['a flags variable name', 'var h="NEXT_PUBLIC_FLAGS_KEY";', 'NEXT_PUBLIC_FLAGS'],
    ])('reports %s unconditionally (negative, S19.8b)', (_label, content, literal) => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), content);

      expect(scanOutDir(outDir, {})).toEqual([
        { filePath: path.join(outDir, 'chunk.js'), literal },
      ]);
    });

    it('accepts the runtime setting itself: its name and its empty value (positive)', () => {
      fs.writeFileSync(path.join(outDir, 'index.html'), '{"flagsUrl":""}');

      expect(scanOutDir(outDir, {})).toEqual([]);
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
      { envVar: 'NEXT_PUBLIC_FLAGS_URL', value: 'https://leaked-flags.example.com' },
    ];

    it('the fixtures above cover every LEAK_CHECK_ENV_VARS entry exactly once (boundary)', async () => {
      const lintModule: LintModule = await import('../../../scripts/lint-runtime-config.mjs');

      expect(LEAK_CHECK_FIXTURES.map(fixture => fixture.envVar).sort()).toEqual(
        [...lintModule.LEAK_CHECK_ENV_VARS].sort()
      );
    });

    it.each(LEAK_CHECK_FIXTURES)(
      'reports a leaked $envVar value only when it is an actual candidate (negative, #550 pass 6 item 5)',
      ({ envVar, value }) => {
        fs.writeFileSync(path.join(outDir, 'chunk.js'), `var u=${JSON.stringify(value)};`);

        const hits = scanOutDir(outDir, { [envVar]: [value] });

        expect(hits).toEqual([{ filePath: path.join(outDir, 'chunk.js'), literal: value, envVar }]);
      }
    );

    it('does not report a leak-check var with no candidates (boundary)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var u="https://leaked.example.com/graphql"');

      expect(scanOutDir(outDir, { NEXT_PUBLIC_GRAPHQL_API_URL: [] })).toEqual([]);
    });

    it('does not report an empty-string candidate (boundary)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var u="https://leaked.example.com/graphql"');

      expect(scanOutDir(outDir, { NEXT_PUBLIC_GRAPHQL_API_URL: [''] })).toEqual([]);
    });

    it.each([['0.1'], ['1'], ['en'], ['uk']])(
      'does not report a short scalar leak-check candidate %p, a near-guaranteed false positive (negative, #550 pass 4 item D)',
      value => {
        fs.writeFileSync(
          path.join(outDir, 'chunk.js'),
          `var n=${JSON.stringify(value)}; /* unrelated numeric literal */`
        );

        expect(scanOutDir(outDir, { NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: [value] })).toEqual([]);
      }
    );

    it('still reports a long host-like leak-check value with no scheme (positive, #550 pass 4 item D)', () => {
      fs.writeFileSync(path.join(outDir, 'chunk.js'), 'var u="leaked.example.com"');

      const hits = scanOutDir(outDir, { NEXT_PUBLIC_API_URL: ['leaked.example.com'] });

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

      const hits = scanOutDir(outDir, { NEXT_PUBLIC_GA_MEASUREMENT_ID: ['G-ABCDEFGHIJ'] });

      expect(hits).toEqual([
        {
          filePath: path.join(outDir, 'chunk.js'),
          literal: 'G-ABCDEFGHIJ',
          envVar: 'NEXT_PUBLIC_GA_MEASUREMENT_ID',
        },
      ]);
    });

    it('scans every distinct candidate for one var, not just the first (positive, #571 pass 13)', () => {
      fs.writeFileSync(path.join(outDir, 'a.js'), 'var u="https://from-env.example.com/graphql";');
      fs.writeFileSync(path.join(outDir, 'b.js'), 'var u="https://from-file.example.com/graphql";');

      const hits = scanOutDir(outDir, {
        NEXT_PUBLIC_GRAPHQL_API_URL: [
          'https://from-env.example.com/graphql',
          'https://from-file.example.com/graphql',
        ],
      });

      expect(hits.sort((a, b) => a.filePath.localeCompare(b.filePath))).toEqual([
        {
          filePath: path.join(outDir, 'a.js'),
          literal: 'https://from-env.example.com/graphql',
          envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL',
        },
        {
          filePath: path.join(outDir, 'b.js'),
          literal: 'https://from-file.example.com/graphql',
          envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL',
        },
      ]);
    });

    // #571 item 2: a candidate containing a `"`, a backslash or a newline is written into a
    // built bundle as a JS string literal's escaped body, not as its raw characters -- a
    // scan that only ever looked for the raw value would miss it.
    it('catches a leaked value only present in its JS-string-literal escaped form (positive, #571 item 2)', () => {
      const value = 'https://leaked.example.com/graphql?a="b"';
      const jsStringLiteral = JSON.stringify(value).slice(1, -1);
      expect(jsStringLiteral).not.toEqual(value);
      fs.writeFileSync(path.join(outDir, 'chunk.js'), `var u="${jsStringLiteral}";`);

      const hits = scanOutDir(outDir, { NEXT_PUBLIC_GRAPHQL_API_URL: [value] });

      expect(hits).toEqual([
        {
          filePath: path.join(outDir, 'chunk.js'),
          literal: jsStringLiteral,
          envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL',
        },
      ]);
    });

    it('catches both the raw and the JS-string-literal escaped form when they appear in different files (positive, #571 item 2)', () => {
      const value = 'https://leaked.example.com/graphql\\n?a="b"';
      const jsStringLiteral = JSON.stringify(value).slice(1, -1);
      fs.writeFileSync(path.join(outDir, 'raw.js'), `rawLiteral: ${value}`);
      fs.writeFileSync(path.join(outDir, 'escaped.js'), `var u="${jsStringLiteral}";`);

      const hits = scanOutDir(outDir, { NEXT_PUBLIC_GRAPHQL_API_URL: [value] });

      expect(hits.sort((a, b) => a.filePath.localeCompare(b.filePath))).toEqual([
        {
          filePath: path.join(outDir, 'escaped.js'),
          literal: jsStringLiteral,
          envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL',
        },
        {
          filePath: path.join(outDir, 'raw.js'),
          literal: value,
          envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL',
        },
      ]);
    });

    it('does not scan the JS-string-literal form a second time when a candidate has nothing to escape (boundary, #571 item 2)', () => {
      fs.writeFileSync(
        path.join(outDir, 'chunk.js'),
        'var u="https://leaked.example.com/graphql";'
      );

      const hits = scanOutDir(outDir, {
        NEXT_PUBLIC_GRAPHQL_API_URL: ['https://leaked.example.com/graphql'],
      });

      expect(hits).toEqual([
        {
          filePath: path.join(outDir, 'chunk.js'),
          literal: 'https://leaked.example.com/graphql',
          envVar: 'NEXT_PUBLIC_GRAPHQL_API_URL',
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

    it('parses duplicate keys, keeping the last occurrence (boundary)', () => {
      expect(
        parseDotenv(
          'NEXT_PUBLIC_API_URL=https://first.example.com\nNEXT_PUBLIC_API_URL=https://second.example.com'
        )
      ).toEqual({ NEXT_PUBLIC_API_URL: 'https://second.example.com' });
    });

    it('parses CRLF line endings the same as LF (positive, #571 pass 13)', () => {
      const contents =
        'NEXT_PUBLIC_API_URL=https://crlf.example.com\r\nNEXT_PUBLIC_GA_MEASUREMENT_ID=G-CRLF1234\r\n';

      expect(parseDotenv(contents)).toEqual({
        NEXT_PUBLIC_API_URL: 'https://crlf.example.com',
        NEXT_PUBLIC_GA_MEASUREMENT_ID: 'G-CRLF1234',
      });
    });

    it('parses a file starting with a UTF-8 BOM (boundary, #571 pass 13)', () => {
      const bom = '﻿';
      const contents = `${bom}NEXT_PUBLIC_API_URL=https://bom.example.com\n`;

      expect(parseDotenv(contents)).toEqual({ NEXT_PUBLIC_API_URL: 'https://bom.example.com' });
    });
  });

  describe('hasDollar', () => {
    it.each([
      ['a brace-delimited reference', braceRef('H')],
      ['a brace-delimited reference with a default value', braceRef('H:-default')],
      ['a bare $VAR reference', '$H'],
      ['a $1b-shaped reference the expansion regex this gate no longer has could not match', '$1b'],
    ])('fails closed on %s (negative, #571 pass 13)', (_label, value) => {
      expect(hasDollar(value)).toBe(true);
    });

    // #571 pass 14: `@next/env`'s `dotenv-expand` turns an escaped `\$` into a literal `$`
    // at build time, exactly like an unescaped one -- an escaped form is not a safe
    // carve-out and must fail closed too, never be waved through.
    it('fails closed on an escaped \\$ too (negative, #571 pass 14)', () => {
      expect(hasDollar('price: \\$5')).toBe(true);
    });

    it('fails closed on a doubly-escaped \\\\$X too (negative, #571 pass 14)', () => {
      expect(hasDollar('price: \\\\$X')).toBe(true);
    });

    it('does not fail closed on a value with no dollar sign at all (boundary)', () => {
      expect(hasDollar('https://plain.example.com')).toBe(false);
    });
  });

  describe('collectLeakCheckCandidates', () => {
    let cwd: string;

    beforeEach(() => {
      cwd = makeTempDir('lint-runtime-config-cwd-');
    });

    afterEach(() => {
      fs.rmSync(cwd, { recursive: true, force: true });
    });

    it('lists the four dotenv files scanned for candidates (boundary)', () => {
      expect(PRODUCTION_ENV_FILES).toEqual([
        '.env.production.local',
        '.env.local',
        '.env.production',
        '.env',
      ]);
    });

    it('returns an empty candidate list for every var when nothing sets any of them (boundary)', () => {
      const candidates = collectLeakCheckCandidates(cwd, {});

      for (const list of Object.values(candidates)) {
        expect(list).toEqual([]);
      }
    });

    it('reads a value declared only in .env.production (positive, #571 item 2)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_GRAPHQL_API_URL=https://leaked.example.com/graphql\n'
      );

      expect(collectLeakCheckCandidates(cwd, {}).NEXT_PUBLIC_GRAPHQL_API_URL).toEqual([
        'https://leaked.example.com/graphql',
      ]);
    });

    it('reads a value declared only in .env.local (positive, #571 pass 13)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.local'),
        'NEXT_PUBLIC_API_URL=https://local-override.example.com\n'
      );

      expect(collectLeakCheckCandidates(cwd, {}).NEXT_PUBLIC_API_URL).toEqual([
        'https://local-override.example.com',
      ]);
    });

    it('does not read a value declared only in .env.development (negative, #571 pass 13)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.development'),
        'NEXT_PUBLIC_API_URL=https://dev-only.example.com\n'
      );

      expect(collectLeakCheckCandidates(cwd, {}).NEXT_PUBLIC_API_URL).toEqual([]);
    });

    it('collects a value from every file that declares it, with no precedence merge (positive, #571 pass 13)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_API_URL=https://production.example.com\n'
      );
      fs.writeFileSync(path.join(cwd, '.env'), 'NEXT_PUBLIC_API_URL=https://base.example.com\n');

      expect((collectLeakCheckCandidates(cwd, {}).NEXT_PUBLIC_API_URL ?? []).sort()).toEqual(
        ['https://base.example.com', 'https://production.example.com'].sort()
      );
    });

    it('a value overridden by a higher-precedence file under the old design is still a candidate (positive, #571 pass 13)', () => {
      // Under the removed precedence merge, .env.production "won" and the .env value would
      // never have been scanned -- this is the exact regression #571 pass 13 fixes.
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_API_URL=https://production.example.com\n'
      );
      fs.writeFileSync(
        path.join(cwd, '.env'),
        'NEXT_PUBLIC_API_URL=https://overridden.example.com\n'
      );

      expect(collectLeakCheckCandidates(cwd, {}).NEXT_PUBLIC_API_URL).toContain(
        'https://overridden.example.com'
      );
    });

    it('includes the process.env value alongside any file-sourced values (positive)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_API_URL=https://production.example.com\n'
      );

      expect(
        (
          collectLeakCheckCandidates(cwd, {
            NEXT_PUBLIC_API_URL: 'https://env.example.com',
          }).NEXT_PUBLIC_API_URL ?? []
        ).sort()
      ).toEqual(['https://env.example.com', 'https://production.example.com'].sort());
    });

    it('de-duplicates an identical value seen from two sources (boundary)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_API_URL=https://same.example.com\n'
      );

      expect(
        collectLeakCheckCandidates(cwd, { NEXT_PUBLIC_API_URL: 'https://same.example.com' })
          .NEXT_PUBLIC_API_URL
      ).toEqual(['https://same.example.com']);
    });

    it.each([
      ['a brace-delimited reference', braceRef('MISSING')],
      ['a brace-delimited reference with a default value', braceRef('MISSING:-default')],
      ['a bare $VAR reference', '$MISSING'],
      ['a $1b-shaped reference', '$1b'],
    ])(
      'fails closed, naming the variable and the file, on %s in .env.production (negative, #571 pass 13)',
      (_label, value) => {
        fs.writeFileSync(
          path.join(cwd, '.env.production'),
          `NEXT_PUBLIC_API_URL=https://${value}/graphql\n`
        );

        expect(() => collectLeakCheckCandidates(cwd, {})).toThrow(/NEXT_PUBLIC_API_URL/);
        expect(() => collectLeakCheckCandidates(cwd, {})).toThrow(/\.env\.production/);
      }
    );

    // #571 pass 14: `@next/env`'s `dotenv-expand` turns `\$` into a literal `$` Next would
    // inline just the same as an unescaped one -- an escaped `\$` in a dotenv file is not a
    // safe carve-out and must fail closed too, naming the variable and the file.
    it('fails closed, naming the variable and the file, on an escaped \\$ in a dotenv file (negative, #571 pass 14)', () => {
      fs.writeFileSync(
        path.join(cwd, '.env.production'),
        'NEXT_PUBLIC_API_URL=https://example.com/\\$5\n'
      );

      expect(() => collectLeakCheckCandidates(cwd, {})).toThrow(/NEXT_PUBLIC_API_URL/);
      expect(() => collectLeakCheckCandidates(cwd, {})).toThrow(/\.env\.production/);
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

    it('exits non-zero on a value declared only in a fixture .env.local (negative, #571 pass 13)', () => {
      const cwd = makeTempDir('lint-runtime-config-run-cwd-');
      try {
        const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
          throw new Error('process.exit was called');
        });
        const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
        fs.writeFileSync(
          path.join(cwd, '.env.local'),
          'NEXT_PUBLIC_API_URL=https://local-leaked.example.com/api\n'
        );
        fs.writeFileSync(
          path.join(outDir, 'chunk.js'),
          'var u="https://local-leaked.example.com/api";'
        );

        expect(() => run(outDir, cwd)).toThrow('process.exit was called');
        expect(
          stderr.mock.calls.some(call =>
            String(call[0]).includes('NEXT_PUBLIC_API_URL value leaked into the bundle')
          )
        ).toBe(true);
        expect(mockExit).toHaveBeenCalledWith(1);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });

    it('resolves a relative outDir against the cwd parameter, not process.cwd() (positive, #571 pass 15)', () => {
      const tempCwd = makeTempDir('lint-runtime-config-relcwd-');
      try {
        const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
          throw new Error('process.exit was called');
        });
        const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
        const relativeDir = 'nested-out';
        fs.mkdirSync(path.join(tempCwd, relativeDir));
        fs.writeFileSync(path.join(tempCwd, relativeDir, 'chunk.js'), 'https://api.vilnacrm.com');
        const expectedPath = path.join(tempCwd, relativeDir, 'chunk.js');

        expect(() => run(relativeDir, tempCwd)).toThrow('process.exit was called');

        expect(stderr.mock.calls.some(call => String(call[0]).includes(expectedPath))).toBe(true);
        expect(mockExit).toHaveBeenCalledWith(1);
      } finally {
        fs.rmSync(tempCwd, { recursive: true, force: true });
      }
    });

    it('exits non-zero, naming the variable and the file, when a dotenv value contains an unescaped $ reference (negative, #571 pass 13)', () => {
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
              String(call[0]).includes('NEXT_PUBLIC_API_URL') &&
              String(call[0]).includes('.env.production')
          )
        ).toBe(true);
        expect(mockExit).toHaveBeenCalledWith(1);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });
  });
});
