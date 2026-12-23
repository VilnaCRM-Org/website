// The two layers of `lint-headers.mjs --live` for tests/bats/ci_scripts.bats (S19.4): a stand-in
// for the static server and one for the edge in front of it, each on a port the OS chooses.
//
// The healthy answers come from the committed policies, so this fixture cannot drift from them.
// An optional JSON file spoils one answer: {"layer","kind","drop"?,"set"?,"status"?,"body"?}.
// The kinds are page, asset, unknown, unknownHashed, post and options, and `304` for a
// revalidation. Dependency-free (node: built-ins only).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const security = read('config/security-headers.json').headers;
const { cacheClasses, notFound } = read('config/serving-policy.json');
const fault = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : null;

const ASSET = '/_next/static/chunks/app.abc123.js';
const LAST_MODIFIED = 'Thu, 24 Dec 2026 00:00:00 GMT';
const html = cacheControl => ({
  ...security,
  'cache-control': cacheControl,
  'content-type': notFound.contentType,
});

function kindOf(request) {
  if (request.method === 'POST' || request.method === 'OPTIONS') {
    return request.method.toLowerCase();
  }
  if (request.url === '/' || request.url === ASSET) {
    if (request.headers['if-modified-since']) return '304';
    return request.url === '/' ? 'page' : 'asset';
  }
  return request.url.startsWith('/_next/static/') ? 'unknownHashed' : 'unknown';
}

function healthy(layer, kind, url) {
  const cache =
    url === ASSET ? cacheClasses.immutable.cacheControl : cacheClasses.revalidate.cacheControl;
  const file = { ...html(cache), 'last-modified': LAST_MODIFIED };
  const page = `<script src="${ASSET}"></script>`;
  const edge = layer === 'edge';
  switch (kind) {
    case 'page':
    case 'asset':
      return { status: 200, headers: file, body: page };
    case '304':
      return { status: 304, headers: file, body: '' };
    case 'post':
      // The server alone refuses a method without any configured header.
      return edge
        ? { status: 403, headers: security, body: 'x' }
        : { status: 405, headers: {}, body: '' };
    case 'options':
      return {
        status: edge ? 403 : 204,
        headers: { ...security, ...(edge ? {} : { allow: 'GET, HEAD, OPTIONS' }) },
        body: '',
      };
    default: {
      const missing =
        kind === 'unknownHashed' ? notFound.hashedMissCacheControl : notFound.cacheControl;
      return {
        status: 404,
        headers: edge ? html(missing) : security,
        body: edge ? '<h1>404</h1>' : '',
      };
    }
  }
}

function start(layer) {
  const server = http.createServer((request, response) => {
    const kind = kindOf(request);
    const answer = healthy(layer, kind, request.url);
    if (fault !== null && fault.layer === layer && fault.kind === kind) {
      Object.assign(answer, {
        status: fault.status ?? answer.status,
        body: fault.body ?? answer.body,
      });
      answer.headers = { ...answer.headers, ...fault.set };
      delete answer.headers[fault.drop];
    }
    response.writeHead(answer.status, answer.headers);
    response.end(answer.body);
  });
  server.listen(0, '127.0.0.1', () => {
    process.stdout.write(`${layer}=http://127.0.0.1:${server.address().port}\n`);
  });
}

start('direct');
start('edge');
