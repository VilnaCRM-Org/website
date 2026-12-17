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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface RuntimeConfig {
  graphqlApiUrl: string;
  sentryDsn: string;
  sentryTracesSampleRate: number | '';
  analyticsId: string;
  tracePropagationTargets: string[];
}

interface RunOptions {
  sourceDir?: string;
  targetDir?: string;
  env?: NodeJS.ProcessEnv;
}

type RenderModule = {
  buildRuntimeConfigFromEnv: (env?: NodeJS.ProcessEnv) => RuntimeConfig;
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
  let copyBuildOutput: RenderModule['copyBuildOutput'];
  let listHtmlFiles: RenderModule['listHtmlFiles'];
  let countRuntimeConfigBlocks: RenderModule['countRuntimeConfigBlocks'];
  let renderDocument: RenderModule['renderDocument'];
  let renderAll: RenderModule['renderAll'];
  let run: RenderModule['run'];

  let sourceDir: string;
  let targetDirs: string[];

  beforeAll(async () => {
    const renderModule: RenderModule = (await import(
      '../../../scripts/render-runtime-config.mjs'
    )) as unknown as RenderModule;

    buildRuntimeConfigFromEnv = renderModule.buildRuntimeConfigFromEnv;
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
        })
      ).toEqual({
        graphqlApiUrl: 'https://api.example.com/graphql',
        sentryDsn: 'https://key@sentry.example.com/1',
        sentryTracesSampleRate: 0.25,
        analyticsId: 'G-ABC123',
        tracePropagationTargets: ['https://a.example.com', 'https://b.example.com'],
      });
    });

    it('defaults every optional field to empty when unset (boundary)', () => {
      expect(buildRuntimeConfigFromEnv({})).toEqual({
        graphqlApiUrl: '',
        sentryDsn: '',
        sentryTracesSampleRate: '',
        analyticsId: '',
        tracePropagationTargets: [],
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

  describe('run (end-to-end over a fixture out/)', () => {
    let stderr: jest.SpyInstance;

    beforeEach(() => {
      jest.spyOn(process, 'exit').mockImplementation(() => {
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

    it('exits non-zero naming the missing required value (negative)', () => {
      const targetDir = makeTargetDir();

      expect(() => run({ sourceDir, targetDir, env: {} })).toThrow('process.exit was called');
      expect(stderr.mock.calls.some(call => String(call[0]).includes('graphqlApiUrl'))).toBe(
        true
      );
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
    });
  });
});
