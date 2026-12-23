# CDN cache strategy

Issue #333 found that the only cache directive anywhere in this repository was the
`max-age=60` on the synthetic 404, and that the policy separating long-lived hashed
assets from short-lived HTML — if one existed — lived only in the CodePipeline and
CloudFront configuration of the infrastructure repository, invisible to anyone reading
this one. This document is the in-repo half of that policy: the cache classes the static
export produces, the `cache-control` each class needs, and where that contract is (and
is not yet) proved.

## Owner in the container build (S19.3)

For a container that serves the export, the classes below are emitted by the
generator, not requested from infrastructure: `config/serving-policy.json` holds the
`cache-control` of class 1 (`/_next/static/**`, `public, max-age=31536000, immutable`)
and class 2 (everything else, `public, max-age=0, must-revalidate`), and
`scripts/ci/generate-serving-config.mjs` writes them as `[[advanced.headers]]` rules of
`config/serving/static-web-server.toml`, class 1 after class 2 because the later entry
wins (spike Q10). Three files are `no-store`. `/version.json`: the promotion to prod reads the
running commit there, so a stored copy would name the wrong release. `/sw.js` and
`/layout/runtime-config.js`: Cloudflare stores scripts and raises their `max-age=0` to its own
browser TTL of four hours (seen on test, 2026-12-23), so a browser would keep an old worker or old
settings after a release. Cloudflare stores no `no-store` answer. Other files outside
`/_next/static/`, such as `robots.txt` and the icons, still get the four hours until the zone is set
to "Respect Existing Headers"; that setting is not in this repository. The built-in cache headers
are off. The synthetic 404 (class 3) is `public, max-age=60`, and `no-store` under
`/_next/static/`, served by the gateway's `errors` middleware from two internal paths of the
server, so a chunk miss during a
rollout is never cached.

Validators are `Last-Modified` based: the server sends no ETag, and answers
`If-Modified-Since` with 304 and the six security headers. Pre-compressed `.br` and
`.gz` siblings are planned to be served by `compression-static` with `Vary: accept-encoding`
(no sibling is produced yet), and nothing is compressed at request time.
`src/test/serving/serving.spec.ts` proves every class and the 304 against a live server and
its edge; the `Content-Encoding` negotiation is only recorded there, not proven, until
T19.16.2 produces the siblings. Everything about S3 and CloudFront below stays the
description of the current production path **until S19.9**.

## Who sets what

[ADR 0001](adr/0001-static-export-s3-cloudfront.md) ships `out/` to S3 behind CloudFront;
the deploy job used to only _trigger_ the pipeline, until it was retired on 2026-12-11
([deployment runbook](deployment-runbook.md)). Three places can put a `cache-control`
header on a response, and only one of them is in this repository:

- **S3 object metadata**, written by the pipeline's upload step
  (`website-infrastructure`) — the origin `cache-control` per object, keyed by path or
  type.
- **CloudFront cache policy and response-headers policy** (`website-infrastructure`) —
  how long the edge keeps an object, and the headers added on the way out.
- **`scripts/cloudfront_routing.js`**, the viewer-request function (this repository) —
  the synthetic 404 only: `public, max-age=60`.

