# Serving the static export

How the website is served from a container: the pinned static server, the edge in front
of it, what the capability spike measured, and how to run the whole stack locally. The
planning bundle is `specs/546-k8s-static-web-server/`; this page is the in-repo record
of story S19.3 (issue #552) and the contract that S19.5 and S19.7 build on. It replaced the static
export behind a CDN ([ADR 0020](adr/0020-static-server-behind-the-cluster-gateway.md)). The rules
themselves are in [`edge-routing.md`](edge-routing.md),
[`security-headers.md`](security-headers.md) and [`cdn-cache-strategy.md`](cdn-cache-strategy.md).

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
  script reads Dockerfile `FROM` lines and Compose-built services, not the `image:` of
  `docker-compose.serving.yml`. So `make start-serving` and `make test-image` ask
  `scripts/ci/edge-image.sh`: with `ECR_MIRROR=probe` it takes the same digest from the mirror
  when ECR Public refuses. The edge image is a test tool and never ships.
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
  only `Last-Modified`, so validators are `Last-Modified` based. The image holds both siblings
  of every text file since 2026-12-23 ([Compressed copies](#compressed-copies)).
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
headers, `no-store`). Measured: the direct server answers
`/%73w.js` with 200 and the other two with 404; the edge answers all three with 200. Every
other hostile row is the 404 shape.

This is a documented deviation from WEB-FR-11 at the local edge, and is visible to the
owner (the Cloudflare rule and the full hostile table at the edge are tracked as T19.5.12
and T19.5.13 of the spec amendment in `specs/546-k8s-static-web-server/`): the spec
records those three rows and asserts that a 200 body equals `/sw.js` byte for byte, with the
six headers and `no-store` (or, if a later Traefik refuses, the 404 shape).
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

## Logs

The server logs nothing of a request. The configuration sets `log-level = "error"` and turns off the
logging of the remote address, `X-Real-IP` and `X-Forwarded-For`; at `warn` it would write whole URIs
with their queries. The file overrides the `SERVER_LOG_*` variables and the command line.

`make test-image` checks this. It fails if `deploy/` sets such a variable, names another config file
or mounts below `/etc`. It runs the server with variables that ask for every line, sends marked
requests and fails when a marker is in the container log. A second server at `warn` must log the
query marker, so an unread log cannot pass.

## Retention model (summary)

The image holds the allow-listed files of the current build plus the hashed `_next/static` files
of earlier releases, so a visitor whose page predates a rollout still finds their chunks (ADR
W-2). A release is kept while it is inside the 14-day window counted from its recorded end of
service ([how it is set](#the-predecessor-of-a-published-image)), and never fewer than the
previous two releases are
kept (a release aborted before any user weight does not count toward those two). A retention
manifest records, for each release, its date, its end of service and the sorted list of the
hashed paths it references (its chunk index). Pruning takes the union of the indexes of the
current build and every retained release and deletes only expired paths outside that union, so a
path shared with a retained release stays. A `.br` or `.gz` sibling follows its original. The
listing test fails on any path outside the allow-list, the indexes and the siblings. In the
greenfield build (ADR W-23) the first image holds only its own chunks. S19.7 pulls the predecessor
from the lineage head (next section).

## The image (S19.7)

`Dockerfile` ends in three stages that make the published image; **the last stage is the
published one** (the org `service-publish.yml` builds the default target and has no Docker
build-stage input: its `target` input selects the registry), so the serve-based `production`
stage stays above them (`--target production`). It renders the settings of the test stack, which the
suites mount into this image ([The suites on the published
image](#the-suites-on-the-published-image)).

- `predecessor` (from `scratch`): the previous release's image, replaced by
  `--build-context predecessor=docker-image://<ref>@sha256:<digest>`; empty otherwise.
- `served-root` (from `base`, Node, build only): runs `scripts/ci/build-served-root.mjs`, the
  allow-listed subset of `out/` plus the retained hashed chunks, the verified listing and the
  retention manifest.
- `serving` (from `ghcr.io/static-web-server/static-web-server:2.44.4@sha256:9816c723...`):
  the shipped image.

### Platforms

`base`, `build`, `served-root` and `predecessor` are pinned to `$BUILDPLATFORM`, the platform of the
builder. They run once, however many platforms are asked for, and hand over static files. Only
`serving` is built for each target platform: the index digest in its `FROM` gives every platform its
own server binary, and the stage has no `RUN`, so it needs no emulator. All platforms of one digest
therefore serve the same bytes, also the same `builtAt` in `/version.json`.

Without the pins the first publish failed (2026-12-23): `bun install` ran under the arm64 emulator,
where `tree-sitter` has no ready binary and does not compile against Node 24. Do not add a `RUN` to
`serving`, and do not copy a program into it from the other stages: it would be built for the wrong
CPU. `production`, the stage of the test stacks, runs Node itself and is not pinned.

`$BUILDPLATFORM` is set by BuildKit only, so the `Dockerfile` needs it: `docker buildx build`, or
`docker build` and Compose with BuildKit, their default. The old builder (`DOCKER_BUILDKIT=0`) stops
at the first `FROM`.

The shipped image contract (the chart of S19.5 relies on it):

- **User and port.** uid/gid `65532`, port `8080`, no shell, no package manager, no `serve`,
  no `curl`. The server writes nothing, so it must be run with a read-only root filesystem and
  every capability dropped. Those are runtime flags, not properties of the image: `docker run
<image>` alone does not enforce them. `scripts/ci/test-image.sh` and the chart's security
  context (S19.5) supply them, and the test proves the server works under them.
- **Licence (WEB-NFR-11).** static-web-server 2.44.4 is `MIT OR Apache-2.0` (its `Cargo.toml`). The
  image adds no other program or library.
- **Paths.** The served root is `/srv/website/site`; the server config is
  `/etc/static-web-server/static-web-server.toml` with the 404 document beside it (both from
  `config/serving/`, drift-gated by `make lint-serving-config`); the retention manifest is
  `/srv/website/retention-manifest.json`, **beside** the root so it is never served.
  `docker run <image>` needs no arguments: the entry point is the server and the default
  command is `--config-file /etc/static-web-server/static-web-server.toml`.
- **Runtime config.** The serving container is the server only. Two ways to give it a root:
  1. _Baked root, no rendering._ Serve `/srv/website/site` as shipped. It holds the export as
     built, with the neutral `.invalid` placeholder where the runtime-config data block goes
     (docs/runtime-config.md). Right for the local container test and any deploy that needs no
     per-environment values.
  2. _Mounted config._ The chart mounts one file, `/srv/website/site/layout/runtime-config.js`,
     which the image leaves out. It fills the data block in the browser, so the root stays
     read-only and no init container is needed ([`helm-chart.md`](helm-chart.md), ADR 0018).
- **Public addresses.** The build stage makes the export for the test stacks, where `/swagger` calls
  the API mock. For this image `scripts/ci/prepare-public-export.mjs` points `/swagger` at the
  public API of the contract, `https://api.vilnacrm.com`, for requests and for sign-in. Before the
  API is live the page is documentation and "Try it out" fails. The build fails when a file of the
  export still names a host that only an internal network can resolve.
- **Retention.** `COMMIT_SHA` names the release (a bare build derives one from the home page),
  `SOURCE_DATE` is its date. The build copies the hashed chunks named in the **own manifests
  of the previous two builds** from the predecessor (the manifest of the predecessor image
  itself lists its retained releases) and nothing else; a path shared with a retained release
  stays. `PREDECESSOR_DIGEST` is recorded in the manifest as the compare-and-swap input of
  ADR W-2, and is required exactly when the predecessor image is non-empty.

### Compressed copies

The server compresses nothing itself (`compression = false`), so a file leaves at full size unless
its compressed copy lies beside it (Q8). `scripts/ci/prepare-public-export.mjs` writes a `.br` and a
`.gz` copy of every text file, when the copy is smaller. Without them the home page and `/swagger`
would transfer about three times the bytes that `serve` sent, which breaks the Lighthouse budget.
`make test-image` checks that the image answers with them.

Two files have no copy on purpose: `/layout/runtime-config.js` and `/swagger-schema.json`. The chart
and the suites mount their own version of them, and the server would prefer the copy of the image.
So `/swagger-schema.json` leaves uncompressed (about 93 kB). The rest of T19.16.2, a listing check
that fails on a missing copy, belongs to S19.16.

Local build and container test (host Docker and buildx; amd64 only):

```bash
make build-image                                  # website-sws:local, linux/amd64
make build-image SERVING_PREDECESSOR=ghcr.io/vilnacrm-org/website@sha256:<digest>
make test-image                                   # read-only, uid 65532, probes, serving spec
```

With no `SERVING_PREDECESSOR`, `make build-image` reads the digest from
`deploy/chart/release.yaml` (`digest: sha256:...`, the lineage head the org release PR
writes) when that file exists; otherwise the image holds only its own chunks. A predecessor is
the default for a local build but **opt-in for pull-request builds**: a PR image is
never released, so `image-testing.yml` builds with `SERVING_PREDECESSOR=` (empty)
and the image holds only its own chunks. Add
`SERVING_PREDECESSOR_ABORTED=1` when the predecessor never took user traffic
(the builder's `--predecessor-aborted`, which takes it out of the two-release minimum). The
in-image wrapper fails closed too: a predecessor that was asked for (a digest) or supplied (a
non-empty `/predecessor`) but has no `retention-manifest.json` is a build error, never a silent
build without its chunks.

### The predecessor of a published image

The job `predecessor` of `publish.yml` reads `image.digest` from `deploy/chart/release.yaml` of the
published commit (`scripts/ci/released-image.sh`) and hands the org workflow the build
context `predecessor` with the build argument `PREDECESSOR_DIGEST`.

- **No release yet.** The placeholder names no digest, so the image holds only its own chunks.
- **A wrong value stops the publish.** A digest that is not `sha256:` and 64 hex characters, or a
  digest that is not under `image`, fails the job. An image that cannot be pulled fails the build
  with its full name in the error. The org workflow logs in to GHCR before it builds.
- **Only a signed image is used.** Before the job passes the digest on, cosign checks that the org
  `service-publish.yml` signed it for a push to `main` of this repository. An earlier pin signed the
  released image, so any full commit SHA of that workflow counts.
- **A release that may still serve does not expire.** The predecessor still serves while the next
  image is built, so it has no end of service (`endOfService: null`) and does not expire. When C
  is the released image, the first build on C sees that C replaced B. It records its own time plus
  7 days as the end of service of B, and the 14-day window counts from there.
- **The margin of 7 days** covers the time from the release in `release.yaml` to the last page of
  the old release in prod: the rollout in test, at least two hours there, the canary in prod,
  which is aborted after 60 minutes, and a promotion that waits some days. With the 14-day window
  a replaced release loses its chunks about 21 days after the build that saw it replaced.
- **The release that prod serves is always kept.** Prod can hold an old release for longer, or go
  back to one, and the repository does not show it. So the job asks the public site
  (`scripts/ci/serving-release.sh` reads the commit in `https://vilnacrm.com/version.json`) and passes
  it as `SERVING_RELEASE`. The build then gives that release no end of service, whatever its age, and
  keeps it in addition to the two previous releases. When prod moves on, the next build closes it with
  a new date, and from then on it ranks by that date. When the site does not answer, the job warns
  and the dates alone decide. Three limits remain:
  - The answer is a sample at build time. During a canary it can name either release, and a hold that
    starts later is seen by the next build.
  - A release whose chunks an earlier image already dropped cannot come back. The build warns when prod
    serves a release that the predecessor image does not hold.
  - The exact end of service needs the state of the Rollout in the cluster (T19.7.3, below).
- **There is no hard limit, only a warning.** The image holds the current build, its predecessor, the
  releases replaced in the last 21 days, and never fewer than two previous releases. With a release
  every day that is 24 builds of about 12 MB of chunks each with their compressed copies, less what
  they share. Above 30 builds or 400 MB the build prints a warning with both numbers. It never drops
  a chunk early, because a page that is still open would break.
- **A build can carry a stale predecessor.** Two commits that are published between two releases
  name the same predecessor. When the first is released, the image of the second lacks its scripts,
  and must not be released.

The release side can see that. The signed SLSA provenance (`https://slsa.dev/provenance/v1`) of each
platform holds, at
`predicate.buildDefinition.externalParameters.request.args["build-arg:PREDECESSOR_DIGEST"]`, the
string `sha256:<64 hex>`. The org workflow fails a publish that does not record it. The key is absent
when the image has no predecessor. The image holds the same value in
`/srv/website/retention-manifest.json`, key `predecessorDigest`, `null` without a predecessor.

A release is right when this value equals `image.digest` of `release.yaml` on `main`, or when both are
absent. A new run of `publish` for the same commit does not repair a stale image, because the commit
still holds the old `release.yaml`. The next push to `main` does.

`make test-image` uses no compose network (the host's address pools can be exhausted): it runs
the image on the default bridge with `--read-only --user 65532:65532 --cap-drop ALL`, probes
`/health` and the routes, starts the same pinned Traefik edge in the server's network
namespace, and runs `src/test/serving/serving.spec.ts` against both layers
(`SERVING_DIRECT_URL`, `SERVING_EDGE_URL`) with the served root extracted from the image.
It publishes them on host ports 18082 and 18083, and the container with a mounted runtime
config on 18084; set `SERVING_DIRECT_PORT`, `SERVING_EDGE_PORT` and `SERVING_MOUNTED_PORT` to use
others, and `SERVING_IMAGE_SPEC=0` to skip the edge and the spec.
`.github/workflows/image-testing.yml` runs both on every pull request to `main` (no path
filter: the Dockerfile's build context is the whole repository). With `ECR_MIRROR=probe|always`
the Traefik edge is pulled from its digest-identical `mirror.gcr.io` copy as the build stage's
base is (ADR 0014).

### The suites on the published image

Every browser and load suite opens the published image, not `serve`: `make test-e2e` and
`make test-visual` with their variants, `make test-a11y-routes`, `make test-memory-leak`,
`make load-tests`, `make load-tests-swagger`, `make lighthouse-desktop` and `make lighthouse-mobile`.
Baselines, budgets and thresholds are those of the `serve` stack.

`make start-suite-image` starts the image: first the stack of `make start-prod` (Playwright, the
API mocks and the `prod` container), then the `web` service of `docker-compose.test.yml`, which is
the Dockerfile's last stage run as the cluster runs it (read-only root, uid 65532, no
capabilities). Playwright and K6 reach it as `http://web:8080`, Memlab as
`http://website-web:8080`, the host as `http://127.0.0.1:3002`.

Two files of the image are replaced by read-only mounts, both read from the running `prod`
container by `scripts/ci/write-suite-image-mounts.sh`, so a suite sees the same settings on
either server and the visual baselines stay valid:

- `/layout/runtime-config.js` holds the settings of the test stack in the form that the chart
  mounts. The image has no such file, so the wait on that address proves the mount.
- `/swagger-schema.json` names the API mock. The image's own copy names the public API;
  `make test-image` checks that copy. It also fails when the image holds a compressed copy of
  this file, because the server would send that copy instead of the mounted file (Q8).

A second container of the same image, `web-launch` (`http://web-launch:8080`, on the host
`http://127.0.0.1:3003`), runs with the settings of prod: sign-up open, requests of `/swagger` off.
`src/test/e2e/sign-up-open.spec.ts` opens it, and Lighthouse audits it. The settings are in
`src/test/e2e/fixtures/launch-runtime-config.json`; a unit test compares them with
`deploy/chart/values-prod.yaml`, and a bats case compares the mounted script with the one that the
chart tests expect from the template. `src/test/e2e/runtime-config.spec.ts` still renders its two
environments from `out/` itself.

**Lighthouse** needs neither the `prod` container nor the mocks. `make start-launch-image` builds the
image and starts only `web-launch`, without the mount of the test schema, so the audit reads the
image as it is published. Chrome stays on the host and opens `http://localhost:3003`: a browser
treats plain http as secure only on `localhost`, and the best-practices score depends on it. Two
older paths stay for that reason: `HOST_STACK=1` audits a host build without Docker, and the
`lighthouse-*-dind` targets, which no workflow runs, audit `localhost` inside the `prod` container.

The **accessibility scan** of `/offline` opens `/offline.html`. The image answers the bare address
with 404 (route table above), and only the service worker loads that page.

Everything else that the browser loads is the image. The one visible difference is the answer to
an unknown path: the image sends the generated 404 document (Q5), and `serve` sends the exported
page in the main language. The generated document says it in Ukrainian first and then in English,
because the server has one file for every unknown path. A unit test compares its words with
`src/features/not-found/i18n/`. Its title keeps `Page not found - VilnaCRM`, which WEB-FR-12, the
smoke test and the uptime check look for. `/uk` is such an unknown path on purpose: the Ukrainian
page is `/` ([ADR 0006](adr/0006-route-scoped-locale.md)), and `/uk` was never published,
so a redirect would only add a second address. `src/test/e2e/not-found.spec.ts` checks both documents
and learns the server from `SITE_SERVER`. Under `HOST_STACK=1` the suites
stay on the host-served export, because the image needs Docker.

### The suites on a deployed site

The suites above can also open a site that is already deployed (S19.10). They read its address from
`SITE_URL`, build and start no site, and send only GET and HEAD. The defaults of the local stack
do not change.

```bash
make check-deployed-content SITE_URL=https://vilnacrmtest.com
make test-deployed-e2e SITE_URL=https://vilnacrmtest.com
make test-deployed-lighthouse-desktop SITE_URL=https://vilnacrmtest.com
make test-deployed-lighthouse-mobile SITE_URL=https://vilnacrmtest.com
make test-deployed-memory-leak SITE_URL=https://vilnacrmtest.com
make test-deployed-load SITE_URL=https://vilnacrmtest.com
make check-deployed-previous-assets SITE_URL=https://vilnacrmtest.com
```

The last one takes the pages from prod and asks test for their files. Test is built on the release that
prod serves, so this shows what a visitor with an open page gets when the next release arrives.

The workflow **deployed site suites** runs all of them against test and keeps the reports for 14
days. It holds no secret, and only the two people on its list can start it. The specs come from the
branch that is started, so run it when test serves that code: compare `/version.json`.

**It has no schedule.** On 2026-12-23 Cloudflare answered GitHub's runners with 403 (issue #549),
so a nightly run could be red although the site is well. The content check runs first and prints
who answered; when it fails, no other suite starts. **No run has happened yet**, so it is not known
which suites pass on the deployed site.

- **Playwright and the accessibility scans** run the specs with the tag `@deployed`, in Chromium and
  the mobile project. Such a spec uses no mock, submits nothing and calls no API; a unit test reads
  the tagged code for that. TLS is verified, and the browser security that the local stack switches
  off stays on.
- **Lighthouse** has the same budgets. It leaves out the audit `is-crawlable`, because test sends
  `x-robots-tag: noindex` on purpose.
- **Memlab** leaves out `fillForm`, which needs the sign-up form, and `swaggerInteractions`, which
  calls the API. The other allowances of the leak baseline apply.
- **K6** runs the smoke of the home page: 5 requests a second for 10 seconds. The heavier scenarios
  are not for a public site.
- **All of them** send `vilna-website-check` in their user agent
  ([why](runbooks/monitoring.md#how-our-checks-name-themselves)).

These stay on the local image: the visual suite, whose baselines show the open sign-up form and a
schema with the address of the mock, and every spec that uses the form, a mock or the API. So do two
Swagger tests, `should display main Swagger UI components` and `should handle authorization modal`:
they need the authorize button, and the page hides it while requests are off, as they are on test.

#### The content check

`make check-deployed-content` asks for every page of `config/routes.json` and fails unless it answers
200 and is the right page. It takes the place of `route_healthcheck.py` of the old AWS pipeline:

| Check                | `route_healthcheck.py` | `check-deployed-content.mjs`             |
| -------------------- | ---------------------- | ---------------------------------------- |
| Pages                | `/`, `/en`, `/en/`     | Every page of the manifest               |
| Status               | 200                    | 200, and a redirect is a failure         |
| `<html lang>`        | `uk`, `en`, `en`       | `uk`, and `en` for `/en…` and `/swagger` |
| `__NEXT_DATA__.page` | `/`, `/en`, `/en`      | The route itself                         |
| Settings             | Not checked            | Not the neutral defaults                 |

- `/offline` is not asked for, because it answers 404 on purpose. `/offline.html` stands for it.
- `/en/` is not in the manifest. The server answers it with the page of `/en`.
- The [settings](runtime-config.md) are those that the browser gets: the mounted
  `/layout/runtime-config.js` when it sets any, otherwise the block in the page.

#### The start by the platform

The org workflow `deployed-verify.yml` will start the suites after a release. Its side of the contract
is here already:

- **The names.** It calls each make target above. For prod it adds `-prod-safe` to the name. Such a
  target exists for each of them, so a suite without one cannot run on prod. Playwright then takes only
  the specs with the tag `@prod-safe`; the others are the same, because they only read.
- **The tools.** `.github/actions/deployed-verify-setup` installs them. The workflow above uses it too.
- **The missing part.** The file that calls the org workflow. It must name a commit of the `main`
  of `bootstrap-infrastructure`, and bootstrap-infrastructure#926 is not merged. After the merge,
  copy the caller from its `docs/examples/deployed-verify.yml`.

What is missing until the platform has its part (S37.2 to S37.4): the start by the Rollout analysis,
a red result that stops a release, the nightly run with its issue, and the Jobs inside the cluster.

### Registry policy

`make lint-docker-policy` fails a `FROM` on Docker Hub or Amazon ECR (public or private)
unless `config/docker-policy-exceptions.txt` records a maintainer exception for that
Dockerfile and image, with the kind `test-only` and a reason; the digest pin is never
excepted, and an exception no `FROM` uses fails the run. The shipped stage pulls from GHCR.
The Node and Go bases of the test stacks and of the `base`/`build` tooling stages still come
from ECR Public and are recorded as exceptions: T19.7.1 asks for no exception at all, which
needs an accepted registry that carries Node and Go, a maintainer decision (see the gaps below).
ADR 0014's mirror still serves those exceptions.

### Publish and promote

`.github/workflows/publish.yml` runs on a push to `main` (not for the release PR's change to
`deploy/chart/release.yaml`) and calls the org reusable workflow
`bootstrap-infrastructure/.github/workflows/service-publish.yml`, pinned by full commit SHA,
which builds, attaches an SPDX SBOM and SLSA provenance, pushes by digest and signs (cosign key
and keyless). A second job verifies the keyless signature of the returned digest against the
pinned workflow identity, pulls the digest and runs `scripts/ci/test-image.sh` on the published
bytes (read-only, uid 65532, route probes). There is **no website promote workflow**: the
release PR (`release-pr.yml`) and `promote.yml` are org workflows (S6.3, S37.2).

### The quality gate of a publish

The job `quality` runs `make lint`, `make test-unit-all` (client, server and edge) and
`make test-integration` on the pushed commit, side by side. The job `publish` needs all three, so a
commit that fails one of them builds, signs and pushes nothing. The org workflow has no input for a
quality target, so the gate is in `publish.yml` itself.

Mutation testing is not part of the gate (open question OQ-11). The measured numbers:

- Lint takes about 4 to 5 minutes, unit 5 to 8 and integration 2.5 to 4 (six pull request runs each,
  2026-12-23, without the wait for a runner). The rest of a publish takes 5 to 7 minutes, so the
  gate about doubles it.
- Mutation took 13 and 16 minutes in two shards, about 35 runner minutes with its other jobs
  ([ci.md](ci.md)). It would be the longest job of every publish, and more shards would take more
  runners from a pool that the whole organisation shares.

So mutation runs only on a developer's machine, as before. `make ci-quality` runs the full set
there: `ci-lint`, `ci-test` and `ci-mutation`. **No job on GitHub checks the mutation score**, on
pull requests or on a publish.

A check that hangs is stopped by the limit of its step, 6 minutes for the dev container and 12 for the
check. The job may take 20, but a job that reaches its own limit ends as `cancelled`, and
`ci-health-alerts.yml` does not report that for `publish`.

Publishes of `main` run one at a time. When several commits wait, GitHub keeps only the newest one,
and with the gate a publish takes longer, so this happens more often. The newest image holds the
skipped commits too.

### The publishing switch

All four jobs of `publish.yml` carry `if: vars.WEBSITE_PUBLISH_ENABLED == 'true'`. The repository
variable is `true` since 2026-12-23, so every push to `main` publishes, except one that changes only
`deploy/chart/release.yaml`. `ci-health-alerts.yml` watches `publish`: a failed quality check,
build, signature, push or smoke test files a `ci-alert` issue. To stop publishing, set the variable
to another value; the jobs are then skipped, not failed. What publishing needs:

1. The library `vilna-service` 0.8.0 is published, and its digest is in
   `deploy/chart/vilna-service.digest`. The workflow packages the chart with exactly that library.
2. `COSIGN_PRIVATE_KEY` and `COSIGN_PASSWORD` are in the environment `publish` of this
   repository. Never create them as
   repository or organisation secrets: any workflow of a branch could read them
   (bootstrap-infrastructure `docs/service-publish.md`, "Owner key set-up").
3. `publish.yml` pins `v0.83.0`, whose file holds the cosign public key as a constant. It repeats
   every read of the registry that fails because GHCR cannot find yet what it has just stored, and
   it scans the image before it signs it ([below](#the-vulnerability-scan-of-a-publish)). For a
   new key or a newer workflow, move the `service-publish.yml@<sha>` pin and `SIGNER_REF` in the
   smoke job together. **Before that**, the new commit must be on the platform's list of trusted
   signers (bootstrap-infrastructure `docs/image-signatures.md`), otherwise the offline check
   refuses the next image, and later the cluster does. Keep the two lines under `secrets:`. GitHub
   hands a called workflow an environment secret only if the caller names it ([GitHub
   docs](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows#using-inputs-and-secrets-in-a-reusable-workflow)).
4. After a change of the pin or the key, check the smoke job of the next run on `main`
   (`cosign verify`, then `scripts/ci/test-image.sh` on the digest).

### The vulnerability scan of a publish

Since the pin `v0.83.0`, the org workflow scans the pushed digest with Trivy, for amd64 and arm64,
before it signs anything. One **critical** finding stops the publish: no signature, no chart and no
tag, so no release can use the image and the site stays as it is. A scan that cannot run, for example
without its database, stops it too, after three more attempts.

- Fix the finding: update the base image or the package. To accept one for at most 90 days, add
  `.trivyignore.yaml` in a pull request that the code owner reviews (bootstrap-infrastructure
  `docs/service-publish.md`, "Vulnerability gate").
- **It sees little in this image.** The image is a static server without an operating system. On the
  image that was released on 2026-12-26 Trivy 0.77.0 found nothing critical, but it also recognised
  no package. The npm packages of the site are checked by osv-scanner instead.

### Who may change `release.yaml`

`service-ci.yml` calls the org workflow of the same name for every pull request to `main`. Its check
`release / Release shape` passes a pull request that leaves `deploy/chart/release.yaml` alone. It
passes a change of that file only when the App `vilna-release` opened the pull request and the
change is one newer release whose artifacts are signed for exactly the commit it names. Every other
change of the file fails, a rollback by hand too.

The workflow runs on `pull_request_target`, so its version on `main` judges a pull request, never the
one in the pull request. It has read rights only, no secret, and checks out nothing of the pull
request. `config/main-ruleset.json` does not list the check, because `pr-check-names.mjs` reads
`pull_request` workflows only. The owner requires it in the ruleset `main: checks`
(bootstrap-infrastructure `docs/service-release.md`, "Proposed rules for `main`").

### Gaps against the org workflows

Recorded rather than papered over. Checked on 2026-12-23 against `v0.53.0` of
bootstrap-infrastructure; the build, the push and the chart are the same in the pinned `v0.83.0`.
The caller passes `chart: deploy/chart`, which the org workflow packages with the library
`vilna-service` at the digest in `deploy/chart/vilna-service.digest`, and `build-args:
COMMIT_SHA`, which the published `/version.json` reports. The server answers that file with
`Cache-Control: no-store`, because the promotion to prod reads the running commit there.

- **The library chart is checked before the build.** If `vilna-service.digest` names no published and
  signed library, the org workflow stops while it packages the chart, before it builds anything.
- **arm64 is built although M-WEB does not need it** (not a blocker). `service-publish.yml`
  builds `linux/amd64,linux/arm64` in one solve and has no `platforms` input. Contabo is x86 and
  arm64 follows in S24.2, so nothing here waits for it, and nothing runs the arm64 image yet. It
  costs little: the site is built once ([Platforms](#platforms)).
- **A stale predecessor is refused by the platform.** `publish.yml` passes the released image as
  predecessor ([above](#the-predecessor-of-a-published-image)), and `release-pr.yml` compares it
  with the current release since bootstrap-infrastructure#884. Its input `allow-stale-predecessor`
  switches that off for an urgent fix. Retention also runs for local and manually staged builds.
- **The release and the promotion live in the org.** `release-pr.yml` writes
  `deploy/chart/release.yaml` through a pull request. It looks for published commits by itself, so
  this repository has no release-trigger job (T19.7.10). `promote.yml` takes a release to prod since
  2026-12-23; the first one has the tag `prod/20261223.1`
  ([releases and rollbacks](runbooks/release.md)).
- **Signing key.** The pinned workflow holds the public key and stops before it builds anything when
  the environment `publish` lacks the private key or its password. The first publish
  (2026-12-23) passed this check and failed later, in the build ([Platforms](#platforms)).
- **Test-only bases on ECR.** See the registry policy above. The Traefik edge that
  `scripts/ci/test-image.sh` and `docker-compose.serving.yml` start is a further test-only image
  pulled from `public.ecr.aws` (digest-pinned; `ECR_MIRROR` swaps in its `mirror.gcr.io` copy),
  so it is part of the same gap.

## Not in this PR

S19.7 (issue #556, in the platform bootstrap-infrastructure#586) is delivered in part. Each task
below is **not done** here, with the owner
or dependency that blocks it.

- **T19.7.1.** The compose `prod` healthcheck (it goes when no suite reads its settings from
  `prod`); all six Dockerfiles off ECR with no exception (`make lint-docker-policy` passes today
  only through recorded `test-only` exceptions); ADR 0014 amendment. _Owner or dependency:_ The
  registry needs an accepted base that carries Node and Go (maintainer decision).
- **T19.7.3.** The exact end of service in prod. The build keeps the release that the public site
  reports ([above](#the-predecessor-of-a-published-image)), but the moment when the last old
  replica is gone is only in the status of the Argo Rollout. The compare of the predecessor is
  done: `release-pr.yml` refuses a stale one (bootstrap-infrastructure#884). Its tests cover a
  current and a stale predecessor, and a release that happened meanwhile. Tests for two concurrent
  release runs (the workflow has a serialised group) and for the case after a rollback of prod
  (T19.7.9) are open. _Owner or dependency:_ bootstrap-infrastructure: a job with read access to
  the Rollout that records the time where a build can read it. This repository has no cluster
  credentials, and must not get any.
- **T19.7.4.** Superseding `release-provenance.yml` and amending ADR 0010. _Owner or dependency:_
  None: the org workflow attests the digest, and publishing is on since 2026-12-23.
- **T19.7.5.** JSON access logs verified in k3d (WEB-NFR-8), the `deploy/` layout lint
  (WEB-NFR-9) and the memory and CPU measurement under k6
  (WEB-NFR-5). _Owner or dependency:_ The S19.5 chart and a k3d environment.
- **T19.7.6.** The `deploy/Tiltfile` fragment (WEB-FR-28). _Owner or dependency:_ The S19.5 chart.
- **T19.7.7.** Workflow runner images (Playwright, memlab, k6, Lighthouse) built in `ci.yml` and
  pinned by digest in the `deployed-verify.yml` calls (WEB-FR-39). _Owner or dependency:_ Org
  `deployed-verify.yml` (S19.10).
- **T19.7.8.** The Rollout canary Service exposure and its name in this document. _Owner or
  dependency:_ The S19.5 chart and S19.14.
- **T19.7.9.** Rollback on the org path (WEB-FR-55): the maintainer dispatch of the org
  `service-rollback.yml`, and the check that it leaves `release.yaml` untouched. _Owner or
  dependency:_ Org `service-rollback.yml` (S8.8, S37.2).
- **T19.7.10.** The release-trigger job of `publish.yml`: not needed, because the org
  `release-pr.yml` looks for published commits by itself; the epic and the PRD say so since
  2026-12-22. _Owner or dependency:_ None.
- **T19.7.11.** Void in the greenfield build; not planned. _Owner or dependency:_ None.

Also open: the gaps against the org workflows (above).

Left out of the other stories of epic E19:

- **S19.2.** The platform defaults of the local host name `website.localhost` and the Tilt wiring.
  _Owner or dependency:_ The local platform (org S10.1 and S10.3).
- **S19.8b.** The flag client is in the site and switched off ([feature flags](feature-flags.md)). The
  switch-on is open. _Owner or dependency:_ The public address of the flags service of the platform.
- **S19.10.** The automatic start after a release, the red result that stops one, a run of the visual
  suite on a deployed site, and a real run for each planted failure (only Bats plays them). _Owner or
  dependency:_ The org workflow `deployed-verify.yml`, a draft on 2026-12-26
  (bootstrap-infrastructure#926).
- **S19.12.** Enforcing the stricter CSP. _Owner or dependency:_ The inline script of Cloudflare
  on prod ([why](security-headers.md#the-stricter-policy-on-test)).
- **S19.13.** The drills themselves. _Owner or dependency:_ The owner
  ([drills](runbooks/release.md#drills)). The [parity trace](parity-trace.md) is written.
- **S19.14, S19.15 and S19.16.** Shadow canary, experiments, and speed. _Owner or dependency:_ Later
  phases; they are proposals to the org plan.

## Running it locally

```bash
make generate-serving-config                          # regenerate config/serving/*
make generate-serving-config SERVING_CONFIG_CHECK=1   # fails when the files drift
make build-out                                        # the export in out/
make build-served-root                                # the allow-listed copy, .serving/site
make start-serving                                    # compose up -d --force-recreate
make test-serving                                     # the spec below, against both layers
make lint-headers-live                                # header and cache values, both layers
make stop-serving
```

Traefik does not watch `config/serving/edge-dynamic.yml` (`watch: false`). After
`make generate-serving-config`, run `make start-serving` again: it recreates both containers,
so the edge reads the regenerated headers and routes.

In a browser, open <http://website.localhost:18081/>. Browsers resolve every `*.localhost` name to
this machine, and neither layer routes by host, so nothing has to be configured. The local platform
that will serve this name without a port does not exist yet (T19.2.2, org stories S10.1 and S10.3).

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
- `Host: website.localhost` gives `/` and `/en`, the same bytes as `127.0.0.1` (S19.2).
- Cache classes, 304 on `If-Modified-Since` and pre-compressed siblings.
- WEB-FR-13: the pinned image (read from `docker-compose.serving.yml`) started on a
  deliberately broken TOML reports its own parse diagnostic, exits non-zero within 30 seconds
  and never listens. It needs
  Docker on the host and runs in the build-artifact serving job.

`make test-a11y` scans the generated 404 with axe, contrast included, with no allow-list.

### The live header check

`make lint-headers` reads the policy and the generated files. `make lint-headers-live` asks the running
server and its edge (`SERVING_DIRECT_URL`, `SERVING_EDGE_URL`; both are needed) and compares each
answer with `config/security-headers.json` and `config/serving-policy.json`:

- The six headers and the cache class on the home page, on its HEAD, on a hashed asset that the page
  names, and on the 304 of both.
- An unknown path, in general and under `/_next/static/`, with GET and HEAD: 404 and the six headers.
  At the edge also the content type, the cache value, a body for GET and none for HEAD.
- POST and OPTIONS: refused, the edge answer with the six headers. An `Allow` header is optional (Q9),
  but must offer no method that changes something.

A layer that does not answer fails the check, and so does a home page without a hashed asset. It runs
in `build-artifact.yml` against the local stack and in `make test-image` against the built image. It
does not fit the public site: the cluster gateway removes `Last-Modified`, so there is no 304
([Pages after a rollback](helm-chart.md#pages-after-a-rollback)).

## What replaced the tests of the old edge functions

Until S19.9 two functions at the CDN chose the file and set the headers, and `src/test/edge/` tested
them. This table names, for each of their cases, what holds the same rule now (T19.4.3):

- **A**, the allow-list: `src/test/unit/serving/served-root.test.ts`.
- **G**, the generator: `src/test/unit/serving/serving-config.test.ts`.
- **L**, a live server and edge: `src/test/serving/serving.spec.ts`.
- **H**, the header check: `make lint-headers` and `make lint-headers-live`.
- **n/a**, not applicable: the reason is below the table.

| Case of the old tests                                | What holds it now              |
| ---------------------------------------------------- | ------------------------------ |
| The seven route rewrites                             | G, the same seven; L, six      |
| The 25 served paths of the export                    | A, the same 25                 |
| The 34 blocked paths                                 | A, the same 34; L, 17 others   |
| An unexported route (`/about`) is a 404              | A, and `route-manifest.test`   |
| Every unknown path gets the same 404                 | L, at the edge                 |
| 404: status, type, body, `max-age=60`                | L and H, the answer; G, values |
| 404: title, `noindex`, heading, link, colours        | G; `make test-a11y`            |
| 404: loads no stylesheet and no script               | G                              |
| 404: every policy header                             | H and L                        |
| The policy has exactly these six headers             | G, the exact values            |
| The policy denies every feature that the site lacks  | G, the exact value; H          |
| Every header on a page, a script and an image        | H; the `**` rule has all paths |
| A weaker header of the origin is replaced            | H: only `**` may set one       |
| A request is missing, or its address is not a string | n/a (1)                        |
| A response is missing, no object, or has no headers  | n/a (1)                        |
| An error in a function lets the request through      | n/a (2)                        |
| An error in a function lets the response through     | n/a (2)                        |

1. The server reads the request and writes the answer itself. No code of ours gets either as a value.
2. No code of ours runs per request, so none can fail there. A configuration that does not parse stops
   the server at the start, and L proves it.
