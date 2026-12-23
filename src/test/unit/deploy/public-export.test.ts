/**
 * The step between the test-stack export and the published image (S19.5): no address that only
 * the project's own network can resolve may reach a visitor (docs/serving.md "The image").
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { PublicExport } from '../../../../scripts/ci/public-export.mjs';

const API = 'https://api.example.com';

let site: string;
let contract: string;

function write(file: string, content: string): void {
  const target = path.join(site, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

const readSchema = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(site, 'swagger-schema.json'), 'utf-8')) as Record<
    string,
    unknown
  >;

const SCHEMA = {
  openapi: '3.1.0',
  servers: [{ url: 'http://mockoon:8080' }],
  components: {
    securitySchemes: {
      OAuth2: {
        type: 'oauth2',
        flows: {
          authorizationCode: {
            authorizationUrl: 'https://localhost/api/oauth/dialog?x=1',
            tokenUrl: 'https://localhost/api/oauth/token',
          },
        },
      },
      Bearer: { type: 'http' },
    },
  },
};

beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-export-'));
  site = path.join(root, 'out');
  contract = path.join(root, 'openapi.json');
  fs.writeFileSync(contract, JSON.stringify({ servers: [{ url: API }] }));
  write('index.html', '<a href="https://vilnacrm.com">VilnaCRM</a>');
  write('swagger-schema.json', JSON.stringify(SCHEMA));
});

afterEach(() => {
  fs.rmSync(path.dirname(site), { recursive: true, force: true });
});

describe('PublicExport.prepare', () => {
  it('names the public API for requests and for sign-in', () => {
    expect(PublicExport.prepare(site, contract)).toBe(API);

    expect(readSchema()).toEqual({
      openapi: '3.1.0',
      servers: [{ url: API }],
      components: {
        securitySchemes: {
          OAuth2: {
            type: 'oauth2',
            flows: {
              authorizationCode: {
                authorizationUrl: `${API}/api/oauth/dialog?x=1`,
                tokenUrl: `${API}/api/oauth/token`,
              },
            },
          },
          Bearer: { type: 'http' },
        },
      },
    });
  });

  it('accepts a schema without sign-in', () => {
    write('swagger-schema.json', '{}');

    PublicExport.prepare(site, contract);

    expect(readSchema()).toEqual({ servers: [{ url: API }] });
  });

  it.each([['{}'], ['{"servers":[]}'], ['{"servers":[{"url":"http://api.example.com"}]}']])(
    'refuses a contract without an https server: %s',
    content => {
      fs.writeFileSync(contract, content);

      expect(() => PublicExport.prepare(site, contract)).toThrow('names no https server');
    }
  );

  it('refuses a contract that names an internal host', () => {
    fs.writeFileSync(contract, JSON.stringify({ servers: [{ url: 'https://gateway:8443' }] }));

    expect(() => PublicExport.prepare(site, contract)).toThrow('swagger-schema.json: https://');
  });

  it('names every file and internal address, and changes no page', () => {
    write('en/docs/api.html', '<a href="http://mockoon:8080/api">API</a>');
    write('_next/static/a.js', 'fetch("http://10.0.0.5/x"); fetch("http://mockoon:8080/y")');

    expect(() => PublicExport.prepare(site, contract)).toThrow(
      [
        'the export names internal hosts:',
        '  _next/static/a.js: http://10.0.0.5',
        '  _next/static/a.js: http://mockoon:8080',
        '  en/docs/api.html: http://mockoon:8080',
      ].join('\n')
    );
  });

  it('leaves the mounted script and its compressed copies out, and nothing else', () => {
    const files = ['runtime-config.js', 'runtime-config.js.br', 'runtime-config.js.gz', 'other.js'];
    files.forEach(file => write(`layout/${file}`, ''));

    PublicExport.prepare(site, contract);

    expect(fs.readdirSync(path.join(site, 'layout'))).toEqual(['other.js']);
  });
});

describe('PublicExport.compress', () => {
  const read = (file: string): Buffer => fs.readFileSync(path.join(site, file));
  const LONG = 'const name = "VilnaCRM";\n'.repeat(50);

  it('writes a br and a gz copy with the bytes of the file, as part of prepare', () => {
    write('_next/static/a.js', LONG);

    PublicExport.prepare(site, contract);

    expect(zlib.brotliDecompressSync(read('_next/static/a.js.br')).toString()).toBe(LONG);
    expect(zlib.gunzipSync(read('_next/static/a.js.gz')).toString()).toBe(LONG);
    expect(read('_next/static/a.js').toString()).toBe(LONG);
  });

  it('writes no copy that is larger, of an image, or of the schema that a test stack mounts', () => {
    write('tiny.js', 'a');
    write('photo.png', LONG);
    write('swagger-schema.json', LONG);
    write('docs/swagger-schema.json', LONG);

    PublicExport.compress(site);

    const copies = fs
      .readdirSync(site, { recursive: true })
      .map(String)
      .filter(file => /\.(?:br|gz)$/.test(file));
    expect(copies).not.toContain('tiny.js.br');
    expect(copies.filter(file => file.startsWith('photo'))).toEqual([]);
    expect(copies.filter(file => file.includes('swagger')).sort()).toEqual([
      'docs/swagger-schema.json.br',
      'docs/swagger-schema.json.gz',
    ]);
  });
});

describe('PublicExport.internalHosts', () => {
  it.each([
    'http://mockoon',
    'http://website-prod:3001',
    'https://localhost',
    'http://127.0.0.1:4000',
    'http://10.1.2.3',
    'http://172.16.0.1',
    'http://192.168.1.1',
    'http://169.254.1.1',
    'http://100.64.0.1',
    'http://[::1]:3000',
    'ws://prod:3001',
    'https://api.website.svc.cluster.local',
    'http://website.localhost',
    'http://db.internal.',
    String.raw`http:\/\/mockoon`,
  ])('finds %s in a page', url => {
    write('index.html', `<p>${url}/path</p>`);
    write('swagger-schema.json', '{}');

    expect(PublicExport.internalHosts(site)).toEqual([`index.html: ${url}`]);
  });

  it.each([
    'https://api.vilnacrm.com',
    'http://runtime-config-not-rendered.invalid',
    'http://172.32.0.1',
    'http://100.128.0.1',
    'http://www.w3.org',
  ])('accepts %s', url => {
    write('index.html', `<p>${url}/path</p>`);
    write('swagger-schema.json', '{}');

    expect(PublicExport.internalHosts(site)).toEqual([]);
  });

  it('accepts the dummy base URLs of libraries in a script, but not with a port', () => {
    write('swagger-schema.json', '{}');
    write('a.js', 'new URL(a,"http://n");new URL(b,"https://localhost");');
    expect(PublicExport.internalHosts(site)).toEqual([]);

    write('a.js', 'fetch("http://localhost:4000/graphql")');
    expect(PublicExport.internalHosts(site)).toEqual(['a.js: http://localhost:4000']);
  });

  it('reads text files only', () => {
    write('swagger-schema.json', '{}');
    write('photo.png', 'http://mockoon:8080');

    expect(PublicExport.internalHosts(site)).toEqual([]);
  });
});
