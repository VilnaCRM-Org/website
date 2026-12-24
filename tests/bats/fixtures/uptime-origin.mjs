// A stand-in origin for tests/bats/uptime_check.bats (issue #336).
//
// The sibling smoke-origin.mjs replays one response shape per REQUEST, which is
// the right model for a script that probes a single unknown URI. The uptime check
// probes two known documents — `/` and `/swagger` — and the cases that matter are
// the ones where they disagree: the homepage is up while the API docs are gone,
// or the homepage recovers on the second attempt while the other never does. So
// this fixture keys its shapes by PATH, and each path may carry a list replayed
// one entry per request to that path.
//
// A path the config does not name answers the site's own 404: the generated document with the
// headers of the policies, as edge-404-shape.mjs builds it from the committed files. So a
// case that configures only `/` is a case where `/swagger` is missing.
//
// Requests to a `www.` host answer from the config's `www` object when it has one, so a case can
// take that host down alone.
//
// Dependency-free (node:http only) so it runs wherever `make test-bats` runs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));

const NOT_FOUND = JSON.parse(
  execFileSync(process.execPath, [path.join(import.meta.dirname, 'edge-404-shape.mjs')], {
    encoding: 'utf8',
  })
);

const served = new Map();

function shapesFor(host, pathname) {
  const site = host.startsWith('www.') ? (config.www ?? config) : config;
  const configured = site[pathname];
  if (configured === undefined) {
    return [NOT_FOUND];
  }
  return Array.isArray(configured) ? configured : [configured];
}

const server = http.createServer((request, response) => {
  // The log lets a case assert under which name the script asked.
  process.stdout.write(`UA=${request.headers['user-agent']} ${request.method} ${request.url}\n`);
  const { pathname } = new URL(request.url, 'http://127.0.0.1');
  const responses = shapesFor(request.headers.host, pathname);
  const count = served.get(pathname) ?? 0;
  served.set(pathname, count + 1);
  const shape = responses[Math.min(count, responses.length - 1)];
  const headers = { ...(shape.headers ?? {}) };
  // `writeHead` stringifies a header value, so a JSON `null` would reach the wire
  // as the literal `content-type: null` — present and wrong, when the case being
  // staged is a header that is ABSENT. Deleting the key is what omits it.
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) {
      delete headers[name];
    }
  }
  response.writeHead(shape.status ?? 200, headers);
  response.end(shape.body ?? '');
});

server.listen(0, '127.0.0.1', () => {
  process.stdout.write(`PORT=${server.address().port}\n`);
});
