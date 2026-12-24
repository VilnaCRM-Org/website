# CDN cache strategy

How long a browser and Cloudflare may keep each file of the site, who decides it, and where it is
tested. Issue #333 found that this was written down nowhere in the repository.

## Who sets what

`config/serving-policy.json` holds the `cache-control` values. `make generate-serving-config` writes
them as header rules into `config/serving/static-web-server.toml`, and the static server sends them.
Its built-in cache headers are off. The rules go from general to specific, because the later one
wins.

The 404 is the exception: the server alone gives it the class of its path. The local edge therefore
takes the 404 document from two internal paths of the server that have their own values
([edge contract](serving.md#edge-contract-s195-bootstrap-infrastructure)). The cluster gateway does
not do this yet ([class 4](#4-the-404)).

Two things are outside this repository:

- **Cloudflare** stores files by its own rules. It stores no `no-store` answer. For scripts, images
  and `robots.txt` it raises `max-age=0` to its own browser TTL of four hours, unless the zone is
  set to "Respect Existing Headers". That setting belongs to the platform ([first
  serve](runbooks/first-serve.md#before-the-first-serve)).
- **The cluster gateway** passes the values on. It removes `Last-Modified`
  (`deploy/chart/values.yaml` says why).

## The classes

### 1. Content-addressed: `/_next/static/**`

```text
cache-control: public, max-age=31536000, immutable
```

Every file here has a content hash in its name or lies under the id of its build: scripts, styles,
fonts, the images imported from `src/` and every image that `next-export-optimize-images` writes. A
new build never puts other bytes under an old name, so nothing ever has to be purged. The image also
keeps these files of earlier releases, for pages that are still open
([retention](serving.md#retention-model-summary)).

### 2. Everything else that is served

```text
cache-control: public, max-age=0, must-revalidate
```

The route documents, `swagger-schema.json`, `robots.txt`, `sitemap.xml`, `.well-known/security.txt`
and every file copied from `public/`. Their names stay the same and their bytes change with a
release, so a long time here means an old site. A browser may keep a copy but must ask before it
uses it.

The static server sends no `ETag`. It answers `If-Modified-Since` with 304, the cache class and the
security headers. On the clusters a browser has no date to ask with, because the gateway removes
`Last-Modified`.

### 3. Stored nowhere

```text
cache-control: no-store
```

- `/version.json`: the promotion to prod reads the running commit there. A stored copy would name
  the wrong release.
- `/sw.js` and `/layout/runtime-config.js`: with the four hours of Cloudflare a browser would keep
  an old worker or old settings after a release.

### 4. The 404

`public, max-age=60` in general: long enough for a burst of retries, short enough that a new page is
reachable soon. Under `/_next/static/` it is `no-store`: during a rollout a new page can ask an old
pod for its script, and that 404 must not be kept.

The local edge answers so. On the clusters the 404 comes straight from the server
([Who answers what](helm-chart.md#who-answers-what)). In general it then has the value of class 2,
which is safe. Under `/_next/static/` a Cloudflare rule of the platform replaces the one-year value
with `no-store` ([Missing scripts](helm-chart.md#missing-scripts)).

## Where the contract is proved

- _The values_: `src/test/unit/serving/serving-config.test.ts` pins each one, and
  `make lint-serving-config` fails when the committed files are not the generated ones.
- _A running server and edge_: `make lint-headers-live` compares the value on a page, a hashed
  asset, their 304 and both kinds of 404 with the policy; `src/test/serving/serving.spec.ts` covers
  the uncached files too. Both block a pull request.
- _The public site_: `scripts/ci/smoke-response-shape.sh` reads `/` and one hashed asset that the
  homepage names, and fails when a required directive is missing. It checks that the directives are
  there, not their order. It runs every 30 minutes and with `make smoke-prod`.

Not checked on the public site: the other files of class 2, class 3 and the 404 values. They were read
once, on 2026-12-23 ([snapshot](header-snapshot-2026-12.md)).

## Changing a class

- A new page or a new file in `public/` is class 2 without further work.
- If a file never changes in practice, import it from `src/`, so that it gets a hash and class 1. Do
  not write a rule for a single file.
- Never give a file without a hash a long time: every visitor keeps the old one until it expires,
  and nobody can shorten that afterwards.
- A file that must be fresh right after a release goes into `cacheClasses.uncached`.
