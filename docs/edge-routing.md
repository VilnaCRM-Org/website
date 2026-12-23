# Edge routing

Which address of the site gives which file, and why every other address gives the site's own 404.
The companion for the headers is [`security-headers.md`](security-headers.md), for caching
[`cdn-cache-strategy.md`](cdn-cache-strategy.md). The measurements behind the choices are in
[`serving.md`](serving.md); the decision for this way of serving is
[ADR 0020](adr/0020-static-server-behind-the-cluster-gateway.md).

## Who decides what

No code of this repository runs while a request is answered. Everything is decided when the image is
built, from three reviewed files:

- `config/routes.json`: the routes, generated from `pages/` by `make generate-routes`.
- `config/serving-policy.json`: the allow-list, the cache classes and the 404 document.
- `config/security-headers.json`: the six security headers.

`make generate-serving-config` writes three committed files from them: the configuration of the
static server (`config/serving/static-web-server.toml`), the 404 document
(`config/serving/404.html`) and the configuration of the local edge
(`config/serving/edge-dynamic.yml`). Nobody edits these by hand: `make lint-serving-config` fails
when they differ from what the generator writes.

A change is live when an image that holds it is released
([deployment runbook](deployment-runbook.md)). Nothing has to be published separately.

## Fail-closed by construction (issue #383)

The served root is a copy of the export that holds only the allow-listed files
(`scripts/ci/build-served-root.mjs`). A path outside the list is a missing file, so it gives the 404
page. There is no decision at request time that could go wrong, and no error path that could let a
request through.

The rule was made when the site had a storage bucket behind a CDN and passed unknown paths through:
`/secret.json`, `/.env`, `/backup/db.sql` and `/*.map` all reached the bucket.

The lists of `config/serving-policy.json`:

- **`directories`**: the top-level directories that may serve files.
- **`files`**: exact paths at the root. They are matched exactly, so an unexpected `/secret.json`
  cannot ride in beside the legitimate `/swagger-schema.json`. `/en.html` needs its own entry: the
  directory `en` covers `/en/docs/api.html`, not a file at the root. `/offline.html` and `/sw.js`
  publish the offline page and its worker (issue #338). `/.well-known/security.txt` is listed
  exactly, which is tighter than opening the directory.
- **`extensions`**: what a file in one of the directories may end with. `json` is absent on purpose:
  the only exported `.json` files are at the root and matched exactly. `map` must never be added:
  browser source maps are off, and publishing one would leak the sources.

Two gates hold the lists to the export:

- `scripts/ci/verify-edge-allowlist.mjs` checks every file of a fresh export on each pull request.
  It fails when a file that the site needs is not on the list. If it fails, add the new path; never
  widen a list beyond what the export holds.
- The build of the served root fails when a route has no file, or when a document is served that is
  neither a route nor denied.

`make lint-prod-guardrails` (assertion B2) also refuses an emptied list, a `map` extension, a
wildcard and a 404 without status 404, body or title.

## Routes

`next.config.js` leaves `trailingSlash` unset, so the export is flat: one `<route>.html` for each
route, and only `/` is an `index.html`. The generator writes one rewrite for each route of
`config/routes.json` and one for its form with a trailing slash. A new page needs no hand-written
entry ([extending the website](extending-the-website.md#add-a-page)).

The server also answers `/X` with `X.html` by itself. For a document that is not a route, the
generator therefore writes a rewrite to a file that does not exist: `/offline`, `/index` and `/404`,
each with its trailing-slash form. `/offline` is exported but is no route on purpose, because the
service worker loads it as `/offline.html` ([`offline-shell.md`](offline-shell.md)).

A rewrite to a file that is missing was the fault of issue #333: `/about` and `/en` pointed at
objects that the export never writes. `src/test/unit/routes/route-manifest.test.ts` holds the
rewrites to `pages/` in both directions, and the build of the served root checks that every target
exists.

The weekly link check reads the same rewrites (issue #508): `scripts/ci/link-check-remaps.mjs`
turns each one into a lychee `--remap` rule. A link to `/swagger` resolves to `out/swagger.html`,
and a link to a path that is not a route, such as `/offline`, still fails.

## Escapes and dot segments

The server decodes a percent escape before it looks for the file, so `/%73w.js` gives `/sw.js`.
Traefik resolves unreserved escapes and dot segments before it chooses a route. Both can only give
another spelling of a file that is on the allow-list, never a file outside it, because no such file
is in the image. When the root is built, `scripts/ci/served-root.mjs` refuses a file with a `%`, a
dot segment or a leading dot in its name, except the exact entry for `security.txt`.

Refusing the spelling itself is the task of a Cloudflare rule on the raw path, which the platform
owns. The measurements and the open part are in
[Percent-escapes at the edge](serving.md#percent-escapes-at-the-edge).

## The 404 document

Every unknown path gets one document, `config/serving/404.html`, with status 404. Its cache time is
in [`cdn-cache-strategy.md`](cdn-cache-strategy.md#4-the-404).

Past incidents each came from a wrong part of this answer: a 500 in place of the 404 (#226, #229),
no `content-type`, so Safari downloaded the page (#235), and no body (#249). The live spec, `make
lint-headers-live` and the smoke check test all three parts.

The document needs nothing else to load: no stylesheet, no font, no script (issue #339). Its colours
are the site's own, `#1A1C1E` (`darkPrimary` in `src/components/ui-color-theme`) on white, 16.8:1.
It is written in Ukrainian first and then in English, because the server has one file for every
unknown path. `make test-a11y` scans it.

`pages/404.tsx` is the same content inside the real page frame, exported as `/404.html`. The server
does not use it for unknown paths; see [`seo-surface.md`](seo-surface.md#error-documents).

## Where the contract is proved

- `src/test/unit/serving/`: the generator, the allow-list and the reader of the generated file.
- `src/test/serving/serving.spec.ts`: the answers of a running server and edge
  (`make test-serving`), also against the built image (`make test-image`).
- `make lint-prod-guardrails`, assertions B2 and D2: the lists are intact, the committed files are
  the generated ones, and they stay below their size limits.
- `scripts/ci/verify-edge-allowlist.mjs`: the lists cover the export.
- `scripts/ci/smoke-response-shape.sh`: the public site, every 30 minutes and by hand with
  `make smoke-prod`.
