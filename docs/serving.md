# Serving the static export

How the website is served from a container: the pinned static server, the edge in front
of it, what the capability spike measured, and how to run the whole stack locally. The
planning bundle is `specs/546-k8s-static-web-server/`; this page is the in-repo record
of story S19.3 (issue #552) and the contract that S19.5 and S19.7 build on. The
CloudFront material of [`edge-routing.md`](edge-routing.md),
[`security-headers.md`](security-headers.md) and
[`cdn-cache-strategy.md`](cdn-cache-strategy.md) stays in force until S19.9 retires it.

## Pieces

- `config/serving-policy.json`: the non-routing policy (allow-list, cache classes, 404
  parameters, server).
- `config/routes.json`: the routes; the rewrites of the server come from here.
- `config/security-headers.json`: the six security headers (WEB-FR-13), unchanged.
- `config/serving/`: generated and committed, `static-web-server.toml`, the branded
  `404.html` and the edge's Traefik `edge-dynamic.yml`.
- `docker-compose.serving.yml`: the local stack, the server and a Traefik edge.
- `docker/serving-edge/traefik.yml`: the static Traefik configuration (hand-written); its
  dynamic counterpart is generated into `config/serving/edge-dynamic.yml`, the contract S19.5
  reproduces.
- `src/test/serving/serving.spec.ts`: request-only Playwright spec for both layers.
- `src/test/a11y/generated-404.a11y.spec.ts`: axe scan of the generated 404.

The generated 404 document is read by the server from `/etc/static-web-server`, outside
the served root, so no URL reaches it (Q5). `/404.html` inside the root is Next's own
export page and an allow-listed file.

## Pins

- static-web-server, image `ghcr.io/static-web-server/static-web-server`, tag `2.44.4`,
  digest:

  ```text
  sha256:9816c7236b4ff2b591f0866870943efd56887803bf6fd4e7d7195790933b58d9
  ```

- Traefik (edge only), image `public.ecr.aws/docker/library/traefik`, tag `v3.6.25`,
  digest:

  ```text
  sha256:31267173a15b4944e797a76ffd9c419707c8d8b32fe5b610f80cd0cfa05f372d
  ```

The server digest is the OCI index, so it covers `linux/amd64`
(`sha256:fccd4ad6...`) and `linux/arm64` (`sha256:1439755a...`). Bump a pin only through a
reviewed change that re-runs the spec below.

### arm64

The index carries an arm64 manifest, but the spike host is amd64 without emulation, so
the arm64 run is **deferred**. Per ADR W-23 and T19.7.3 arm64 follows M-WEB in S24.2: the
arm64 half of T19.3.1 moves to S24.2, and S19.7 stays amd64-only until then.

### Registry check (feeds S19.7)

- **Server image, GHCR.** `ghcr.io/static-web-server/...` is outside the
  `public.ecr.aws/docker/library/` namespace, so it is not subject to the ECR Public
  anonymous-pull quota that `scripts/ci/ecr-mirror.sh` exists for, and that script
  deliberately leaves it alone. No ECR mirror is needed on that account. S19.7 still has
  to pull it by digest once from a GitHub runner and from the cluster to confirm there is
  no GHCR rate refusal; this spike could only pull from a developer host.
- **Edge image, ECR Public.** Traefik is in `docker/library`, digest-pinned, so
  `ecr-mirror.sh` can derive `mirror.gcr.io/library/traefik@sha256:...` for it. The
  script reads Dockerfile `FROM` lines and Compose-built services; it does not read the
  `image:` of `docker-compose.serving.yml`, so a CI job that starts this stack pulls
  Traefik straight from ECR Public. If a runner is refused, mirror it the same way. The
  edge image is a test tool and never ships.
- The server image is a root-by-default, shell-less image, so every check goes over HTTP
  (host-side wait on `/health`), never `exec`.

## Capability spike, Q1 to Q10

Measured 2026-12-20 on amd64 with static-web-server 2.44.4 against a real `out/`.

- **Q1, headers on 404 and errors.** `[[advanced.headers]]` apply to the 404 by
  request-path glob, so the six security headers are present. The `cache-control` is
  whatever class the path matches (`**` is class 2, `/_next/static/**` is immutable), so
  the server alone cannot give `max-age=60` or `no-store`. A server-generated 405 carries
  no configured headers. _Fallback chosen:_ the edge `errors` middleware serves the 404
  document from two internal paths whose header rules hold `public, max-age=60` and
  `no-store` (Edge contract, item 1).
  _Direct-layer limit:_ the server's own 404 for a path under `/_next/static/` (for
  example `/_next/static/missing.js`) inherits the immutable rule and is answered with
  `public, max-age=31536000, immutable`; the server cannot do otherwise. Only the edge
  `errors` fallback gives it `no-store`, so **any deployment must keep that edge layer** in
  front of the server (the cluster gateway of S19.5; T19.5.13 reproduces this row there).
  The live spec records the direct answer under `direct.hashedMiss` in
  `test-results/serving-observed.json`.
