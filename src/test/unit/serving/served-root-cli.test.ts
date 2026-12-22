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
      '--predecessor-end-of-service',
      '2026-02-28T00:00:00Z',
      '--predecessor-aborted',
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
      predecessor: {
        dir: 'prev',
        manifestPath: 'prev.json',
        digest: DIGEST,
        endOfService: '2026-02-28T00:00:00Z',
        aborted: true,
      },
    });
  });

  test('a predecessor without an end of service parses with null', () => {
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
      endOfService: null,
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
      'an end of service without a predecessor',
      [...base, '--predecessor-end-of-service', FIXED_NOW],
      /need --predecessor/,
    ],
    [
      'an abort flag without a predecessor',
      [...base, '--predecessor-aborted'],
      /need --predecessor/,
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
      '--predecessor-end-of-service <iso>',
      '--predecessor-aborted',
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
        'served root ready: 8 files, 0 retained release(s), 0 expired, 0 chunk path(s) pruned',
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
    // Four releases in a chain: r1 ends service a week before FIXED_NOW, r2 and r3 after it.
    // The two newest closed releases are guaranteed, so only r1 can expire, and only once the
    // clock is more than fourteen days past its end of service.
    // Each step builds a release and closes its predecessor at the paired end of service.
    const STEPS: ReadonlyArray<readonly [release: string, predecessorEndOfService: string]> = [
      ['r2', '2026-01-25T00:00:00Z'],
      ['r3', '2026-01-26T00:00:00Z'],
      ['r4', '2026-01-27T00:00:00Z'],
    ];

    function buildChain(
      f: ReturnType<typeof fixture>,
      now: string[]
    ): ReturnType<typeof ServedRootCli.run> {
      expect(ServedRootCli.run(baseArguments(f), environment(f.cwd)).code).toBe(0);
      let previous = { dest: f.dest, manifest: f.manifest };
      let result = { code: 0, lines: [] as string[] };

      for (const [release, predecessorEndOfService] of STEPS) {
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
            '--predecessor-end-of-service',
            predecessorEndOfService,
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
          'served root ready: 11 files, 3 retained release(s), 0 expired, 0 chunk path(s) pruned',
        ],
      });
      expect(fs.existsSync(path.join(f.cwd, 'build/site-r4/_next/static/chunks/a.js'))).toBe(true);
    });

    test('expires the oldest release once --now is past its window', () => {
      const f = fixture();
      expect(buildChain(f, ['--now', '2026-02-20T00:00:00Z'])).toEqual({
        code: 0,
        lines: [
          'served root ready: 10 files, 2 retained release(s), 1 expired, 1 chunk path(s) pruned',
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
        '--predecessor-end-of-service',
        FIXED_NOW,
      ],
      environment(f.cwd)
    );
    expect(result).toEqual({
      code: 0,
      lines: [
        'served root ready: 9 files, 1 retained release(s), 0 expired, 0 chunk path(s) pruned',
      ],
    });
    expect(fs.existsSync(path.join(f.cwd, 'build/site2/_next/static/chunks/a.js'))).toBe(true);
    expect(fs.existsSync(path.join(f.cwd, 'build/site2/_next/static/chunks/b.js'))).toBe(true);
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
    expect(result.stdout).toMatch(/^served root ready: 8 files, 0 retained release\(s\)/);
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
