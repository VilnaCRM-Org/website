/**
 * Gate the command line of the served-root builder (issue #552, story S19.3, T19.3.5):
 * argument parsing, the exit code and `::error::` lines for each failure, and one real
 * process run of `scripts/ci/build-served-root.mjs` against temporary directories.
 *
 * The CLI logic lives in `scripts/ci/served-root.mjs` (`CliArguments`, `ServedRootCli`) so
 * it runs under Jest with coverage; the executable is only the thin process wrapper.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CliArguments, ServedRootCli, USAGE } from '../../../../scripts/ci/served-root.mjs';

const REPO_ROOT: string = path.resolve(__dirname, '../../../..');
const POLICY_PATH: string = path.join(REPO_ROOT, 'config/serving-policy.json');
const ROUTES_PATH: string = path.join(REPO_ROOT, 'config/routes.json');
const CLI_PATH: string = path.join(REPO_ROOT, 'scripts/ci/build-served-root.mjs');
const DIGEST = `sha256:${'c'.repeat(64)}`;
const COMMIT = 'd'.repeat(40);
const FIXED_NOW = '2026-02-01T00:00:00Z';

const tmpRoots: string[] = [];

function tmp(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'served-root-cli-'));
  tmpRoots.push(root);
  return root;
}

afterAll(() => {
  for (const root of tmpRoots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeTree(root: string, files: Record<string, string>): void {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
}

const OUT_FILES: Record<string, string> = {
  '/index.html': '<html>',
  '/en.html': '<html>',
  '/offline.html': '<html>',
  '/swagger.html': '<html>',
  '/404.html': '<html>',
  '/en/docs/api.html': '<html>',
  '/privacy.html': '<html>',
  '/terms.html': '<html>',
  '/en/privacy.html': '<html>',
  '/en/terms.html': '<html>',
  '/sw.js': 'sw',
  '/secret.json': '{}',
  '/_next/static/chunks/a.js': 'a',
  '/_next/static/chunks/a.js.map': 'map',
};

function fixture(): { cwd: string; out: string; dest: string; manifest: string } {
  const cwd = tmp();
  writeTree(path.join(cwd, 'out'), OUT_FILES);
  return {
    cwd,
    out: 'out',
    dest: 'build/site',
    manifest: 'build/meta/retention.json',
  };
}

function environment(cwd: string) {
  return {
    cwd,
    now: () => FIXED_NOW,
    defaultPolicyPath: POLICY_PATH,
    defaultRoutesPath: ROUTES_PATH,
  };
}

function baseArguments(f: ReturnType<typeof fixture>): string[] {
  return [f.out, f.dest, '--manifest', f.manifest, '--release', 'r1', '--release-date', FIXED_NOW];
}

describe('CliArguments.parse', () => {
  const base = [
    'out',
    'dest',
    '--manifest',
    'm.json',
    '--release',
    'r1',
    '--release-date',
    FIXED_NOW,
  ];

  test('parses the minimal first-image invocation', () => {
    expect(CliArguments.parse(base)).toEqual({
      outDir: 'out',
      destDir: 'dest',
      manifestPath: 'm.json',
      release: 'r1',
      releaseDate: FIXED_NOW,
      now: null,
      policyPath: null,
      routesPath: null,
      requireSiblings: false,
      servingRelease: null,
      predecessor: null,
    });
  });

  test('accepts options before the positionals and parses every option', () => {
    const parsed = CliArguments.parse([
      '--require-siblings',
      '--now',
      '2026-03-01T00:00:00Z',
      '--policy',
      'p.json',
      '--routes',
      'r.json',
      '--predecessor',
      'prev',
      '--predecessor-manifest',
      'prev.json',
      '--predecessor-digest',
      DIGEST,
      '--predecessor-aborted',
      '--serving-release',
      COMMIT,
      ...base,
    ]);
    expect(parsed).toEqual({
      outDir: 'out',
      destDir: 'dest',
      manifestPath: 'm.json',
      release: 'r1',
      releaseDate: FIXED_NOW,
      now: '2026-03-01T00:00:00Z',
      policyPath: 'p.json',
      routesPath: 'r.json',
      requireSiblings: true,
      servingRelease: COMMIT,
      predecessor: {
        dir: 'prev',
        manifestPath: 'prev.json',
        digest: DIGEST,
        aborted: true,
      },
    });
  });

  test('a predecessor is not aborted by default', () => {
    const parsed = CliArguments.parse([
      ...base,
      '--predecessor',
      'prev',
      '--predecessor-manifest',
      'prev.json',
      '--predecessor-digest',
      'f'.repeat(64),
    ]);
    expect(parsed.predecessor).toEqual({
      dir: 'prev',
      manifestPath: 'prev.json',
      digest: 'f'.repeat(64),
      aborted: false,
    });
  });

  test.each([
    [
      'no positionals',
      ['--manifest', 'm', '--release', 'r', '--release-date', 'd'],
      /expected <out> and <dest>/,
    ],
    [
      'one positional',
      ['out', '--manifest', 'm', '--release', 'r', '--release-date', 'd'],
      /expected <out> and <dest>/,
    ],
    [
      'three positionals',
      ['a', 'b', 'c', '--manifest', 'm', '--release', 'r', '--release-date', 'd'],
      /expected <out> and <dest>/,
    ],
    ['an unknown option', [...base, '--verbose'], /^unknown option --verbose/],
    ['a single-dash flag', [...base, '-x'], /expected <out> and <dest>/],
    ['a value option without a value', [...base, '--now'], /^--now needs exactly one value/],
    [
      'a value option followed by an option',
      [...base, '--now', '--policy', 'p'],
      /^--now needs exactly one value/,
    ],
    [
      'a repeated value option',
      [...base, '--now', 'a', '--now', 'b'],
      /^--now needs exactly one value/,
    ],
    [
      'no manifest',
      ['out', 'dest', '--release', 'r', '--release-date', 'd'],
      /^--manifest is required/,
    ],
    [
      'no release',
      ['out', 'dest', '--manifest', 'm', '--release-date', 'd'],
      /^--release is required/,
    ],
    [
      'no release date',
      ['out', 'dest', '--manifest', 'm', '--release', 'r'],
      /^--release-date is required/,
    ],
    [
      'a predecessor without its manifest and digest',
      [...base, '--predecessor', 'p'],
      /go together/,
    ],
    ['a predecessor manifest alone', [...base, '--predecessor-manifest', 'p'], /go together/],
    ['a predecessor digest alone', [...base, '--predecessor-digest', DIGEST], /go together/],
    [
      'a predecessor and manifest without a digest',
      [...base, '--predecessor', 'p', '--predecessor-manifest', 'm'],
      /go together/,
    ],
    [
      'an abort flag without a predecessor',
      [...base, '--predecessor-aborted'],
      /needs --predecessor/,
    ],
    [
      'a malformed digest',
      [
        ...base,
        '--predecessor',
        'p',
        '--predecessor-manifest',
        'm',
        '--predecessor-digest',
        'sha256:xyz',
      ],
      /must be a sha256 digest/,
    ],
    [
      'a digest of the wrong length',
      [
        ...base,
        '--predecessor',
        'p',
        '--predecessor-manifest',
        'm',
        '--predecessor-digest',
        `sha256:${'a'.repeat(63)}`,
      ],
      /must be a sha256 digest/,
    ],
  ])('refuses %s', (_label, argv, message) => {
    expect(() => CliArguments.parse(argv)).toThrow(message);
  });

  test('the usage line documents every option', () => {
    expect(USAGE).toMatch(/^usage: build-served-root\.mjs <out> <dest> /);
    for (const option of [
      '--manifest <file>',
      '--release <id>',
      '--release-date <iso>',
      '--predecessor <dir>',
      '--predecessor-manifest <file>',
      '--predecessor-digest <sha256>',
      '--predecessor-aborted',
      '--serving-release <commit>',
      '--now <iso>',
      '--policy <file>',
      '--routes <file>',
      '--require-siblings',
    ]) {
      expect(USAGE).toContain(option);
    }
  });

  test('the predecessor options are named in the error that asks for all of them', () => {
    expect(() => CliArguments.parse([...base, '--predecessor', 'p'])).toThrow(
      /^--predecessor, --predecessor-manifest, --predecessor-digest go together$/
    );
  });

  test.each([
    ['a leading character', `x${'a'.repeat(64)}`],
    ['a trailing character', `${'a'.repeat(64)}x`],
    ['a prefix without the full hash', `sha256:${'a'.repeat(65)}`],
    ['an upper-case hash', 'A'.repeat(64)],
  ])('refuses a digest with %s', (_label, digest) => {
    expect(() =>
      CliArguments.parse([
        ...base,
        '--predecessor',
        'p',
        '--predecessor-manifest',
        'm',
        '--predecessor-digest',
        digest,
      ])
    ).toThrow(/must be a sha256 digest/);
  });

  test.each(['main', 'd'.repeat(39), 'd'.repeat(41), 'D'.repeat(40)])(
    'refuses %s as the serving release',
    value => {
      expect(() => CliArguments.parse([...base, '--serving-release', value])).toThrow(
        /^--serving-release must be a full commit SHA$/
      );
    }
  );

  test('every usage error carries the usage line', () => {
    expect(() => CliArguments.parse([])).toThrow(USAGE);
    expect(() => CliArguments.parse([...base, '--bogus'])).toThrow(USAGE);
  });
});

describe('ServedRootCli.run', () => {
  test('builds the root, writes the manifest and reports the counts', () => {
    const f = fixture();
    const result = ServedRootCli.run(baseArguments(f), environment(f.cwd));
    expect(result).toEqual({
      code: 0,
      lines: [
        'served root ready: 12 files, 0 retained release(s), 0 expired, 0 chunk path(s) pruned',
      ],
    });
    expect(fs.existsSync(path.join(f.cwd, f.dest, 'sw.js'))).toBe(true);
    expect(fs.existsSync(path.join(f.cwd, f.dest, 'secret.json'))).toBe(false);
    const manifest = JSON.parse(fs.readFileSync(path.join(f.cwd, f.manifest), 'utf8')) as {
      entries: Array<{ release: string; releaseDate: string; chunkIndex: string[] }>;
    };
    expect(manifest.entries).toEqual([
      expect.objectContaining({
        release: 'r1',
        releaseDate: FIXED_NOW,
        chunkIndex: ['/_next/static/chunks/a.js'],
      }),
    ]);
  });

  test('resolves paths against the working directory and honours --policy and --routes', () => {
    const f = fixture();
    const policy = JSON.parse(fs.readFileSync(POLICY_PATH, 'utf8')) as { files: string[] };
    policy.files = policy.files.filter(file => file !== '/sw.js');
    fs.writeFileSync(path.join(f.cwd, 'policy.json'), JSON.stringify(policy));
    fs.writeFileSync(path.join(f.cwd, 'routes.json'), fs.readFileSync(ROUTES_PATH));
    const result = ServedRootCli.run(
      [...baseArguments(f), '--policy', 'policy.json', '--routes', 'routes.json'],
      environment(path.join(f.cwd, '.'))
    );
    expect(result.code).toBe(0);
    expect(fs.existsSync(path.join(f.cwd, f.dest, 'sw.js'))).toBe(false);
  });

  describe('--now overrides the clock', () => {
    // Four releases in a chain. The build of r3 sees that r1 was replaced and closes it a week
    // after FIXED_NOW, the build of r4 closes r2, and r3 still serves. The two newest previous
    // releases are guaranteed, so only r1 can expire, more than fourteen days past its end.
    const STEPS: readonly string[] = ['r2', 'r3', 'r4'];

    function buildChain(
      f: ReturnType<typeof fixture>,
      now: string[]
    ): ReturnType<typeof ServedRootCli.run> {
      expect(ServedRootCli.run(baseArguments(f), environment(f.cwd)).code).toBe(0);
      let previous = { dest: f.dest, manifest: f.manifest };
      let result = { code: 0, lines: [] as string[] };

      for (const release of STEPS) {
        const out = `out-${release}`;
        const kept = Object.fromEntries(
          Object.entries(OUT_FILES).filter(([file]) => file !== '/_next/static/chunks/a.js')
        );
        writeTree(path.join(f.cwd, out), {
          ...kept,
          [`/_next/static/chunks/${release}.js`]: release,
        });
        const dest = `build/site-${release}`;
        const manifest = `build/meta/${release}.json`;
        result = ServedRootCli.run(
          [
            out,
            dest,
            '--manifest',
            manifest,
            '--release',
            release,
            '--release-date',
            FIXED_NOW,
            ...(release === 'r4' ? now : []),
            '--predecessor',
            previous.dest,
            '--predecessor-manifest',
            previous.manifest,
            '--predecessor-digest',
            DIGEST,
          ],
          environment(f.cwd)
        );
        previous = { dest, manifest };
      }

      return result;
    }

    test('keeps every release while the injected clock is within the window', () => {
      const f = fixture();
      expect(buildChain(f, [])).toEqual({
        code: 0,
        lines: [
          'served root ready: 15 files, 3 retained release(s), 0 expired, 0 chunk path(s) pruned',
        ],
      });
      expect(fs.existsSync(path.join(f.cwd, 'build/site-r4/_next/static/chunks/a.js'))).toBe(true);
    });

    test('expires the oldest release once --now is past its window', () => {
      const f = fixture();
      expect(buildChain(f, ['--now', '2026-02-23T00:00:00Z'])).toEqual({
        code: 0,
        lines: [
          'served root ready: 14 files, 2 retained release(s), 1 expired, 1 chunk path(s) pruned',
        ],
      });
      expect(fs.existsSync(path.join(f.cwd, 'build/site-r4/_next/static/chunks/a.js'))).toBe(false);
    });

    test('rejects a malformed --now before building anything', () => {
      const f = fixture();
      expect(buildChain(f, ['--now', 'later'])).toEqual({
        code: 1,
        lines: [expect.stringMatching(/^::error::now must be an ISO 8601 date-time/)],
      });
      expect(fs.existsSync(path.join(f.cwd, 'build/site-r4'))).toBe(false);
      expect(fs.existsSync(path.join(f.cwd, 'build/meta/r4.json'))).toBe(false);
    });
  });

  test('chains a predecessor through the CLI', () => {
    const f = fixture();
    expect(ServedRootCli.run(baseArguments(f), environment(f.cwd)).code).toBe(0);
    writeTree(path.join(f.cwd, 'out2'), { ...OUT_FILES, '/_next/static/chunks/b.js': 'b' });
    fs.rmSync(path.join(f.cwd, 'out2/_next/static/chunks/a.js'));
    const result = ServedRootCli.run(
      [
        'out2',
        'build/site2',
        '--manifest',
        'build/meta/second.json',
        '--release',
        'r2',
        '--release-date',
        FIXED_NOW,
        '--predecessor',
        f.dest,
        '--predecessor-manifest',
        f.manifest,
        '--predecessor-digest',
        DIGEST,
      ],
      environment(f.cwd)
    );
    expect(result).toEqual({
      code: 0,
      lines: [
        'served root ready: 13 files, 1 retained release(s), 0 expired, 0 chunk path(s) pruned',
      ],
    });
    expect(fs.existsSync(path.join(f.cwd, 'build/site2/_next/static/chunks/a.js'))).toBe(true);
    expect(fs.existsSync(path.join(f.cwd, 'build/site2/_next/static/chunks/b.js'))).toBe(true);
  });

  describe('warnings of a successful build', () => {
    /** Builds on an image of `builds` earlier releases that all name the same chunk. */
    function buildOn(builds: number, extra: string[] = []) {
      const f = fixture();
      writeTree(path.join(f.cwd, 'previous'), { '/_next/static/chunks/old.js': 'old' });
      const entries = Array.from({ length: builds }, (_, i) => ({
        release: `p${i}`,
        releaseDate: FIXED_NOW,
        endOfService: null,
        abortedBeforeUserWeight: false,
        chunkIndex: ['/_next/static/chunks/old.js'],
      }));
      writeTree(f.cwd, {
        '/previous.json': JSON.stringify({ schema: 1, predecessorDigest: DIGEST, entries }),
      });
      const predecessor = ['--predecessor', 'previous', '--predecessor-manifest', 'previous.json'];
      const result = ServedRootCli.run(
        [...baseArguments(f), ...predecessor, '--predecessor-digest', DIGEST, ...extra],
        environment(f.cwd)
      );
      const kept = fs.existsSync(path.join(f.cwd, f.dest, '_next/static/chunks/old.js'));
      return { ...result, kept, warnings: result.lines.slice(1) };
    }

    test('names the number of builds above thirty and drops no chunk', () => {
      expect(buildOn(29)).toEqual(expect.objectContaining({ code: 0, warnings: [] }));
      const { code, kept, warnings } = buildOn(30);
      expect({ code, kept }).toEqual({ code: 0, kept: true });
      expect(warnings).toEqual([
        expect.stringMatching(/^::warning::the image holds the chunks of 31 builds, 0 MB in all; /),
      ]);
      expect(warnings[0]).toContain('expected at most 30 builds and 400 MB. No chunk was dropped');
    });

    test('names the size above 400 MB', () => {
      const stat = fs.statSync.bind(fs);
      const large = { size: 400_000_001 } as fs.Stats;
      const spy = jest
        .spyOn(fs, 'statSync')
        .mockImplementation(((file: string) =>
          file.endsWith('old.js') ? large : stat(file)) as typeof fs.statSync);
      const { code, kept, warnings } = buildOn(1);
      spy.mockRestore();
      expect({ code, kept }).toEqual({ code: 0, kept: true });
      expect(warnings).toEqual([expect.stringContaining('chunks of 2 builds, 400 MB in all')]);
    });

    test('names a release that prod serves and the predecessor image does not hold', () => {
      expect(buildOn(1, ['--serving-release', COMMIT]).warnings).toEqual([
        expect.stringMatching(new RegExp(`^::warning::prod serves ${COMMIT}, whose chunks`)),
      ]);
    });

    test('is silent when the image holds the release that prod serves', () => {
      const f = fixture();
      const argv = baseArguments(f).map(value => (value === 'r1' ? COMMIT : value));
      const result = ServedRootCli.run([...argv, '--serving-release', COMMIT], environment(f.cwd));
      expect(result.lines).toHaveLength(1);
    });
  });

  test('turns a bad invocation into one escaped error line', () => {
    const f = fixture();
    const result = ServedRootCli.run(['only-one'], environment(f.cwd));
    expect(result.code).toBe(1);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatch(/^::error::expected <out> and <dest>%0Ausage: /);
  });

  test('reports every listing error as its own annotation and writes no manifest', () => {
    const f = fixture();
    fs.rmSync(path.join(f.cwd, 'out/swagger.html'));
    const result = ServedRootCli.run(baseArguments(f), environment(f.cwd));
    expect(result).toEqual({
      code: 1,
      lines: ['::error::route target /swagger.html is missing from the served root'],
    });
    expect(fs.existsSync(path.join(f.cwd, f.manifest))).toBe(false);
  });

  test('names an unreadable policy, routes or predecessor manifest', () => {
    const f = fixture();
    const missing = ServedRootCli.run(
      [...baseArguments(f), '--policy', 'absent.json'],
      environment(f.cwd)
    );
    expect(missing.code).toBe(1);
    expect(missing.lines[0]).toMatch(/^::error::cannot read JSON .*absent\.json: /);

    fs.writeFileSync(path.join(f.cwd, 'broken.json'), '{nope');
    const broken = ServedRootCli.run(
      [...baseArguments(f), '--routes', 'broken.json'],
      environment(f.cwd)
    );
    expect(broken.lines[0]).toMatch(/^::error::cannot read JSON .*broken\.json: /);
  });

  test('fails when out does not exist', () => {
    const f = fixture();
    const result = ServedRootCli.run(
      ['absent', f.dest, '--manifest', f.manifest, '--release', 'r1', '--release-date', FIXED_NOW],
      environment(f.cwd)
    );
    expect(result.code).toBe(1);
    expect(result.lines[0]).toMatch(
      /^::error::out directory .*absent does not exist or is not a real directory$/
    );
  });
});