So this page is a **contract the infrastructure must satisfy**, derived from what
`make build-out` actually emits, not a description of a setting this repository can
change. The classes below are the request; the [verification](#where-the-contract-is-proved)
section is honest about how much of it is currently observed.

## The three cache classes

Every path the export produces falls into exactly one of these. The edge allow-list in
`scripts/cloudfront_routing.js` (see [edge-routing.md](edge-routing.md)) already
partitions the same set, so a path that reaches the origin is always one of them.

### 1. Content-addressed — `/_next/static/**`

Everything Next writes under `_next/static/` carries a content hash in its name or sits
under a per-build id directory: chunks (`chunks/<id>.<hash>.js`), stylesheets
(`css/<hash>.css`), the self-hosted font files (`media/<name>.<hash>.woff2`), the SVGs imported
from `src/`, and every raster `next-export-optimize-images` writes
(`chunks/images/**/<name>.<hash>_<width>.webp`, see `export-images.config.js`). A new
build never overwrites one of these paths with different bytes; it emits new paths.

Required header:

```text
cache-control: public, max-age=31536000, immutable
```

`immutable` is what stops browsers revalidating on reload; the year is the RFC 9111
ceiling clients honour. Nothing needs invalidating in this class, ever, which is why
hashed paths can make up the bulk of the edge allow-list at no operational cost.

### 2. Un-hashed — documents, metadata, and `public/` copies

The route documents (`index.html`, `en.html`, `swagger.html`, `en/docs/api.html`,
`404.html`, `offline.html` — the set in `config/routes.json` plus the two error
documents), `swagger-schema.json`, `robots.txt`, `sitemap.xml`,
`.well-known/security.txt`, `sw.js`, and every file copied verbatim from `public/`
(`favicon.svg`, `layout/**`, `images/**`). These paths are stable across builds and their
bytes change on every deploy, so a long browser TTL here is a stale site.

Required header:

```text
cache-control: public, max-age=0, must-revalidate
```

The browser may keep a copy but must revalidate it; S3 serves an `ETag`, so a
revalidation of an unchanged document costs a `304`, not a transfer. CloudFront may hold
these objects longer through `s-maxage` or its cache policy **only if** the deploy makes
the new build visible inside the readiness window the post-deploy smoke test already
assumes — about ten minutes (`docs/deployment-runbook.md`, "Post-deploy smoke test").
The pipeline meets that either by invalidating this class after the upload or by keeping
the edge TTL under the window; which one is the infrastructure repository's decision.
The readiness probes in `make smoke-prod` only sample this class — they fetch `/` and
`/swagger` — so a stale un-probed object (`sw.js`, `swagger-schema.json`, another route
document) passes them today; covering the rest is part of the probe described under
[verification](#where-the-contract-is-proved).

Two entries in this class are stricter than the rest:

- `sw.js` — a service-worker script fetched from a long-lived cache can pin an old
  `offline.html` for as long as the browser's update check tolerates. Serve it with
  `max-age=0`; the worker itself is deliberately not a caching layer
  ([offline-shell.md](offline-shell.md)).
- `swagger-schema.json` — regenerated from the pinned contract on every build; a stale
  copy shows the previous API version on `/swagger` under the current one's document
  version.

### 3. The synthetic 404

Generated by the viewer-request function before the cache, so CloudFront never stores
it. `scripts/cloudfront_routing.js` sets `cache-control: public, max-age=60` itself so a
browser may hold a negative response for at most a minute — long enough to absorb a
retry storm, short enough that a route added by the next deploy is reachable
immediately. This is the one directive the repository owns outright;
`src/test/edge/cloudfront-routing.test.ts` pins the exact value on every PR.

## Where the contract is proved

- _Every exported path is in exactly one class_ — `scripts/ci/verify-edge-allowlist.mjs`
  runs the edge handler over `out/` on every PR.
- _The synthetic 404 carries `max-age=60`_ — `src/test/edge/cloudfront-routing.test.ts`,
  in the 100 % `edge` layer.
- _The security headers reach the live edge_ — `make smoke-prod`'s header probe, run by
  hand (there is no automated post-deploy trigger for it any more).
- _The CDN becomes visible within the window_ — the homepage and `/swagger` probes in
  `make smoke-prod` (`scripts/ci/uptime-check.sh` with the deploy-sized 24 x 15s
  budget), which retry until `/` and `/swagger` answer; the other class-2 paths are not
  sampled.
- _Classes 1 and 2 carry the headers above_ — `scripts/ci/smoke-response-shape.sh`
  fetches `/` (class 2) and, from a `/_next/static/**.(js|css)` reference read out of
  that HTML, one live class-1 asset (never hardcoded — the filename is content-hashed
  per build), then grades each response's `cache-control` for the required directives'
  **presence** (S3 and CloudFront do not promise a fixed serialization order). It runs
  on every invocation of the script — including `make smoke-prod`, run by hand — and
  reports `::warning::`, never `::error::`, for the same reason as the header check on
  the 404:
  the gap could be the pipeline's S3 upload step or the infrastructure repository's
  cache policy, and production has never been observed on this path. Promotion
  condition: once one green deploy reports no cache-control warnings, promote these to
  blocking too, the same rule the header check follows. Coverage for the probe itself —
  correct and incorrect shapes for both classes, and the no-asset-found and
  homepage-unreachable fallbacks — lives in `tests/bats/smoke_response_shape.bats`.

## Changing a class

- A new page is class 2 by construction; register it per
  [extending-the-website.md](extending-the-website.md) and nothing here changes.
- A new `public/` file is class 2. If it is large and immutable in practice (a font, a
  video), import it from `src/` instead so it is hashed into class 1 — do not add a
  per-file TTL exception to the infrastructure for it.
- Never move a class-2 path to class 1 by giving it a long TTL: an un-hashed path with
  `immutable` is a stale site until every visitor's cache expires, and there is no
  in-repo way to shorten that afterwards.