- **Q2, rewrites against the directory.** Rewrites win; with
  `redirect-trailing-slash = false`, `/en` and `/en/` rewrite to `en.html`. The server also
  serves `/X` from `X.html` implicitly, so `/offline`, `/index` and `/404` answered 200.
  _Fallback chosen:_ the generator emits exact deny rewrites to `/__unrouted` (a missing
  file) for those three and their trailing-slash forms. Brace and empty-alternative globs
  did not match, so each source is one exact entry. The listing verifier fails on any
  served `.html` that is neither a route target nor denied.
- **Q3, escapes and dot segments.** `/%73w.js` is decoded and served as `/sw.js` (200);
  `%2E%2E`, `%2F`, `%25`, `%00` and `/secret%2Ejson` give 404. _Fallback chosen:_ the edge
  fallback. Direct-server hostile rows are recorded, not required (see "Percent-escapes at
  the edge" for the one deviation). The Cloudflare raw-path refusal is tracked by the spec
  amendment in `specs/546-k8s-static-web-server/` (S19.5 task T19.5.12, which also covers dot
  segments), and the k3d edge
  run of the full hostile table is T19.5.13.
- **Q4, `/.well-known/security.txt`.** `ignore-hidden-files = false` serves it. Other
  dotfiles are kept out by the served-root allow-list and the listing test, not by the
  server.
- **Q5, branded 404.** `page404 = "/etc/static-web-server/404.html"`, outside the root,
  works with status 404 and is at no URL.
- **Q6, health and metrics.** `health = true` gives `/health` 200 `OK` (`text/plain`).
  Metrics would share the public port, so `metrics = false`; probes use `/health` on the
  direct port. The generated edge answers `/health` with the 404 shape (a `Path` router at
  priority 900 that replaces the path with the unrouted one), so the server's probe is never
  public; the edge is probed with a real page (`/robots.txt`). The local Traefik
  config enables no metrics; the error ratio is expected from the cluster gateway (S19.5).
- **Q7, non-root and read-only.** Works as `user: 65532:65532`, `read_only: true`
  and port 8080. The image defaults to root and has no shell, so there is no in-container
  healthcheck.
- **Q8, pre-compressed siblings.** With `compression-static = true` and
  `compression = false`, a `.gz` or `.br` sibling is served with `content-encoding` and
  `vary: accept-encoding`, and nothing is compressed at request time. There is no ETag,
  only `Last-Modified`, so validators are `Last-Modified` based. `.br` was measured with a
  sibling built by node.
- **Q9, HEAD, conditional requests, other methods.** HEAD is correct (same headers, no
  body). `If-Modified-Since` gives 304 with the configured headers. POST, PUT, PATCH,
  DELETE and TRACE give 405 with an HTML body, no `Allow` and no configured headers.
  OPTIONS gives 204 with `allow: OPTIONS, HEAD, GET` and the configured headers.
  _Fallback chosen:_ the edge method deny, so the edge never answers 200 and always adds
  the six headers. **Recorded deviation of WEB-FR-11 for the direct layer:** SWS 2.44.4
  sends no `Allow` on a 405, so the spec asserts 405, records `allowPresent` per method in
  `test-results/serving-observed.json`, and requires that an `Allow` header, if a later
  server sends one, excludes POST, PUT, PATCH, DELETE and TRACE. The edge answers 403
  before the server is reached; the spec amendment is made in the planning bundle.
- **Q10, precedence.** Built-in `cache-control-headers` is off. For the same header name
  the later `[[advanced.headers]]` entry wins, so `/_next/static/**` is written after
  `**`.

Observed answers of the live run are written to `test-results/serving-observed.json`
(see "Running it locally").

## Edge contract (S19.5, bootstrap-infrastructure)

The local Traefik in `docker/serving-edge/` is the executable form of the contract that
the cluster gateway has to reproduce. S19.5 and the `bootstrap-infrastructure` repository
own the real gateway; nothing below is deployed by this repository.

1. **404 document through an `errors` middleware.** For status 404 the edge asks the
   server for `/__errors/404-page` (or `/__errors/404-static` for paths under
   `/_next/static/`) and returns that body with the original 404 status. The server
   holds `Cache-Control: public, max-age=60` for the first and `no-store` for the second.
   HEAD gets the same status and headers and no body. Router priorities: `site`
   (`PathPrefix(/)`) 1, `static` (`PathPrefix(/_next/static/)`) 10, `hide-health`
   (`Path(/health)`) 900. The last sends `/health` to the unrouted path so the server's own
   liveness probe is answered with the 404 shape through the gateway; the probe stays on the
   direct port only.
2. **Method deny.** A router for `!Method(GET) && !Method(HEAD)` at priority 1000 answers
   403 (`Forbidden`) to every other method. In the local edge that is an `ipAllowList`
   that allows no client. A gateway that can generate a 405 may use it instead, and
   `Allow` is asserted only on a 405 the server generated. An HTTPRoute method match is
   not used: an unmatched method would get 404. **Recorded deviation:** the server-wide
   `OPTIONS *` (it names no path) never reaches a router. Traefik v3.6.25 leaves Go's
   `DisableGeneralOptionsHandler` unset and has no option for it, so `net/http` answers an
   empty 200 before any router or middleware, with neither the 403 nor the six headers. It
   carries no body and no `Allow`, so it discloses nothing; the spec pins exactly that, or
   the normal deny if a later Traefik routes the request. S19.5 checks what the public
   hostname answers.
3. **Header layer.** A `headers` middleware sets the six security headers on every edge
   answer, the 403 included. The values equal `config/security-headers.json`: the whole
   dynamic configuration is generated into `config/serving/edge-dynamic.yml` (headers,
   the two 404 query paths, routers, upstream port), so it cannot drift from the policy,
   and `make generate-serving-config SERVING_CONFIG_CHECK=1` fails on a hand edit.
4. **Traefik static file.** When `traefik.yml` exists, CLI flags are ignored; version
   check and anonymous usage are off there.
5. **Cloudflare raw-path rule.** Declared below.

### Percent-escapes at the edge

Traefik 3.6 normalises percent-encoded unreserved characters and dot segments **before**
routers and middlewares run (verified: even a local Yaegi plugin sees `/sw.js`;
`sanitizePath: false` does not change it). Through the Traefik edge,
`/%73w.js`, `/_next/%2E%2E/sw.js` and the raw, unencoded `/_next/../sw.js` are therefore
RFC 3986 section 6.2.2 equivalents of `/sw.js` and are answered as `/sw.js` (200, the six
headers, class 2 `public, max-age=0, must-revalidate`). Measured: the direct server answers
`/%73w.js` with 200 and the other two with 404; the edge answers all three with 200. Every
other hostile row is the 404 shape.

This is a documented deviation from WEB-FR-11 at the local edge, and is visible to the
owner (the Cloudflare rule and the full hostile table at the edge are tracked as T19.5.12
and T19.5.13 of the spec amendment in `specs/546-k8s-static-web-server/`): the spec
records those three rows and asserts that a 200 body equals `/sw.js` byte for byte, with the
six headers and the class 2 cache directive (or, if a later Traefik refuses, the 404 shape).
The contract is held one layer out: a Cloudflare WAF custom rule that matches a raw path
holding `%` or a dot segment (`/./`, `/../`, a trailing `/.` or `/..`) through
`raw.http.request.uri.path`, and answers the branded 404 shape (no block page) before the
request reaches the gateway. `bootstrap-infrastructure` owns that rule for S19.5 and E3, as
amended in T19.5.12. Until it exists, any RFC 3986 equivalent of any allow-listed file is
answered as that file at the gateway, though never a file outside the allow-list.

Risk note: a Cloudflare custom response may not carry arbitrary headers, so the six security
headers of the 404 shape cannot be guaranteed from a block action. The likely implementation
is a URL rewrite of the matched request to a path that does not exist, so that the origin
returns its own branded 404 (with the six headers and the edge cache classes). Owner:
S19.5 / E3 (`bootstrap-infrastructure`).

### Topology of the local stack

The compose file creates **no network**: the edge shares the server's network namespace
(`network_mode: service:sws`), reaches it on `127.0.0.1:8080`, and both published ports
belong to the server container. Developer hosts whose Docker address pools are exhausted
cannot create networks, and the layout works the same on GitHub runners. The server image
has no shell, so there is no healthcheck; wait on `/health` of the server from the host and on
a real page (`/robots.txt`) of the edge, whose `/health` is the 404 shape.

## Retention model (summary)

The image holds the allow-listed files of the current build plus the hashed
`_next/static` files of earlier releases, so a visitor whose page predates a rollout still
finds their chunks (ADR W-2). A release is kept for 14 days counted from the moment it
stopped serving pages, and never fewer than two previous releases are kept. A retention
manifest records, for each release, its date, its end of service and the sorted list of
the hashed paths it references (its chunk index). Pruning takes the union of the indexes
of the current build and every retained release and deletes only expired paths outside
that union, so a path shared with a retained release stays. A `.br` or `.gz` sibling
follows its original. The listing test fails on any path outside the allow-list, the
indexes and the siblings. In the greenfield build (ADR W-23) the first image holds only
its own chunks; the S3 seeding of the earlier design is void. Pulling the predecessor from
the lineage head is deferred to S19.7.

## Running it locally

```bash
make generate-serving-config                          # regenerate config/serving/*
make generate-serving-config SERVING_CONFIG_CHECK=1   # fails when the files drift
make build-out                                        # the export in out/
make build-served-root                                # the allow-listed copy, .serving/site
make start-serving                                    # compose up -d --force-recreate
make test-serving                                     # the spec below, against both layers
make stop-serving
```

Traefik does not watch `config/serving/edge-dynamic.yml` (`watch: false`). After
`make generate-serving-config`, run `make start-serving` again: it recreates both containers,
so the edge reads the regenerated headers and routes.

`SERVING_SITE` (passed as its absolute path, `SERVING_SITE_ABS`, because Compose reads a bare
`dir/site` as a named volume), `SERVING_DIRECT_PORT` and `SERVING_EDGE_PORT` are passed to
Compose on its command line, which interpolates them (defaults `.serving/site`, `18080`,
`18081`), so an override of any of them reaches the stack, the readiness probes and the spec
alike. The URLs are derived
from the ports (the ports are the override point; override a URL alone on the command line to
aim the spec elsewhere). Make exports none of them globally (nested makes see nothing);
`test-serving` hands the two URLs to its Playwright child explicitly. The container port,
the served root and the config directory in `docker-compose.serving.yml` come from the policy
`server` block; `make lint-serving-config` fails when they disagree.

By hand, on the host (the stack publishes on the host's loopback, which the dev and
Playwright containers cannot reach, so the serving targets are host-only; only the live test
needs the host's `node_modules` and Playwright install):

```bash
docker compose -f docker-compose.serving.yml up -d
curl -sf http://127.0.0.1:18080/health    # server
curl -sf http://127.0.0.1:18081/robots.txt   # edge (its /health is the 404 shape by design)
bun x playwright test src/test/serving --project=serving
docker compose -f docker-compose.serving.yml down
```

The spec reads `SERVING_DIRECT_URL` (default `http://127.0.0.1:18080`) and
`SERVING_EDGE_URL` (default `http://127.0.0.1:18081`); the k3d run of S19.5 points
`SERVING_EDGE_URL` at the cluster gateway. `SERVING_SITE_ROOT` (default `.serving/site`)
tells it where to look for `.gz` and `.br` siblings: negotiation is required whenever
a sibling exists there; otherwise the spec annotates the absence (`compression-sibling-absent`),
records the answer and asserts that nothing was compressed at request time.

What the spec covers:

- The English landing, the docs page of #333 and the route rows return 200.
- The hostile table: the 404 shape at the edge (status 404, `text/html; charset=utf-8`,
  `max-age=60` or `no-store` under `/_next/static/`, six headers, marker and `noindex`;
  HEAD the same without a body). Direct-server rows are recorded and only checked for
  "never 5xx", because of Q3.
- Methods other than GET and HEAD: direct 405 (OPTIONS 204 with an empty body and the
  six headers), `Allow`
  recorded as `allowPresent` and, when present, free of POST, PUT, PATCH, DELETE and
  TRACE (Q9 deviation); edge 403 or 405, never 200, six headers. `OPTIONS *` at the edge is
  the recorded exception (edge contract item 2).
- Cache classes, 304 on `If-Modified-Since` and pre-compressed siblings.
- WEB-FR-13: the pinned image (read from `docker-compose.serving.yml`) started on a
  deliberately broken TOML reports its own parse diagnostic, exits non-zero within 30 seconds
  and never listens. It needs
  Docker on the host and runs in the build-artifact serving job.

`make test-a11y` scans the generated 404 with axe, contrast included, with no allow-list.
