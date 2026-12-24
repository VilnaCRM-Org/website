// Prints, as a smoke-origin.mjs config, the 404 that the edge serves for an unknown page (#329).
//
// smoke-response-shape.sh blocks on a marker it expects in the body. Serving the generated
// document, rather than a hand-copied fixture body, is what keeps the two from drifting apart:
// reword the title in config/serving-policy.json and the parity case in
// tests/bats/smoke_response_shape.bats goes red.
// Dependency-free (node: built-ins only) so it runs wherever `make test-bats` runs.
import fs from 'node:fs';
import path from 'node:path';

const config = path.resolve(import.meta.dirname, '../../../config');
const read = file => fs.readFileSync(path.join(config, file), 'utf8');
const { status, contentType, cacheControl } = JSON.parse(read('serving-policy.json')).notFound;
const { headers } = JSON.parse(read('security-headers.json'));

process.stdout.write(
  `${JSON.stringify({
    status,
    headers: { ...headers, 'content-type': contentType, 'cache-control': cacheControl },
    body: read('serving/404.html'),
  })}\n`
);
