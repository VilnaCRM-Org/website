/**
 * Covers the REAL `scripts/render-runtime-config.mjs` — the container-start init step
 * that rewrites the single runtime-config data block in every document of a built
 * static export (S19.1, docs/runtime-config.md). Drives it against a fixture `out/`
 * tree created fresh per test, never the committed (gitignored) `out/`.
 *
 * Scenario classes: positive (two distinct runtime configurations render two distinct
 * sets of documents from the same source tree — "one image, two environments"),
 * negative (a missing required value exits non-zero naming it, a document with zero or
 * two data blocks fails naming the file), boundary (a value containing `</script>`
 * round-trips through exactly one data block, `emptyDir` semantics clear stale target
 * content).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface RuntimeConfig {
  graphqlApiUrl: string;
  sentryDsn: string;
  sentryTracesSampleRate: number | '';
  analyticsId: string;
  tracePropagationTargets: string[];
  signUpEnabled: boolean;
  swaggerRequestsEnabled: boolean;
  flagsUrl: string;
}

interface RunOptions {
  sourceDir?: string;
  targetDir?: string;
  configFile?: string;
  env?: Readonly<Record<string, string | undefined>>;
}

type RenderModule = {
  buildRuntimeConfigFromEnv: (env?: Readonly<Record<string, string | undefined>>) => RuntimeConfig;
  assertSafeTargetDir: (sourceDir: string, targetDir: string) => void;
  assertNoProductionLoopback: (
    config: RuntimeConfig,
    env: Readonly<Record<string, string | undefined>>
  ) => void;
  renderToTarget: (sourceDir: string, targetDir: string, config: RuntimeConfig) => number;
  readConfigFile: (filePath: string) => {
    candidate: Record<string, unknown>;
    environment: string | undefined;
  };
  parseCliArgs: (argv: string[]) => {
    sourceDir?: string;
    targetDir?: string;
    configFile?: string;
  };
  main: (argv: string[], env?: Readonly<Record<string, string | undefined>>) => void;
  listHtmlFiles: (dir: string) => string[];
  countRuntimeConfigBlocks: (html: string) => number;
  renderDocument: (html: string, config: RuntimeConfig, filePath: string) => string;
  renderAll: (targetDir: string, config: RuntimeConfig) => number;
  run: (options?: RunOptions) => void;
};

const BLOCK_ID = 'runtime-config';

const NEUTRAL_CONFIG: RuntimeConfig = {
  graphqlApiUrl: 'https://api.example.com/graphql',
  sentryDsn: '',
  sentryTracesSampleRate: '',
  analyticsId: '',
  tracePropagationTargets: [],
  signUpEnabled: false,
  swaggerRequestsEnabled: false,
  flagsUrl: '',
};

function htmlWithBlocks(blockCount: number, innerJson = '{}'): string {
  const block = `<script type="application/json" id="${BLOCK_ID}">${innerJson}</script>`;
  return `<!doctype html><html><head>${block.repeat(blockCount)}</head><body>ok</body></html>`;
}

function readJsonBlock(html: string): unknown {
  const match = new RegExp(`id="${BLOCK_ID}"[^>]*>([\\s\\S]*?)</script>`).exec(html);
  if (!match?.[1]) {
    throw new Error('no runtime-config block found');
  }
  return JSON.parse(match[1]);
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('render-runtime-config script', () => {
  let buildRuntimeConfigFromEnv: RenderModule['buildRuntimeConfigFromEnv'];
  let assertSafeTargetDir: RenderModule['assertSafeTargetDir'];
  let assertNoProductionLoopback: RenderModule['assertNoProductionLoopback'];
  let renderToTarget: RenderModule['renderToTarget'];
  let readConfigFile: RenderModule['readConfigFile'];
  let parseCliArgs: RenderModule['parseCliArgs'];
  let main: RenderModule['main'];
  let listHtmlFiles: RenderModule['listHtmlFiles'];
  let countRuntimeConfigBlocks: RenderModule['countRuntimeConfigBlocks'];
  let renderDocument: RenderModule['renderDocument'];
  let renderAll: RenderModule['renderAll'];
  let run: RenderModule['run'];

  let sourceDir: string;
  let targetDirs: string[];

  beforeAll(async () => {
    const renderModule: RenderModule =
      (await import('../../../scripts/render-runtime-config.mjs')) as unknown as RenderModule;

    buildRuntimeConfigFromEnv = renderModule.buildRuntimeConfigFromEnv;
    assertSafeTargetDir = renderModule.assertSafeTargetDir;
    assertNoProductionLoopback = renderModule.assertNoProductionLoopback;
    renderToTarget = renderModule.renderToTarget;
    readConfigFile = renderModule.readConfigFile;
    parseCliArgs = renderModule.parseCliArgs;
    main = renderModule.main;
    listHtmlFiles = renderModule.listHtmlFiles;
    countRuntimeConfigBlocks = renderModule.countRuntimeConfigBlocks;
    renderDocument = renderModule.renderDocument;
    renderAll = renderModule.renderAll;
    run = renderModule.run;
  });

  beforeEach(() => {
    sourceDir = makeTempDir('runtime-config-source-');
    targetDirs = [];
    fs.writeFileSync(path.join(sourceDir, 'index.html'), htmlWithBlocks(1));
    fs.mkdirSync(path.join(sourceDir, 'nested'));
    fs.writeFileSync(path.join(sourceDir, 'nested', 'page.html'), htmlWithBlocks(1));
    fs.writeFileSync(path.join(sourceDir, 'asset.js'), 'console.log(1);');
  });

  afterEach(() => {
    fs.rmSync(sourceDir, { recursive: true, force: true });
    for (const dir of targetDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTargetDir(): string {
    const dir = makeTempDir('runtime-config-target-');
    targetDirs.push(dir);
    return dir;
  }

  describe('buildRuntimeConfigFromEnv', () => {
    it('reads every RUNTIME_* variable (positive)', () => {
      expect(
        buildRuntimeConfigFromEnv({
          RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
          RUNTIME_SENTRY_DSN: 'https://key@sentry.example.com/1',
          RUNTIME_SENTRY_TRACES_SAMPLE_RATE: '0.25',
          RUNTIME_ANALYTICS_ID: 'G-ABC123',
          RUNTIME_TRACE_PROPAGATION_TARGETS: 'https://a.example.com, https://b.example.com',
          RUNTIME_SIGN_UP_ENABLED: 'true',
          RUNTIME_SWAGGER_REQUESTS_ENABLED: 'true',
          RUNTIME_FLAGS_URL: 'https://flags.example.com',
        })
      ).toEqual({
        graphqlApiUrl: 'https://api.example.com/graphql',
        sentryDsn: 'https://key@sentry.example.com/1',
        sentryTracesSampleRate: 0.25,
        analyticsId: 'G-ABC123',
        tracePropagationTargets: ['https://a.example.com', 'https://b.example.com'],
        signUpEnabled: true,
        swaggerRequestsEnabled: true,
        flagsUrl: 'https://flags.example.com',
      });
    });

    it('defaults every optional field to empty when unset (boundary)', () => {
      expect(buildRuntimeConfigFromEnv({})).toEqual({
        graphqlApiUrl: '',
        sentryDsn: '',
        sentryTracesSampleRate: '',
        analyticsId: '',
        tracePropagationTargets: [],
        signUpEnabled: false,
        swaggerRequestsEnabled: false,
        flagsUrl: '',
      });
    });
  });

  describe('renderToTarget', () => {
    it('renders the source tree into an emptied target directory (positive)', () => {
      const targetDir = makeTargetDir();
      fs.writeFileSync(path.join(targetDir, 'stale.html'), 'stale');

      const count = renderToTarget(sourceDir, targetDir, NEUTRAL_CONFIG);

      expect(count).toBe(2);
      expect(fs.existsSync(path.join(targetDir, 'stale.html'))).toBe(false);
      expect(fs.existsSync(path.join(targetDir, 'asset.js'))).toBe(true);
      expect(fs.existsSync(path.join(targetDir, 'nested', 'page.html'))).toBe(true);
      expect(fs.readdirSync(targetDir).sort()).toEqual(['asset.js', 'index.html', 'nested']);
    });

    it('never modifies the source tree (positive)', () => {
      const before = fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8');

      renderToTarget(sourceDir, makeTargetDir(), NEUTRAL_CONFIG);

      expect(fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8')).toBe(before);
      expect(fs.readdirSync(sourceDir).sort()).toEqual(['asset.js', 'index.html', 'nested']);
    });

    it('creates the target directory and any missing parents when none of them exist yet (boundary, #550 pass 6 item 2)', () => {
      const targetParent = makeTargetDir();
      const targetDir = path.join(targetParent, 'nested', 'deep');

      renderToTarget(sourceDir, targetDir, NEUTRAL_CONFIG);

      expect(fs.existsSync(path.join(targetDir, 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(targetDir, 'nested', 'page.html'))).toBe(true);
    });

    it('replaces a stale staging directory left by a crashed earlier run (boundary)', () => {
      const targetDir = makeTargetDir();
      fs.mkdirSync(path.join(targetDir, '.runtime-config-staging'));
      fs.writeFileSync(path.join(targetDir, '.runtime-config-staging', 'junk.txt'), 'junk');

      renderToTarget(sourceDir, targetDir, NEUTRAL_CONFIG);

      expect(fs.readdirSync(targetDir).sort()).toEqual(['asset.js', 'index.html', 'nested']);
    });

    it('leaves the target untouched when a document fails to render (negative, atomic)', () => {
      const targetDir = makeTargetDir();
      fs.writeFileSync(path.join(targetDir, 'live.html'), 'live');
      fs.writeFileSync(path.join(sourceDir, 'broken.html'), '<html>no block</html>');

      expect(() => renderToTarget(sourceDir, targetDir, NEUTRAL_CONFIG)).toThrow(/broken\.html/);

      expect(fs.readdirSync(targetDir)).toEqual(['live.html']);
      expect(fs.readFileSync(path.join(targetDir, 'live.html'), 'utf8')).toBe('live');
    });

    it('rejects an unsafe target without touching the source (negative)', () => {
      const unsafeTarget = path.join(sourceDir, 'nested');
      const before = fs.readdirSync(path.join(sourceDir, 'nested')).sort();

      expect(() => renderToTarget(sourceDir, unsafeTarget, NEUTRAL_CONFIG)).toThrow(
        /must not be inside the source directory/
      );

      expect(fs.readdirSync(path.join(sourceDir, 'nested')).sort()).toEqual(before);
    });

    it('exits non-zero naming a missing source directory (negative)', () => {
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit was called');
      });
      const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const targetDir = makeTargetDir();

      expect(() =>
        renderToTarget(path.join(sourceDir, 'missing'), targetDir, NEUTRAL_CONFIG)
      ).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]).includes('Source directory'))).toBe(
        true
      );
      expect(mockExit).toHaveBeenCalledWith(1);

      mockExit.mockRestore();
      stderr.mockRestore();
    });
  });

  describe('readConfigFile (#580)', () => {
    function writeConfig(content: string): string {
      const file = path.join(makeTargetDir(), 'runtime-config.json');
      fs.writeFileSync(file, content);
      return file;
    }

    it('reads the fields and defaults the optional ones (positive)', () => {
      const file = writeConfig(
        JSON.stringify({ graphqlApiUrl: 'https://api.example.com/graphql' })
      );

      expect(readConfigFile(file)).toEqual({
        candidate: {
          graphqlApiUrl: 'https://api.example.com/graphql',
          sentryDsn: '',
          sentryTracesSampleRate: '',
          analyticsId: '',
          tracePropagationTargets: [],
          signUpEnabled: false,
          swaggerRequestsEnabled: false,
          flagsUrl: '',
        },
        environment: undefined,
      });
    });

    it('splits the guard-only `environment` key from the rendered fields (positive)', () => {
      const file = writeConfig(
        JSON.stringify({ graphqlApiUrl: 'https://a.example.com/g', environment: 'production' })
      );

      const { candidate, environment } = readConfigFile(file);

      expect(environment).toBe('production');
      expect(candidate).not.toHaveProperty('environment');
    });

    it('does not coerce values: a wrong type survives for the schema to reject (boundary)', () => {
      const file = writeConfig(
        JSON.stringify({ graphqlApiUrl: 'https://a.example.com/g', sentryTracesSampleRate: '0.5' })
      );

      expect(readConfigFile(file).candidate.sentryTracesSampleRate).toBe('0.5');
    });

    it('throws naming the file when it is missing (negative)', () => {
      expect(() => readConfigFile(path.join(sourceDir, 'nope.json'))).toThrow(
        /Cannot read runtime config file ".*nope\.json"/
      );
    });

    it('throws when the file is not valid JSON (negative)', () => {
      expect(() => readConfigFile(writeConfig('{not json'))).toThrow(/Cannot read runtime config/);
    });

    it.each(['null', '[]', '"text"', '3'])(
      'throws when the JSON document is not an object: %s (negative)',
      content => {
        expect(() => readConfigFile(writeConfig(content))).toThrow(/must contain a JSON object/);
      }
    );

    it('throws naming every unknown key (negative — fail closed)', () => {
      const file = writeConfig(
        JSON.stringify({ graphqlApiUrl: 'https://a.example.com/g', typo: 1, other: 2 })
      );

      expect(() => readConfigFile(file)).toThrow(/unknown key\(s\): typo, other/);
    });

    it('throws when `environment` is not a string (negative)', () => {
      const file = writeConfig(JSON.stringify({ graphqlApiUrl: 'x', environment: 1 }));

      expect(() => readConfigFile(file)).toThrow(/"environment" must be a string/);
    });
  });

  describe('parseCliArgs (#580)', () => {
    it('reads the legacy positional source and dest (positive)', () => {
      expect(parseCliArgs(['out', '/site'])).toEqual({
        sourceDir: 'out',
        targetDir: '/site',
        configFile: undefined,
      });
    });

    it('reads every flag in both `--flag value` and `--flag=value` forms (positive)', () => {
      expect(
        parseCliArgs(['--source', 'out', '--dest=/site', '--config-file', '/etc/c.json'])
      ).toEqual({ sourceDir: 'out', targetDir: '/site', configFile: '/etc/c.json' });
    });

    it('keeps `=` characters inside an inline value (boundary)', () => {
      expect(parseCliArgs(['--config-file=/etc/a=b.json']).configFile).toBe('/etc/a=b.json');
    });

    it('lets a flag beat a positional (boundary)', () => {
      expect(parseCliArgs(['a', 'b', '--source', 'c', '--dest', 'd'])).toMatchObject({
        sourceDir: 'c',
        targetDir: 'd',
      });
    });

    it('returns all undefined for no arguments (boundary)', () => {
      expect(parseCliArgs([])).toEqual({
        sourceDir: undefined,
        targetDir: undefined,
        configFile: undefined,
      });
    });

    it('throws on an unknown flag (negative)', () => {
      expect(() => parseCliArgs(['--bogus', 'x'])).toThrow(/Unknown option "--bogus"/);
    });

    it.each([[['--dest']], [['--dest=']], [['--dest', '--source', 'x']]])(
      'throws when a flag has no value: %j (negative)',
      argv => {
        expect(() => parseCliArgs(argv)).toThrow(/requires a value/);
      }
    );

    it('throws on extra positional arguments (negative)', () => {
      expect(() => parseCliArgs(['a', 'b', 'c', 'd'])).toThrow(
        /Unexpected extra argument\(s\): c d/
      );
    });
  });

  describe('listHtmlFiles', () => {
    it('finds every .html file recursively, ignoring other extensions (positive/boundary)', () => {
      expect(listHtmlFiles(sourceDir).sort()).toEqual(
        [path.join(sourceDir, 'index.html'), path.join(sourceDir, 'nested', 'page.html')].sort()
      );
    });
  });

  describe('renderDocument', () => {
    it('rewrites the single data block with the validated config (positive)', () => {
      const rendered = renderDocument(htmlWithBlocks(1), NEUTRAL_CONFIG, 'index.html');

      expect(countRuntimeConfigBlocks(rendered)).toBe(1);
      expect(readJsonBlock(rendered)).toEqual(NEUTRAL_CONFIG);
    });

    it('throws, naming the file, when the document has no data block (negative)', () => {
      expect(() => renderDocument('<html></html>', NEUTRAL_CONFIG, 'index.html')).toThrow(
        /index\.html.*found 0/
      );
    });

    it('throws, naming the file, when the document has two data blocks (negative)', () => {
      expect(() => renderDocument(htmlWithBlocks(2), NEUTRAL_CONFIG, 'index.html')).toThrow(
        /index\.html.*found 2/
      );
    });

    it('round-trips a value containing "</script>" through exactly one data block (boundary)', () => {
      const configWithScriptTag: RuntimeConfig = {
        ...NEUTRAL_CONFIG,
        sentryDsn: '</script><script>alert(1)</script>',
      };

      const rendered = renderDocument(htmlWithBlocks(1), configWithScriptTag, 'index.html');

      expect(countRuntimeConfigBlocks(rendered)).toBe(1);
      expect(readJsonBlock(rendered)).toEqual(configWithScriptTag);
    });
  });

  describe('renderAll', () => {
    it('renders every HTML document under the target directory (positive)', () => {
      const targetDir = makeTargetDir();
      fs.cpSync(sourceDir, targetDir, { recursive: true });

      const count = renderAll(targetDir, NEUTRAL_CONFIG);

      expect(count).toBe(2);
      expect(readJsonBlock(fs.readFileSync(path.join(targetDir, 'index.html'), 'utf8'))).toEqual(
        NEUTRAL_CONFIG
      );
      expect(
        readJsonBlock(fs.readFileSync(path.join(targetDir, 'nested', 'page.html'), 'utf8'))
      ).toEqual(NEUTRAL_CONFIG);
    });

    it('throws when the target directory has no HTML documents (negative)', () => {
      const targetDir = makeTargetDir();

      expect(() => renderAll(targetDir, NEUTRAL_CONFIG)).toThrow(/No HTML documents found/);
    });
  });

  describe('assertSafeTargetDir (#550 pass 4 item C)', () => {
    it('allows a sibling target directory (positive)', () => {
      const targetDir = makeTargetDir();

      expect(() => assertSafeTargetDir(sourceDir, targetDir)).not.toThrow();
    });

    it('rejects an empty target dir (boundary)', () => {
      expect(() => assertSafeTargetDir(sourceDir, '')).toThrow(/empty/);
    });

    it('rejects "." as the target dir (boundary)', () => {
      expect(() => assertSafeTargetDir(sourceDir, '.')).toThrow(/current directory/);
    });

    it('rejects a target dir equal to the source dir (negative)', () => {
      expect(() => assertSafeTargetDir(sourceDir, sourceDir)).toThrow(/equal/);
    });

    it('rejects a target dir that contains the source dir (negative)', () => {
      expect(() => assertSafeTargetDir(path.join(sourceDir, 'nested'), sourceDir)).toThrow(
        /contain/
      );
    });

    it('rejects a target dir inside the source dir (negative)', () => {
      expect(() => assertSafeTargetDir(sourceDir, path.join(sourceDir, 'nested'))).toThrow(
        /inside/
      );
    });

    it('rejects a literal "..rendered" child of the source dir as inside it, not as a traversal escape (negative, #550 pass 6 item 2)', () => {
      const dotRenderedChild = path.join(sourceDir, '..rendered');
      fs.mkdirSync(dotRenderedChild);

      expect(() => assertSafeTargetDir(sourceDir, dotRenderedChild)).toThrow(/inside/);
    });

    it('rejects a symlink aliasing the target dir to the source dir, before anything is deleted (negative, #550 pass 6 item 2)', () => {
      const symlinkAlias = path.join(
        os.tmpdir(),
        `runtime-config-alias-${process.pid}-${Date.now()}`
      );
      fs.symlinkSync(sourceDir, symlinkAlias, 'dir');

      try {
        expect(() => assertSafeTargetDir(sourceDir, symlinkAlias)).toThrow(/equal/);
        expect(fs.existsSync(path.join(sourceDir, 'index.html'))).toBe(true);
      } finally {
        fs.rmSync(symlinkAlias, { force: true });
      }
    });

    it('rejects a symlink aliasing the target dir into the source dir, before anything is deleted (negative, #550 pass 6 item 2)', () => {
      const symlinkAlias = path.join(
        os.tmpdir(),
        `runtime-config-alias-${process.pid}-${Date.now()}`
      );
      fs.symlinkSync(path.join(sourceDir, 'nested'), symlinkAlias, 'dir');

      try {
        expect(() => assertSafeTargetDir(sourceDir, symlinkAlias)).toThrow(/inside/);
        expect(fs.existsSync(path.join(sourceDir, 'nested', 'page.html'))).toBe(true);
      } finally {
        fs.rmSync(symlinkAlias, { force: true });
      }
    });

    // The literal "." check only catches a LEXICALLY current-directory targetDir; a
    // symlink that RESOLVES to the cwd, with a sourceDir that is neither inside nor
    // equal to it, slipped past every other check (equal/contains/inside all compare
    // sourceDir against targetDir, and this sourceDir is related to neither) before
    // #550 pass 7 item 6, which would have emptied the entire current working directory.
    //
    // Exercised out-of-process (#571 pass 9 item 1): `assertSafeTargetDir` resolves "."
    // against the REAL process cwd, so calling it in-process here would resolve against
    // this Jest worker's cwd (this checkout) — a regression that silently let the throw
    // through would carry on into the render step and empty it. Spawning
    // `scripts/render-runtime-config.mjs` with a disposable temporary directory as the
    // child's `cwd` confines a regression's blast radius to that temp directory instead.
    it('rejects a symlink aliasing the target dir to the cwd, source outside it, before deletion (negative, #550 pass 7 item 6)', () => {
      const childCwd = makeTempDir('runtime-config-cwd-');
      const canaryPath = path.join(childCwd, 'canary.txt');
      fs.writeFileSync(canaryPath, 'canary');

      const symlinkAlias = path.join(
        os.tmpdir(),
        `runtime-config-cwd-alias-${process.pid}-${Date.now()}`
      );
      fs.symlinkSync(childCwd, symlinkAlias, 'dir');

      try {
        const result = spawnSync(
          process.execPath,
          [
            path.resolve(__dirname, '../../../scripts/render-runtime-config.mjs'),
            sourceDir,
            symlinkAlias,
          ],
          { cwd: childCwd, encoding: 'utf8' }
        );

        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/current directory/);
        expect(fs.existsSync(canaryPath)).toBe(true);
      } finally {
        fs.rmSync(symlinkAlias, { force: true });
        fs.rmSync(childCwd, { recursive: true, force: true });
      }
    });

    // Equal-to-cwd was the pass 9 fix above; an ancestor of the cwd is just as
    // catastrophic and was not yet covered: emptying it would delete the cwd itself
    // (and everything else beside it) out from under the running process (#571 item 5).
    // Same out-of-process reasoning as the test above: this must resolve "." against the
    // REAL process cwd, so the child's cwd is a nested temp directory and targetDir is
    // literally that directory's PARENT -- no symlink needed, since this is a plain
    // ancestor relationship rather than a resolved alias.
    it('rejects a target dir that is an ancestor of the cwd, before anything is emptied (negative, #571 item 5)', () => {
      const parentDir = makeTempDir('runtime-config-ancestor-');
      const childCwd = path.join(parentDir, 'child');
      fs.mkdirSync(childCwd);
      const canaryPath = path.join(childCwd, 'canary.txt');
      fs.writeFileSync(canaryPath, 'canary');

      try {
        const result = spawnSync(
          process.execPath,
          [
            path.resolve(__dirname, '../../../scripts/render-runtime-config.mjs'),
            sourceDir,
            parentDir,
          ],
          { cwd: childCwd, encoding: 'utf8' }
        );

        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/ancestor/);
        expect(fs.existsSync(canaryPath)).toBe(true);
      } finally {
        fs.rmSync(parentDir, { recursive: true, force: true });
      }
    });
  });

  describe('assertNoProductionLoopback (#550 pass 4 item B)', () => {
    it('allows a loopback graphqlApiUrl when RUNTIME_ENVIRONMENT is unset (positive)', () => {
      expect(() =>
        assertNoProductionLoopback(
          { ...NEUTRAL_CONFIG, graphqlApiUrl: 'http://localhost:4000/graphql' },
          {}
        )
      ).not.toThrow();
    });

    it('allows a loopback graphqlApiUrl when RUNTIME_ENVIRONMENT is "test" (boundary)', () => {
      expect(() =>
        assertNoProductionLoopback(
          { ...NEUTRAL_CONFIG, graphqlApiUrl: 'http://127.0.0.1:4000/graphql' },
          { RUNTIME_ENVIRONMENT: 'test' }
        )
      ).not.toThrow();
    });

    it('rejects a loopback graphqlApiUrl, naming the key, when RUNTIME_ENVIRONMENT=production (negative)', () => {
      expect(() =>
        assertNoProductionLoopback(
          { ...NEUTRAL_CONFIG, graphqlApiUrl: 'http://127.0.0.1:4000/graphql' },
          { RUNTIME_ENVIRONMENT: 'production' }
        )
      ).toThrow(/graphqlApiUrl/);
    });

    it.each([
      ['127.1', 'http://127.1:4000/graphql'],
      ['2130706433 (decimal IPv4)', 'http://2130706433:4000/graphql'],
      ['0x7f.1 (hex+decimal IPv4)', 'http://0x7f.1:4000/graphql'],
    ])(
      'rejects a loopback graphqlApiUrl spelled as %s, naming the key, in production (negative)',
      (_label, graphqlApiUrl) => {
        expect(() =>
          assertNoProductionLoopback(
            { ...NEUTRAL_CONFIG, graphqlApiUrl },
            { RUNTIME_ENVIRONMENT: 'production' }
          )
        ).toThrow(/graphqlApiUrl/);
      }
    );

    it.each([
      ['a trailing-dot localhost', 'http://localhost.:4000/graphql'],
      ['127.0.0.2, a non-.1 address in 127.0.0.0/8', 'http://127.0.0.2:4000/graphql'],
      ['127.255.255.254, the top of 127.0.0.0/8', 'http://127.255.255.254:4000/graphql'],
      ['0.0.0.0', 'http://0.0.0.0:4000/graphql'],
      ['an IPv4-mapped IPv6 127.0.0.1', 'http://[::ffff:127.0.0.1]:4000/graphql'],
      ['an IPv4-mapped IPv6 127.0.0.2', 'http://[::ffff:127.0.0.2]:4000/graphql'],
      [
        'an IPv4-mapped IPv6 in its canonical hex-group form',
        'http://[::ffff:7f00:1]:4000/graphql',
      ],
      ['the IPv6 unspecified address [::]', 'https://[::]/graphql'],
      ['the IPv6 unspecified address spelled [0::0]', 'https://[0::0]/'],
    ])(
      'rejects a loopback graphqlApiUrl spelled as %s, naming the key, in production (negative, #571 item 4)',
      (_label, graphqlApiUrl) => {
        expect(() =>
          assertNoProductionLoopback(
            { ...NEUTRAL_CONFIG, graphqlApiUrl },
            { RUNTIME_ENVIRONMENT: 'production' }
          )
        ).toThrow(/graphqlApiUrl/);
      }
    );

    it('rejects a loopback *.localhost graphqlApiUrl, naming the key, in production (negative)', () => {
      expect(() =>
        assertNoProductionLoopback(
          { ...NEUTRAL_CONFIG, graphqlApiUrl: 'http://api.localhost:4000/graphql' },
          { RUNTIME_ENVIRONMENT: 'production' }
        )
      ).toThrow(/graphqlApiUrl/);
    });

    it('rejects a loopback localhost graphqlApiUrl, naming the key, in production (negative)', () => {
      expect(() =>
        assertNoProductionLoopback(
          { ...NEUTRAL_CONFIG, graphqlApiUrl: 'http://localhost:4000/graphql' },
          { RUNTIME_ENVIRONMENT: 'production' }
        )
      ).toThrow(/graphqlApiUrl/);
    });

    it('rejects a loopback [::1] tracePropagationTargets entry, naming the key, in production (negative)', () => {
      expect(() =>
        assertNoProductionLoopback(
          {
            ...NEUTRAL_CONFIG,
            graphqlApiUrl: 'https://api.example.com/graphql',
            tracePropagationTargets: ['https://ok.example.com', 'http://[::1]:4000'],
          },
          { RUNTIME_ENVIRONMENT: 'production' }
        )
      ).toThrow(/tracePropagationTargets/);
    });

    it('rejects a loopback flagsUrl, naming the variable, in production (negative)', () => {
      expect(() =>
        assertNoProductionLoopback(
          { ...NEUTRAL_CONFIG, flagsUrl: 'http://localhost:8016' },
          { RUNTIME_ENVIRONMENT: 'production' }
        )
      ).toThrow(/RUNTIME_FLAGS_URL \(flagsUrl=/);
    });

    it.each(['', 'https://flags.example.com'])(
      'allows the flagsUrl %p in production (boundary)',
      flagsUrl => {
        expect(() =>
          assertNoProductionLoopback(
            { ...NEUTRAL_CONFIG, flagsUrl },
            { RUNTIME_ENVIRONMENT: 'production' }
          )
        ).not.toThrow();
      }
    );

    it('allows a loopback flagsUrl outside production (positive)', () => {
      expect(() =>
        assertNoProductionLoopback({ ...NEUTRAL_CONFIG, flagsUrl: 'http://localhost:8016' }, {})
      ).not.toThrow();
    });

    it('allows a non-loopback graphqlApiUrl and targets in production (boundary)', () => {
      expect(() =>
        assertNoProductionLoopback(
          {
            ...NEUTRAL_CONFIG,
            graphqlApiUrl: 'https://api.example.com/graphql',
            tracePropagationTargets: ['https://ok.example.com'],
          },
          { RUNTIME_ENVIRONMENT: 'production' }
        )
      ).not.toThrow();
    });

    it('does not throw on a graphqlApiUrl that WHATWG URL parsing rejects outright (boundary)', () => {
      expect(() =>
        assertNoProductionLoopback(
          { ...NEUTRAL_CONFIG, graphqlApiUrl: 'not a valid url' },
          { RUNTIME_ENVIRONMENT: 'production' }
        )
      ).not.toThrow();
    });
  });

  describe('run (end-to-end over a fixture out/)', () => {
    let stderr: jest.SpyInstance;
    let exitSpy: jest.SpyInstance;

    beforeEach(() => {
      exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit was called');
      });
      stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('renders two configurations from the same source into separate targets (positive — one image, two environments)', () => {
      const testTarget = makeTargetDir();
      const prodTarget = makeTargetDir();

      run({
        sourceDir,
        targetDir: testTarget,
        env: { RUNTIME_GRAPHQL_API_URL: 'https://graphql.test.example.com/graphql' },
      });
      run({
        sourceDir,
        targetDir: prodTarget,
        env: { RUNTIME_GRAPHQL_API_URL: 'https://graphql.prod.example.com/graphql' },
      });

      const testConfig = readJsonBlock(
        fs.readFileSync(path.join(testTarget, 'index.html'), 'utf8')
      ) as RuntimeConfig;
      const prodConfig = readJsonBlock(
        fs.readFileSync(path.join(prodTarget, 'index.html'), 'utf8')
      ) as RuntimeConfig;

      expect(testConfig.graphqlApiUrl).toBe('https://graphql.test.example.com/graphql');
      expect(prodConfig.graphqlApiUrl).toBe('https://graphql.prod.example.com/graphql');
      expect(testConfig.graphqlApiUrl).not.toBe(prodConfig.graphqlApiUrl);
    });

    it('reads default source and target dirs from the env argument (positive)', () => {
      const targetDir = makeTargetDir();

      run({
        env: {
          RUNTIME_CONFIG_SOURCE_DIR: sourceDir,
          RUNTIME_CONFIG_TARGET_DIR: targetDir,
          RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
        },
      });

      expect(fs.existsSync(path.join(targetDir, 'index.html'))).toBe(true);
    });

    it('exits non-zero naming the missing required value by its OPERATOR env var name, not the schema key (negative, #571 item 3)', () => {
      const targetDir = makeTargetDir();

      expect(() => run({ sourceDir, targetDir, env: {} })).toThrow('process.exit was called');
      expect(
        stderr.mock.calls.some(call => String(call[0]).includes('RUNTIME_GRAPHQL_API_URL'))
      ).toBe(true);
      expect(stderr.mock.calls.some(call => String(call[0]).includes('graphqlApiUrl'))).toBe(false);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('exits non-zero naming an invalid analyticsId by RUNTIME_ANALYTICS_ID, not the schema key (negative, #571 item 3)', () => {
      const targetDir = makeTargetDir();

      expect(() =>
        run({
          sourceDir,
          targetDir,
          env: {
            RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
            RUNTIME_ANALYTICS_ID: '<script>',
          },
        })
      ).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]).includes('RUNTIME_ANALYTICS_ID'))).toBe(
        true
      );
      expect(stderr.mock.calls.some(call => String(call[0]).includes('analyticsId'))).toBe(false);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('exits non-zero naming an out-of-range sample rate by RUNTIME_SENTRY_TRACES_SAMPLE_RATE, not the schema key (negative, #571 item 3)', () => {
      const targetDir = makeTargetDir();

      expect(() =>
        run({
          sourceDir,
          targetDir,
          env: {
            RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
            RUNTIME_SENTRY_TRACES_SAMPLE_RATE: '2',
          },
        })
      ).toThrow('process.exit was called');
      expect(
        stderr.mock.calls.some(call =>
          String(call[0]).includes('RUNTIME_SENTRY_TRACES_SAMPLE_RATE')
        )
      ).toBe(true);
      expect(
        stderr.mock.calls.some(call => String(call[0]).includes('sentryTracesSampleRate'))
      ).toBe(false);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('exits non-zero naming an invalid tracePropagationTargets entry by its env var, not the schema key (negative, #571 item 3)', () => {
      const targetDir = makeTargetDir();

      expect(() =>
        run({
          sourceDir,
          targetDir,
          env: {
            RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql',
            RUNTIME_TRACE_PROPAGATION_TARGETS: 'http://api.example.com',
          },
        })
      ).toThrow('process.exit was called');
      expect(
        stderr.mock.calls.some(call =>
          String(call[0]).includes('RUNTIME_TRACE_PROPAGATION_TARGETS')
        )
      ).toBe(true);
      expect(
        stderr.mock.calls.some(call => String(call[0]).includes('tracePropagationTargets'))
      ).toBe(false);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('exits non-zero naming the missing RUNTIME_CONFIG_TARGET_DIR (boundary)', () => {
      expect(() =>
        run({
          sourceDir,
          targetDir: '',
          env: { RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql' },
        })
      ).toThrow('process.exit was called');
      expect(
        stderr.mock.calls.some(call => String(call[0]).includes('RUNTIME_CONFIG_TARGET_DIR'))
      ).toBe(true);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('exits non-zero naming the unsafe target dir, before emptying it (negative, #550 pass 4 item C)', () => {
      expect(() =>
        run({
          sourceDir,
          targetDir: path.join(sourceDir, 'nested'),
          env: { RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql' },
        })
      ).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]).includes('inside'))).toBe(true);
      expect(fs.existsSync(path.join(sourceDir, 'nested', 'page.html'))).toBe(true);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('exits non-zero naming a symlink-aliased target dir, before anything is deleted (negative, #550 pass 6 item 2)', () => {
      const symlinkAlias = path.join(
        os.tmpdir(),
        `runtime-config-alias-${process.pid}-${Date.now()}`
      );
      fs.symlinkSync(sourceDir, symlinkAlias, 'dir');

      try {
        expect(() =>
          run({
            sourceDir,
            targetDir: symlinkAlias,
            env: { RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql' },
          })
        ).toThrow('process.exit was called');
        expect(stderr.mock.calls.some(call => String(call[0]).includes('equal'))).toBe(true);
        expect(fs.existsSync(path.join(sourceDir, 'index.html'))).toBe(true);
        expect(fs.existsSync(path.join(sourceDir, 'nested', 'page.html'))).toBe(true);
        expect(exitSpy).toHaveBeenCalledWith(1);
      } finally {
        fs.rmSync(symlinkAlias, { force: true });
      }
    });

    it('exits non-zero naming a symlink-aliased target dir to the cwd, before anything is deleted (negative, #550 pass 7 item 6)', () => {
      const symlinkAlias = path.join(
        os.tmpdir(),
        `runtime-config-cwd-alias-${process.pid}-${Date.now()}`
      );
      fs.symlinkSync(process.cwd(), symlinkAlias, 'dir');

      try {
        expect(() =>
          run({
            sourceDir,
            targetDir: symlinkAlias,
            env: { RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql' },
          })
        ).toThrow('process.exit was called');
        expect(stderr.mock.calls.some(call => String(call[0]).includes('current directory'))).toBe(
          true
        );
        expect(fs.existsSync(path.join(sourceDir, 'index.html'))).toBe(true);
        expect(exitSpy).toHaveBeenCalledWith(1);
      } finally {
        fs.rmSync(symlinkAlias, { force: true });
      }
    });

    it('empties an existing target mountpoint without removing the directory entry itself (positive, #550 pass 6 item 3)', () => {
      const targetDir = makeTargetDir();
      fs.writeFileSync(path.join(targetDir, 'stale.html'), 'stale');
      const mountInode = fs.statSync(targetDir).ino;

      run({
        sourceDir,
        targetDir,
        env: { RUNTIME_GRAPHQL_API_URL: 'https://api.example.com/graphql' },
      });

      expect(fs.statSync(targetDir).ino).toBe(mountInode);
      expect(fs.existsSync(path.join(targetDir, 'stale.html'))).toBe(false);
      expect(fs.existsSync(path.join(targetDir, 'index.html'))).toBe(true);
    });

    it('exits non-zero naming a loopback graphqlApiUrl when RUNTIME_ENVIRONMENT=production (negative, #550 pass 4 item B)', () => {
      const targetDir = makeTargetDir();

      expect(() =>
        run({
          sourceDir,
          targetDir,
          env: {
            RUNTIME_GRAPHQL_API_URL: 'http://localhost:4000/graphql',
            RUNTIME_ENVIRONMENT: 'production',
          },
        })
      ).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]).includes('graphqlApiUrl'))).toBe(true);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('renders a loopback graphqlApiUrl when RUNTIME_ENVIRONMENT is unset, e.g. the CI e2e harness (positive, #550 pass 4 item B)', () => {
      const targetDir = makeTargetDir();

      run({
        sourceDir,
        targetDir,
        env: { RUNTIME_GRAPHQL_API_URL: 'http://localhost:4000/graphql' },
      });

      const rendered = readJsonBlock(
        fs.readFileSync(path.join(targetDir, 'index.html'), 'utf8')
      ) as RuntimeConfig;
      expect(rendered.graphqlApiUrl).toBe('http://localhost:4000/graphql');
    });

    describe('config file input (#580 — the Kubernetes init-container contract)', () => {
      const TEST_FILE = {
        graphqlApiUrl: 'https://graphql.test.example.com/graphql',
        sentryDsn: 'https://key@sentry.example.com/1',
        sentryTracesSampleRate: 0.5,
        analyticsId: 'G-TEST',
        tracePropagationTargets: ['https://graphql.test.example.com'],
        signUpEnabled: true,
        swaggerRequestsEnabled: true,
        flagsUrl: 'https://flags.test.example.com',
      };
      const PROD_FILE = {
        graphqlApiUrl: 'https://graphql.prod.example.com/graphql',
        sentryDsn: '',
        sentryTracesSampleRate: '',
        analyticsId: 'G-PROD',
        tracePropagationTargets: [],
        signUpEnabled: false,
        swaggerRequestsEnabled: false,
        flagsUrl: '',
      };

      function writeConfigFile(content: unknown): string {
        const file = path.join(makeTargetDir(), 'runtime-config.json');
        fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
        return file;
      }

      function renderedBlock(targetDir: string): RuntimeConfig {
        return readJsonBlock(
          fs.readFileSync(path.join(targetDir, 'index.html'), 'utf8')
        ) as RuntimeConfig;
      }

      it('renders one build from a test file and a prod file (positive, S19.1 AC)', () => {
        const testTarget = makeTargetDir();
        const prodTarget = makeTargetDir();
        const sourceBefore = fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8');

        run({ sourceDir, targetDir: testTarget, configFile: writeConfigFile(TEST_FILE), env: {} });
        run({ sourceDir, targetDir: prodTarget, configFile: writeConfigFile(PROD_FILE), env: {} });

        expect(renderedBlock(testTarget)).toEqual(TEST_FILE);
        expect(renderedBlock(prodTarget)).toEqual(PROD_FILE);
        expect(fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8')).toBe(sourceBefore);
        for (const target of [testTarget, prodTarget]) {
          expect(fs.readFileSync(path.join(target, 'nested', 'page.html'), 'utf8')).not.toContain(
            'api.vilnacrm.com'
          );
          expect(fs.readFileSync(path.join(target, 'index.html'), 'utf8')).not.toContain(
            'runtime-config-not-rendered'
          );
        }
      });

      it('lets the file win over RUNTIME_* env wholesale, not field by field (positive)', () => {
        const targetDir = makeTargetDir();

        run({
          sourceDir,
          targetDir,
          configFile: writeConfigFile({ graphqlApiUrl: 'https://file.example.com/graphql' }),
          env: {
            RUNTIME_GRAPHQL_API_URL: 'https://env.example.com/graphql',
            RUNTIME_ANALYTICS_ID: 'G-FROM-ENV',
          },
        });

        expect(renderedBlock(targetDir)).toEqual({
          graphqlApiUrl: 'https://file.example.com/graphql',
          sentryDsn: '',
          sentryTracesSampleRate: '',
          analyticsId: '',
          tracePropagationTargets: [],
          signUpEnabled: false,
          swaggerRequestsEnabled: false,
          flagsUrl: '',
        });
      });

      it('takes the file path from RUNTIME_CONFIG_FILE when no option is given (positive)', () => {
        const targetDir = makeTargetDir();

        run({
          sourceDir,
          targetDir,
          env: { RUNTIME_CONFIG_FILE: writeConfigFile(PROD_FILE) },
        });

        expect(renderedBlock(targetDir)).toEqual(PROD_FILE);
      });

      it('prefers the option over RUNTIME_CONFIG_FILE (boundary)', () => {
        const targetDir = makeTargetDir();

        run({
          sourceDir,
          targetDir,
          configFile: writeConfigFile(TEST_FILE),
          env: { RUNTIME_CONFIG_FILE: writeConfigFile(PROD_FILE) },
        });

        expect(renderedBlock(targetDir)).toEqual(TEST_FILE);
      });

      it('keeps the env path unchanged when no file is given (positive)', () => {
        const targetDir = makeTargetDir();

        run({
          sourceDir,
          targetDir,
          env: { RUNTIME_GRAPHQL_API_URL: 'https://env.example.com/graphql' },
        });

        expect(renderedBlock(targetDir).graphqlApiUrl).toBe('https://env.example.com/graphql');
      });

      it.each([
        ['an unknown key', { graphqlApiUrl: 'https://a.example.com/g', typo: 1 }, /unknown key/],
        ['a missing graphqlApiUrl', { analyticsId: 'G-X' }, /graphqlApiUrl/],
        [
          'a wrong-typed sample rate',
          { graphqlApiUrl: 'https://a.example.com/g', sentryTracesSampleRate: '0.5' },
          /sentryTracesSampleRate/,
        ],
        [
          'a wrong-typed target list',
          { graphqlApiUrl: 'https://a.example.com/g', tracePropagationTargets: 'x' },
          /tracePropagationTargets/,
        ],
        [
          'a wrong-typed sign-up switch',
          { graphqlApiUrl: 'https://a.example.com/g', signUpEnabled: 'true' },
          /signUpEnabled/,
        ],
        ['a cleartext non-loopback endpoint', { graphqlApiUrl: 'http://a.example.com/g' }, /https/],
      ])(
        'exits non-zero naming the problem for %s, target untouched (negative, fail closed)',
        (_label, content, expected) => {
          const targetDir = makeTargetDir();
          fs.writeFileSync(path.join(targetDir, 'live.html'), 'live');

          expect(() =>
            run({ sourceDir, targetDir, configFile: writeConfigFile(content), env: {} })
          ).toThrow('process.exit was called');

          expect(
            stderr.mock.calls.some(
              call => expected.test(String(call[0])) && !/RUNTIME_/.test(String(call[0]))
            )
          ).toBe(true);
          expect(exitSpy).toHaveBeenCalledWith(1);
          expect(fs.readdirSync(targetDir)).toEqual(['live.html']);
        }
      );

      it('exits non-zero naming an unreadable config file (negative)', () => {
        expect(() =>
          run({
            sourceDir,
            targetDir: makeTargetDir(),
            configFile: path.join(sourceDir, 'missing.json'),
            env: {},
          })
        ).toThrow('process.exit was called');
        expect(
          stderr.mock.calls.some(call => String(call[0]).includes('Cannot read runtime config'))
        ).toBe(true);
      });

      it('refuses a loopback endpoint when the file says environment=production (negative)', () => {
        expect(() =>
          run({
            sourceDir,
            targetDir: makeTargetDir(),
            configFile: writeConfigFile({
              graphqlApiUrl: 'http://localhost:4000/graphql',
              environment: 'production',
            }),
            env: {},
          })
        ).toThrow('process.exit was called');
        expect(stderr.mock.calls.some(call => String(call[0]).includes('loopback'))).toBe(true);
      });

      it('refuses loopback when only env says RUNTIME_ENVIRONMENT=production (negative)', () => {
        expect(() =>
          run({
            sourceDir,
            targetDir: makeTargetDir(),
            configFile: writeConfigFile({ graphqlApiUrl: 'http://localhost:4000/graphql' }),
            env: { RUNTIME_ENVIRONMENT: 'production' },
          })
        ).toThrow('process.exit was called');
      });

      it('lets the file environment override a production RUNTIME_ENVIRONMENT (boundary)', () => {
        const targetDir = makeTargetDir();

        run({
          sourceDir,
          targetDir,
          configFile: writeConfigFile({
            graphqlApiUrl: 'http://localhost:4000/graphql',
            environment: 'test',
          }),
          env: { RUNTIME_ENVIRONMENT: 'production' },
        });

        expect(renderedBlock(targetDir).graphqlApiUrl).toBe('http://localhost:4000/graphql');
      });

      it('exits non-zero naming the document when render fails, target kept (negative)', () => {
        const targetDir = makeTargetDir();
        fs.writeFileSync(path.join(sourceDir, 'broken.html'), '<html>no block</html>');

        expect(() =>
          run({ sourceDir, targetDir, configFile: writeConfigFile(PROD_FILE), env: {} })
        ).toThrow('process.exit was called');

        expect(stderr.mock.calls.some(call => String(call[0]).includes('broken.html'))).toBe(true);
        expect(fs.readdirSync(targetDir)).toEqual([]);
      });

      it('runs as a CLI process with --config-file, the init-container call (positive)', () => {
        const targetDir = makeTargetDir();
        const result = spawnSync(
          process.execPath,
          [
            path.resolve(__dirname, '../../../scripts/render-runtime-config.mjs'),
            '--source',
            sourceDir,
            '--dest',
            targetDir,
            '--config-file',
            writeConfigFile(PROD_FILE),
          ],
          { encoding: 'utf8' }
        );

        expect(result.status).toBe(0);
        expect(renderedBlock(targetDir)).toEqual(PROD_FILE);
      });

      it('fails the CLI process closed on an invalid config file (negative)', () => {
        const targetDir = makeTargetDir();
        const result = spawnSync(
          process.execPath,
          [
            path.resolve(__dirname, '../../../scripts/render-runtime-config.mjs'),
            `--source=${sourceDir}`,
            `--dest=${targetDir}`,
            `--config-file=${writeConfigFile({ graphqlApiUrl: 'http://a.example.com/g' })}`,
          ],
          { encoding: 'utf8' }
        );

        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/graphqlApiUrl/);
        expect(fs.readdirSync(targetDir)).toEqual([]);
      });

      it('main wires the --source/--dest/--config-file flags through to run (positive)', () => {
        const targetDir = makeTargetDir();

        main(
          ['--source', sourceDir, '--dest', targetDir, '--config-file', writeConfigFile(PROD_FILE)],
          {}
        );

        expect(renderedBlock(targetDir)).toEqual(PROD_FILE);
      });

      it('main exits non-zero on a malformed command line (negative)', () => {
        expect(() => main(['--bogus'], {})).toThrow('process.exit was called');
        expect(stderr.mock.calls.some(call => String(call[0]).includes('Unknown option'))).toBe(
          true
        );
      });
    });
  });
});