describe('scripts/ci/build-served-root.mjs', () => {
  function run(cwd: string, args: string[]) {
    return spawnSync(process.execPath, [CLI_PATH, ...args], { cwd, encoding: 'utf8' });
  }

  test('exits 0 and prints the summary with the repository policy and routes', () => {
    const f = fixture();
    const result = run(f.cwd, baseArguments(f));
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/^served root ready: 12 files, 0 retained release\(s\)/);
    expect(fs.existsSync(path.join(f.cwd, f.manifest))).toBe(true);
  });

  test('exits 1 with an ::error:: line on a bad listing and on bad usage', () => {
    const f = fixture();
    fs.rmSync(path.join(f.cwd, 'out/swagger.html'));
    const bad = run(f.cwd, baseArguments(f));
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain('::error::route target /swagger.html is missing');

    const usage = run(f.cwd, ['--bogus']);
    expect(usage.status).toBe(1);
    expect(usage.stdout).toMatch(/^::error::unknown option --bogus/);
  });

  test('refuses a served root inside out and a manifest inside the served root', () => {
    const f = fixture();
    const inside = run(f.cwd, [
      'out',
      'out/site',
      '--manifest',
      'm.json',
      '--release',
      'r',
      '--release-date',
      FIXED_NOW,
    ]);
    expect(inside.status).toBe(1);
    expect(inside.stdout).toContain('must not contain one another');

    const manifest = run(f.cwd, [
      'out',
      'site',
      '--manifest',
      'site/m.json',
      '--release',
      'r',
      '--release-date',
      FIXED_NOW,
    ]);
    expect(manifest.status).toBe(1);
    expect(manifest.stdout).toContain('outside the served root');
    expect(fs.existsSync(path.join(f.cwd, 'site'))).toBe(false);
  });
});
