/**
 * Turns the test-stack export (`out/`) into the one the published image may serve (S19.5,
 * docs/serving.md "The image"). Called by `prepare-public-export.mjs` in the `served-root` stage
 * only, so the `production` image of the test stacks keeps its mock API address.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { Siblings } from './served-root.mjs';

const SCHEMA_FILE = 'swagger-schema.json';
/** The chart mounts this file; see docs/helm-chart.md. */
const MOUNTED_FILE = 'layout/runtime-config.js';
const OAUTH_URLS = ['authorizationUrl', 'tokenUrl', 'refreshUrl'];
const SIBLING_SUFFIXES = ['', '.br', '.gz'];
const SCRIPT_EXTENSIONS = ['.js', '.mjs', '.css'];
const TEXT_EXTENSIONS = [
  ...SCRIPT_EXTENSIONS,
  '.html',
  '.json',
  '.map',
  '.svg',
  '.txt',
  '.webmanifest',
  '.xml',
];

/** Scheme, optional JSON-escaped slashes, host (IPv6 in brackets), optional port. */
const URL_HOST = /\b(?:https?|wss?):(?:\\?\/){2}(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d+)?/gi;
const INTERNAL_SUFFIX = /\.(?:local|localhost|internal|intranet|lan|svc|test)$/;
const INTERNAL_IPV4 =
  /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./;

export class PublicExport {
  /**
   * Whether a URL host is one that only this project's own network can resolve. Library code
   * holds dummy base URLs such as `http://n` or `https://localhost`, so in a script a name
   * without a dot counts only with a port; everywhere else it always counts.
   */
  static isInternal(host, port, inScript) {
    const name = host.toLowerCase().replace(/\.$/, '');
    if (name.startsWith('[')) {
      return true;
    }
    if (INTERNAL_IPV4.test(name) || INTERNAL_SUFFIX.test(name)) {
      return true;
    }
    return !name.includes('.') && (port !== undefined || !inScript);
  }

  /** `<file>: <url>` for every internal host in the text files below `directory`, sorted. */
  static internalHosts(directory) {
    const files = fs
      .readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && TEXT_EXTENSIONS.includes(path.extname(entry.name)))
      .map(entry => path.join(entry.parentPath, entry.name));
    const hits = files.flatMap(file => {
      const inScript = SCRIPT_EXTENSIONS.includes(path.extname(file));
      return [...fs.readFileSync(file, 'utf8').matchAll(URL_HOST)]
        .filter(([, host, port]) => PublicExport.isInternal(host, port, inScript))
        .map(([url]) => `${path.relative(directory, file)}: ${url}`);
    });
    return [...new Set(hits)].sort();
  }

  /**
   * Points /swagger at the public API address of the committed contract: the server list and the
   * sign-in URLs, which the contract itself gives as `https://localhost`.
   */
  static setApiServer(directory, contractFile) {
    const url = JSON.parse(fs.readFileSync(contractFile, 'utf8')).servers?.[0]?.url;
    if (typeof url !== 'string' || !url.startsWith('https://')) {
      throw new Error(`${contractFile} names no https server`);
    }
    const file = path.join(directory, SCHEMA_FILE);
    const schema = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const scheme of Object.values(schema.components?.securitySchemes ?? {})) {
      for (const flow of Object.values(scheme.flows ?? {})) {
        for (const key of OAUTH_URLS.filter(name => name in flow)) {
          const { pathname, search } = new URL(flow[key], url);
          flow[key] = new URL(`${pathname}${search}`, url).href;
        }
      }
    }
    fs.writeFileSync(file, JSON.stringify({ ...schema, servers: [{ url }] }, null, 2));
    return url;
  }

  /**
   * Leaves the mount point out of the image. The readiness probe reads that path, so a missing
   * mount must be a 404, and a compressed sibling would be served instead of the mounted file.
   */
  static dropMountedFile(directory) {
    for (const suffix of SIBLING_SUFFIXES) {
      fs.rmSync(path.join(directory, `${MOUNTED_FILE}${suffix}`), { force: true });
    }
  }

  /**
   * Writes the `.br` and `.gz` copies that the server sends to a client which accepts them. It
   * never compresses a request itself (docs/serving.md, Q8), so without the copies every script
   * leaves the pod at its full size. A copy that is no smaller is left out. The schema gets none:
   * the test stack mounts its own over it, and the server would send the copy instead.
   */
  static compress(directory) {
    const files = fs
      .readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && Siblings.isCompressible(entry.name))
      .map(entry => path.join(entry.parentPath, entry.name))
      .filter(file => path.relative(directory, file) !== SCHEMA_FILE);
    for (const file of files) {
      const content = fs.readFileSync(file);
      const copies = [
        ['.br', zlib.brotliCompressSync(content)],
        ['.gz', zlib.gzipSync(content, { level: zlib.constants.Z_BEST_COMPRESSION })],
      ];
      for (const [suffix, copy] of copies.filter(([, bytes]) => bytes.length < content.length)) {
        fs.writeFileSync(`${file}${suffix}`, copy);
      }
    }
  }

  static prepare(directory, contractFile) {
    const url = PublicExport.setApiServer(directory, contractFile);
    PublicExport.dropMountedFile(directory);
    const hits = PublicExport.internalHosts(directory);
    if (hits.length > 0) {
      throw new Error(`the export names internal hosts:\n  ${hits.join('\n  ')}`);
    }
    PublicExport.compress(directory);
    return url;
  }
}
