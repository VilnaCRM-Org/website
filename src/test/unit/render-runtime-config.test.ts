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
}

interface RunOptions {
  sourceDir?: string;
  targetDir?: string;
  env?: Readonly<Record<string, string | undefined>>;
}

type RenderModule = {
  buildRuntimeConfigFromEnv: (env?: Readonly<Record<string, string | undefined>>) => RuntimeConfig;
  assertSafeTargetDir: (sourceDir: string, targetDir: string) => void;
  assertNoProductionLoopback: (
    config: RuntimeConfig,
    env: Readonly<Record<string, string | undefined>>
  ) => void;
  copyBuildOutput: (sourceDir: string, targetDir: string) => void;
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
  let copyBuildOutput: RenderModule['copyBuildOutput'];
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
    copyBuildOutput = renderModule.copyBuildOutput;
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
        })
      ).toEqual({
        graphqlApiUrl: 'https://api.example.com/graphql',
        sentryDsn: 'https://key@sentry.example.com/1',
        sentryTracesSampleRate: 0.25,
        analyticsId: 'G-ABC123',
        tracePropagationTargets: ['https://a.example.com', 'https://b.example.com'],
        signUpEnabled: true,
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
      });
    });
  });

  describe('copyBuildOutput', () => {
    it('copies the source tree into an emptied target directory (positive)', () => {
      const targetDir = makeTargetDir();
      fs.writeFileSync(path.join(targetDir, 'stale.html'), 'stale');

      copyBuildOutput(sourceDir, targetDir);

      expect(fs.existsSync(path.join(targetDir, 'stale.html'))).toBe(false);
      expect(fs.existsSync(path.join(targetDir, 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(targetDir, 'nested', 'page.html'))).toBe(true);
    });

    it('creates the target directory and any missing parents when none of them exist yet (boundary, #550 pass 6 item 2)', () => {
      const targetParent = makeTargetDir();
      const targetDir = path.join(targetParent, 'nested', 'deep');

      copyBuildOutput(sourceDir, targetDir);

      expect(fs.existsSync(path.join(targetDir, 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(targetDir, 'nested', 'page.html'))).toBe(true);
    });

    it('exits non-zero naming a missing source directory (negative)', () => {
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit was called');
      });
      const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const targetDir = makeTargetDir();

      expect(() => copyBuildOutput(path.join(sourceDir, 'missing'), targetDir)).toThrow(
        'process.exit was called'
      );
      expect(stderr.mock.calls.some(call => String(call[0]).includes('Source directory'))).toBe(
        true
      );
      expect(mockExit).toHaveBeenCalledWith(1);

      mockExit.mockRestore();
      stderr.mockRestore();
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
      copyBuildOutput(sourceDir, targetDir);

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
    // through would carry on into `copyBuildOutput` and empty it. Spawning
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
  });
});
