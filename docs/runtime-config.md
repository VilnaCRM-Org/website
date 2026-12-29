# Runtime config (S19.1)

Issue [VilnaCRM-Org/website#550](https://github.com/VilnaCRM-Org/website/issues/550) (org
issue `VilnaCRM-Org/bootstrap-infrastructure#580`). The goal: one built image digest runs
in both test and production, by reading the GraphQL endpoint, Sentry DSN/sample-rate,
analytics id and Sentry trace-propagation targets **when the container starts** instead of
baking them into the static export at build time.

In Kubernetes the settings arrive differently: a mounted script fills the block described below
([`helm-chart.md`](helm-chart.md), [ADR 0018](adr/0018-runtime-config-mounted-script.md)).

## T19.1.1 — `NEXT_PUBLIC_*` inventory

Every `NEXT_PUBLIC_*` variable the repository declares, and how it reaches the shipped
site.

- `NEXT_PUBLIC_MAIN_LANGUAGE` — Build-time (`src/config/env.ts`); consumed by
  `src/config/locales.ts`, `src/config/i18nConfig.ts` and `pages/_document.tsx`
  (`<html lang>`).
- `NEXT_PUBLIC_FALLBACK_LANGUAGE` — Build-time (`src/config/env.ts`); consumed by
  `src/config/i18nConfig.ts`.
- `NEXT_PUBLIC_VILNACRM_GMAIL` — Build-time (`src/config/env.ts`); consumed by the
  landing/swagger header "email us" links.
- `NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_URL` — Build-time (`src/config/env.ts`);
  consumed by the sign-up form's privacy-policy link and the footer.
- `NEXT_PUBLIC_VILNACRM_PRIVACY_POLICY_VERSION` — Build-time (`src/config/env.ts`); the
  version of that text, which the sign-up form sends as the consent. Empty: it sends none.
- `NEXT_PUBLIC_VILNACRM_USE_POLICY_URL` — Build-time (`src/config/env.ts`); consumed
  by the sign-up form's terms-of-use link and the footer.
- `NEXT_PUBLIC_PROD_HOST` — Build-time, infra-only; used by `docker-compose.test.yml`'s
  `playwright` service to build `NEXT_PUBLIC_API_BASE_URL`
  (`http://${NEXT_PUBLIC_PROD_HOST}:${NEXT_PUBLIC_PROD_PORT}`), the test runner's own API
  base URL — never read by `src/` or `pages/`.
- `NEXT_PUBLIC_PROD_PORT` — Build-time, infra-only; read by `Makefile` and
  `docker-compose*.yml`, never by `src/` or `pages/`.
- `NEXT_PUBLIC_MOCKOON_CONTAINER_API_URL` / `NEXT_PUBLIC_MOCKOON_LOCAL_API_URL` —
  Build-time, infra-only; Mockoon wiring in `docker-compose*.yml`, never read by
  `src/` or `pages/`.
- `NEXT_PUBLIC_PROD_HOST_API_URL` — Build-time, infra-only; read by
  `lighthouserc.*.js` collect URLs.
- `NEXT_PUBLIC_API_BASE_URL` — Build-time, infra-only; read by
  `playwright.config.ts`, `src/test/e2e/**` and `src/test/memory-leak/**` (Node-side
  test/build tooling, never baked into the JS bundle Next compiles) — but
  `scripts/patchSwaggerServer.mjs` also reads it at build time (`getApiBaseUrl`) and
  bakes it into `servers[0].url` of `public/swagger-schema.json`, which ships verbatim
  into the static export and which the `/swagger` page's `useSwagger` hook `fetch`es
  client-side (`src/features/swagger/hooks/useSwagger.ts`). It therefore DOES reach the
  browser, just as a static JSON asset rather than through the bundle (#571 item 10).
- `NEXT_PUBLIC_GRAPHQL_API_URL` — **Removed — now runtime**
  (`RUNTIME_GRAPHQL_API_URL`); formerly consumed by
  `src/features/landing/api/graphql/apollo.ts`.
- `NEXT_PUBLIC_API_URL` — **Removed — now runtime** (folded into
  `RUNTIME_TRACE_PROPAGATION_TARGETS`); formerly consumed by `pages/_app.tsx`
  (Sentry `tracePropagationTargets`).
- `NEXT_PUBLIC_DEVELOPMENT_API_URL` — **Removed — now runtime** (folded into
  `RUNTIME_TRACE_PROPAGATION_TARGETS`); formerly consumed by `pages/_app.tsx`
  (Sentry `tracePropagationTargets`).
- `NEXT_PUBLIC_SENTRY_DSN` — **Removed — now runtime** (`RUNTIME_SENTRY_DSN`);
  formerly consumed by `pages/_app.tsx`.
- `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` — **Removed — now runtime**
  (`RUNTIME_SENTRY_TRACES_SAMPLE_RATE`); formerly consumed by `pages/_app.tsx`.
- `NEXT_PUBLIC_GA_MEASUREMENT_ID` — **Removed — now runtime**
  (`RUNTIME_ANALYTICS_ID`); formerly consumed by `pages/_app.tsx`.
- `NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME` / `_VALUE` — **Removed outright**;
  was an AWS CloudFront continuous-deployment canary header sent by
  `lighthouserc.*.js`, `playwright.config.ts` and `docker-compose.memory-leak.yml`,
  dropped with no replacement.

"Build-time" means the value is validated once by `src/config/env.ts` (Zod) and Next.js
inlines it into the static export at `next build`; a value that is build-time but
infra-only is read as a plain shell variable by `Makefile`/`docker-compose*.yml`/test
tooling and never reaches `src/` or `pages/` at all, so Next never inlines it regardless of
what the file declares. "Runtime" means the value is read from the single inline data block
`pages/_document.tsx` embeds, which `scripts/render-runtime-config.mjs` rewrites from the
environment the container actually starts with (`RUNTIME_*`, deliberately **not**
`NEXT_PUBLIC_*`-prefixed, so a reviewer can tell at a glance that a name is read at
container start and never by webpack).

## Architecture — `src/config/runtime/`

Modelled on the crm `app-config-source` / `app-config-schema` split: one dependency-free
reader on the paint path, one schema-validated layer used off that path.

- `types.ts` — the `RuntimeConfig` shape: `graphqlApiUrl`, `sentryDsn`,
  `sentryTracesSampleRate`, `analyticsId`, `tracePropagationTargets`, `signUpEnabled`,
  `swaggerRequestsEnabled`, `flagsUrl`.
- `constants.ts` — `RUNTIME_CONFIG_ELEMENT_ID`, the id of the inline data block.
- `defaults.ts` — `NEUTRAL_RUNTIME_CONFIG`, the non-production placeholder values the build
  embeds (`graphqlApiUrl` points at `runtime-config-not-rendered.invalid`, everything else
  empty/absent). A document still carrying this after the init step has not been rendered.
- `serialize.ts` — `serializeRuntimeConfig`, the one escaping routine both the build
  (`pages/_document.tsx`) and the init step (`scripts/render-runtime-config.mjs`) call to
  turn a `RuntimeConfig` into the data block's text. It replaces every `<`, `>`, `&`,
  U+2028 (LINE SEPARATOR) and U+2029 (PARAGRAPH SEPARATOR) with its JSON unicode escape
  (`\u003C`, `\u003E`, `\u0026`, `\u2028`, `\u2029`) before embedding — `<` and `>`
  keep `</script>` and a CDATA-closing `]]>` from forming, `&` keeps a legacy SGML/XML
  entity reference from forming, and the two separators keep the value from being read as
  more than one JavaScript statement by a parser that treats them as line terminators
  outside a string. Every escape round-trips back to its original character through an
  ordinary `JSON.parse`, so the value is unchanged on the other side.
- `schema.ts` — `runtimeConfigSchema` (Zod) and `validateRuntimeConfig`, used by the init
  step before it writes anything. `graphqlApiUrl` is the only required field and carries
  the same https-or-loopback transport rule `src/config/env.ts` used to enforce for
  `NEXT_PUBLIC_GRAPHQL_API_URL`/`NEXT_PUBLIC_API_URL` (#378); every entry of
  `tracePropagationTargets` carries the same rule, and so does `flagsUrl` when it is not empty.
  `analyticsId` must match
  `/^[A-Za-z0-9_-]*$/` (a Google Analytics measurement id's own character set). Everything
  else may be empty.
- `from-env.ts` — `buildRuntimeConfigFromEnv`, the one mapping from `RUNTIME_*` to a
  not-yet-validated candidate, shared by the init step and `pages/_document.tsx`'s dev
  path below so there is exactly one place that knows the env-var names. `sentryDsn` and
  `analyticsId` are trimmed; `graphqlApiUrl` is not explicitly trimmed by
  `buildRuntimeConfigFromEnv`, but its validator is `z.url()` (zod 4.4.3, the pinned
  version), which already trims leading/trailing whitespace itself before validating —
  verified directly against the installed package (#571 item 10):
  `z.url().safeParse('  https://api.example.com  ')` succeeds with
  `data === 'https://api.example.com'`, not a rejection. `z.url()` does not otherwise
  normalise the value (no trailing slash is added, unlike `new URL(...).href`), so the
  trim is the only transform in play.
- `document-runtime-config.ts` — `resolveDocumentRuntimeConfig`, `pages/_document.tsx`'s
  own resolution rule (below).
- `source.ts` — `readRuntimeConfig`, the dependency-free paint-path reader. It has no
  imports beyond the local `types`/`constants`/`defaults` modules: it reads
  `document.getElementById(RUNTIME_CONFIG_ELEMENT_ID)`, `JSON.parse`s the text content, and
  structurally checks the shape by hand (no Zod on this path). A missing `document` (the
  Node prerender pass during `next build`/static export), a missing element, invalid JSON,
  or a value that does not match the shape all fall back to `NEUTRAL_RUNTIME_CONFIG` rather
  than throwing — the paint path must never crash on a config it cannot yet trust.

In a production export, `pages/_document.tsx` always embeds `NEUTRAL_RUNTIME_CONFIG` via
`serializeRuntimeConfig` in a single `<script type="application/json" id="runtime-config">`
element. It renders that element with `next/script` (`strategy="beforeInteractive"`,
the serialized string passed as `children`) rather than a raw `<script>` with
`dangerouslySetInnerHTML`: Next's `pages/_document` runtime still assigns the string
directly to the element's HTML without passing it through React's text-node escaping (so
`serializeRuntimeConfig`'s escaping (`<`, `>`, `&`, U+2028, U+2029) survives untouched, with no added
`&quot;`), but that happens inside `next/script`, not in this repository's JSX — which is
what keeps the `react/no-danger` ESLint rule clean on `pages/_document.tsx`. The rendered
tag also carries a `data-nscript="beforeInteractive"` attribute Next adds on its own; both
the DOM reader (`source.ts`'s `document.getElementById`) and the regex-based rewriter
(`render-runtime-config.mjs`'s block pattern) are already tolerant of extra attributes and
attribute order, so this changes nothing downstream — the container-start init step is
what rewrites it there, and this repository's `production` Dockerfile stage now runs that
init step itself (issue #571 item 1), unconditionally (issue #571 pass 17): its `CMD`
always runs `scripts/render-runtime-config.mjs`, rendering into `/tmp/site` and serving
that instead of `out/`; `out/` itself is never written to, so it stays the immutable
source the render step copies from on every container start. **An unset or empty
`RUNTIME_GRAPHQL_API_URL` no longer serves `out/` unrendered.** Pass 17 found the reason
that mattered in practice: the external AWS CodePipeline that used to build the static
export directly and bake `NEXT_PUBLIC_GRAPHQL_API_URL=https://api.vilnacrm.com/graphql`
into it from `.env.production` at `next build` time no longer exists — the AWS accounts it
deployed through were emptied on 2026-12-11 (`docs/availability.md`) — so a Docker/Compose
deploy of this image is the one live path left that can actually serve this site, and
shipping the neutral `.invalid` placeholder by default on that path silently broke sign-up
on every such deploy that forgot to set the variable. The `CMD` now defaults an unset or
empty `RUNTIME_GRAPHQL_API_URL` to the real production address,
`https://api.vilnacrm.com/api/graphql` (the path at which the public API gateway accepts GraphQL;
the retired pipeline used `/graphql`), via a shell parameter expansion
(`${RUNTIME_GRAPHQL_API_URL:-https://api.vilnacrm.com/api/graphql}`) before the render step
ever runs, and still prints one warning line to stderr naming the default so an operator
who forgot to set it notices — it is only a warning, not a failure, because the default
renders a working, correct production endpoint rather than a placeholder. **A test or
staging deploy of this image MUST set `RUNTIME_GRAPHQL_API_URL` itself** to its own
mock/staging endpoint, or it gets production traffic by default now rather than a harmless
placeholder; `docker-compose.test.yml`'s `prod` service does exactly that (see its own
comment on the service for why it does not simply reference `${RUNTIME_GRAPHQL_API_URL}`).
The e2e job's `docker cp website-prod:/app/out` extraction below only ever reads `out/` —
itself still never written to by the render step regardless of which branch runs;
`runtime-config.spec.ts` sets its own two `RUNTIME_GRAPHQL_API_URL` values when it runs the
render script directly against that extracted copy (see below). `.env.production` also now
declares this exact same production value as a
checked-in `RUNTIME_GRAPHQL_API_URL` default (issue #571 pass 17, below) for the
static-export side of this story. The clusters do not run this stage: they run the published
image, whose settings the chart mounts for each environment
([`helm-chart.md`](helm-chart.md#runtime-config), `docs/adr/0018-runtime-config-mounted-script.md`).
The stage now copies `scripts/render-runtime-config.mjs`, `src/config/runtime/` and the
`zod` package it imports (its one third-party dependency) from the `base` stage's
`node_modules`, but nothing else — the `production` stage still installs no other
`node_modules`, so a second import added to the render script's dependency chain would need
the same treatment.
(The e2e job also runs `scripts/render-runtime-config.mjs` directly — twice, with two
different `RUNTIME_GRAPHQL_API_URL` values — from `src/test/e2e/runtime-config.spec.ts`,
against a host-extracted copy of `out/`; that proves the script's own rendering behaviour
on the host, independently of the Dockerfile `CMD` above.) The Kubernetes
init-container + `emptyDir` wiring (S19.3/S7.8) — a dedicated init container sharing an
orchestrator-provided volume with the main container, the shape `docs/runtime-config.md`'s
T19.1.5 section below was written for — remains deferred; what ships here is the same
render step invoked as this one image's own entrypoint instead, which is sufficient for a
plain Docker/Compose deployment but not yet for the k8s epic's per-environment promotion
story. In `next dev`
(`NODE_ENV==='development'`) there is no init step at
all and never will be, so without a dev-only path sign-up stays broken on every local
checkout: `Document` instead calls `resolveDocumentRuntimeConfig(getNodeEnv(), getRuntimeEnv())`
(`src/config/runtime/document-runtime-config.ts`), which builds a candidate from `RUNTIME_*`
with the same `buildRuntimeConfigFromEnv` the init step uses and validates it with the same
`validateRuntimeConfig`; a missing or invalid value falls back to `NEUTRAL_RUNTIME_CONFIG`
rather than crashing the render. `getNodeEnv`/`getRuntimeEnv` are two small additions to
`src/config/env.ts` (alongside its existing `isProductionBuild`) rather than a direct
`process.env` read inside `pages/_document.tsx` or `src/config/runtime/*`: the production-
source ESLint guard (ADR 0005, issue #328) restricts every `process.env` read under
`src/`/`pages/` to that one file, and this is additive to it, not an exemption of it — no
other file gained a `process.env` read. `buildRuntimeConfigFromEnv` itself takes `env` as a
required parameter (no `process.env` default), so the only two places that ever source a
real environment snapshot are `env.ts` and the container-start script's own CLI entry point
(`scripts/render-runtime-config.mjs`, outside the guard's `src/`/`pages/` scope). `.env`/
`.env.example` set `RUNTIME_GRAPHQL_API_URL` to the local Apollo mock
(`http://localhost:4000/graphql` by
default) precisely so this dev path has a real, loopback-valid endpoint to resolve (a
direct `next dev` or the container-mode `make start`; a host-mode `make start
EXEC_MODE=host` inherits `.env.production`'s production default through Make's `export`
unless the caller exports `RUNTIME_GRAPHQL_API_URL`). Any
other unrendered container (a non-development `NODE_ENV` with the init step never run) still
gets the neutral `.invalid` placeholder, exactly as before — this is a dev-only carve-out,
not a second way to ship a rendered production document.

`pages/_app.tsx` calls `readRuntimeConfig()` once at module load and uses the result for
Sentry's `dsn`, `enabled`, `tracePropagationTargets` and `tracesSampleRate`, and for the
Google Analytics `gaId`. `src/features/landing/api/graphql/apollo.ts` calls it for the
`HttpLink` `uri`. Both modules run their top-level `readRuntimeConfig()` call once per
module load: in the browser, by the time that code executes the document has already been
parsed (the data block sits in `<Head>`, before `<NextScript />`), so it reads whatever was
embedded — the init step's rewrite in production, or the dev-only path's own resolution in
`next dev`; during the Node prerender pass at build time there is no `document`, so it reads
`NEUTRAL_RUNTIME_CONFIG` — harmless, since no network call happens at prerender time for a
fully client-rendered app.

## T19.1.5 — `scripts/render-runtime-config.mjs`

The container-start init step. Given a source directory (the static export the image
ships, default `out`) and a target directory (an `emptyDir` volume the web server serves
from):

1. Refuses an unsafe `targetDir` (`assertSafeTargetDir`) before anything is touched: empty,
   `.`, equal to the source directory, containing it, or sitting inside it all exit
   non-zero with a clear message, naming the target — any of those would otherwise empty or
   copy over the very tree the render step is about to read from. The same applies, checked
   independently via `fs.realpathSync`, when the canonical target equals OR is an ancestor
   of the script's own canonical current directory (a symlink alias included): emptying
   either would delete the process's own working directory out from under it, regardless of
   how `sourceDir` relates to it (#571 item 5).
2. Builds a candidate config from the mounted config file when one is given (see
   "Init-container contract" below), otherwise from `RUNTIME_GRAPHQL_API_URL`, `RUNTIME_SENTRY_DSN`,
   `RUNTIME_SENTRY_TRACES_SAMPLE_RATE`, `RUNTIME_ANALYTICS_ID`,
   `RUNTIME_TRACE_PROPAGATION_TARGETS` (comma-separated), `RUNTIME_SIGN_UP_ENABLED`,
   `RUNTIME_SWAGGER_REQUESTS_ENABLED` and
   `RUNTIME_FLAGS_URL` via the shared
   `buildRuntimeConfigFromEnv` (`src/config/runtime/from-env.ts`).
3. Validates it with the same `validateRuntimeConfig` the schema module exports, which
   names a failing field by its internal schema key (`graphqlApiUrl`, `analyticsId`, …) —
   meaningless to the operator who set a `RUNTIME_*` env var and never sees the schema. A
   missing `RUNTIME_GRAPHQL_API_URL` (or any other invalid field) therefore exits
   non-zero naming the OPERATOR env var, not the schema key: the script rewrites every
   schema key the thrown message names back to its env var through the single mapping
   `RUNTIME_ENV_VAR_NAMES` (`src/config/runtime/from-env.ts`) before printing it (#571
   item 3).
4. Runs `assertNoProductionLoopback`: when `RUNTIME_ENVIRONMENT=production`, a
   `graphqlApiUrl`, `flagsUrl` or `tracePropagationTargets` entry that resolves to `localhost`
   (including a trailing-dot `localhost.`, `*.localhost`), any IPv4 address in
   `127.0.0.0/8` (not only `127.0.0.1`), the unspecified address `0.0.0.0`, `[::1]`, its
   IPv6 unspecified counterpart `[::]` (every all-zeros spelling, including
   `[0:0:0:0:0:0:0:0]` and `[0::0]`, canonicalises to this one form), or an
   IPv4-mapped IPv6 literal embedding any of those IPv4 addresses (e.g.
   `[::ffff:127.0.0.1]`, which WHATWG's `URL` canonicalises to the hex-group form
   `[::ffff:7f00:1]`) exits non-zero, naming the offending key (e.g.
   `RUNTIME_GRAPHQL_API_URL (graphqlApiUrl=...)`) — a loopback endpoint is reachable only
   from inside that one container, so shipping it to production browsers silently breaks
   sign-up instead of failing the deploy loudly. Dev, the e2e harness (below) and the test
   environment never set `RUNTIME_ENVIRONMENT=production`, so a loopback
   `RUNTIME_GRAPHQL_API_URL` against the Apollo mock keeps working for them unchanged.
5. Copies the source directory into a staging directory (`.runtime-config-staging`)
   **inside** the target and never writes to the source.
6. Rewrites the single `id="runtime-config"` data block in every `*.html` document in
   the staging copy with the validated config, asserting there is exactly one such
   block before **and** after the rewrite. A document with zero or more than one block
   fails the run, naming the file.
7. Only after every document rendered: empties the target's stale entries (the mountpoint
   itself is kept) and renames the staged entries in (same filesystem, so each rename is
   atomic), then removes the staging directory. A failure in steps 5-6 leaves the target's
   existing published entries as they were (it may have created the target directory and
   removes any stale staging directory); only a failure in this final swap can leave it
   incomplete.

**What S19.3/S7.8 (the Kubernetes init-container + `emptyDir` wiring) still needs, on top
of what issue #571 item 1 already wires into the `production` Dockerfile stage** (#571
item 10, measured in this sandbox against a real `bun x next build` export, not
estimated):

- **Image variant — now runs unmodified in the `production` image (issue #571 item 1).**
  The `production` stage copies `scripts/render-runtime-config.mjs`, `src/config/runtime/`
  and the `zod` package (its one third-party dependency) from the `base` stage's
  `node_modules`, alongside the `out/` it already copied from `build` — so the script now
  runs there, by its own `CMD`, with no bundling step. The script still imports the `.ts`
  sources directly from `src/config/runtime/` (`from-env.ts`, `constants.ts`, `schema.ts`,
  `serialize.ts`) rather than a pre-compiled `.js`/`.mjs` copy, so this relies on the
  `production` image's `node` (the same `node:24.18.0-alpine3.23` base as every other
  stage) being able to strip or compile those types unflagged, which it is. This closes
  the "cannot run unmodified inside that image" cost `docs/adr/0017-runtime-config-seam.md`
  used to record. What it does NOT close: a Kubernetes deployment that wants the
  orchestrator-owned `emptyDir` + init-container shape (one init container, sharing a
  volume with a main container that serves it, both outliving a single `CMD`) still needs
  S19.3/S7.8 to wire that shape up — a plain `kubectl exec` into the `production`
  container's main process cannot retroactively split it into two containers. What ships
  here is one container rendering into its own `/tmp/site` and serving that itself, which
  is sufficient for Docker/Compose but is a different shape from the k8s one.
- **Copy time and size.** A real `bun x next build` export in this sandbox was
  **6,715,083 bytes (≈6.4 MiB) across 160 files**. `renderToTarget`'s `fs.cpSync`
  (recursive, same-filesystem) copied that export in **~6 ms** in this sandbox; a real
  orchestrator's `emptyDir` volume (overlay or network-backed, under real I/O
  contention) should budget more, but the export is small enough that copy time is very
  unlikely to be the pacing factor for container startup — the dominant cost is almost
  certainly image pull and `next build`/export itself (the measured build+export above
  took ~35 s end to end), not this init step.
- **Startup-probe note.** Config validation, the production-loopback guard, the
  target-dir safety check, a missing source directory and any failure while staging or
  rendering (an I/O error, a malformed HTML document) all leave the target's existing
  published entries untouched (#580:
  rendering is staged, see steps 5-7). Only an I/O error in the final swap itself (emptying
  stale entries, renaming staged ones in) can leave the target incomplete, and it still
  exits non-zero; that is safe only
  because the orchestrator must treat this step the way it treats any init container: the
  pod must not become `Ready` (and the main container must not start serving) until the
  init step exits `0`, so a non-zero exit blocks startup rather than letting the web
  server serve `RUNTIME_CONFIG_TARGET_DIR`'s stale or partially-rendered contents.
- **Precompressed siblings.** The real export above shipped **no `.br`/`.gz` sibling
  files** anywhere under `out/` (`next export` does not generate them, and nothing else
  in this build pipeline does either). `renderAll` only rewrites `*.html` documents in
  place and never regenerates or touches a compressed sibling, so if S19.3/S7.8 adds a
  precompression step upstream of this one, it must keep any `.br`/`.gz` copy of a
  rewritten `*.html` file in sync itself (re-compress after the rewrite, or precompress
  after the init step runs) — this script has no knowledge of compressed siblings and
  will silently leave a stale one behind otherwise.

There are two distinct ways to run this script, and — since issue #571 pass 18's review —
they must be documented separately, because they pick up `RUNTIME_GRAPHQL_API_URL`
differently:

- **`make render-runtime-config`** runs it locally with `OUT_DIR` (default `out`) and
  `RUNTIME_CONFIG_TARGET_DIR`, forwarding the resolved `RUNTIME_*` variables as
  `VAR="$$VAR"` (never `VAR="$(VAR)"`: the latter has Make itself substitute the value
  into the recipe's command line, so the recipe's own shell re-parses whatever the value
  contains, losing a literal `"` in it; `VAR="$$VAR"` instead has the recipe's shell expand
  an ordinary parameter expansion of a variable Make already placed, untouched, into the
  recipe's own environment). This repository's Makefile loads `.env` and then
  unconditionally `-include`s `.env.production`, and `.env.production` now declares
  `RUNTIME_GRAPHQL_API_URL=https://api.vilnacrm.com/api/graphql` too (below) — a plain `=`
  assignment that would otherwise win Make's own last-assignment-wins resolution over an
  exported value of the same name, because a plain assignment from an included file
  normally beats an environment-origin variable. The Makefile defeats that for the
  `RUNTIME_*` variables (issue #571 pass 19): it captures each one's `$(origin)` and
  `$(value)` **before** the `include .env` / `-include .env.production` chain runs, and
  afterwards, only when the captured origin was `environment` or `environment override`
  (i.e. the caller's shell — not a dotenv file — set it), restores the captured value over
  whatever the dotenv chain just assigned. A plain shell `export RUNTIME_GRAPHQL_API_URL=...`
  — including an explicit empty `export RUNTIME_GRAPHQL_API_URL=`, which still counts as an
  `environment`-origin value and is restored the same way — therefore now **does** beat
  `.env.production`'s checked-in default. A **command-line override** —
  `make render-runtime-config RUNTIME_GRAPHQL_API_URL=...` — still beats both: its origin is
  `command line`, which Make itself already refuses to let a plain-assignment dotenv line
  override, so there is nothing to restore there. A local `make render-runtime-config` run
  with no shell export and no command-line override renders the production endpoint from
  `.env.production`'s default rather than failing with "RUNTIME_GRAPHQL_API_URL is
  required". Anything that wants the local Apollo mock instead must either export
  `RUNTIME_GRAPHQL_API_URL` itself before invoking `make` or supply the command-line
  override; `docker-compose.test.yml`'s `prod` service does not go through
  `make render-runtime-config` at all for exactly this reason (see that file's comment on
  the service).
- **`node scripts/render-runtime-config.mjs out <target>` invoked directly** — which is
  what the `production` Dockerfile stage's own `CMD` does, against the hardcoded target
  `/tmp/site`, always (issue #571 item 1, pass 17) — reads only `process.env`:
  `buildRuntimeConfigFromEnv` (`src/config/runtime/from-env.ts`) never loads `.env` or
  `.env.production`, so this invocation style has no Makefile include chain to fall back
  on. A caller that runs the script this way must **export `RUNTIME_GRAPHQL_API_URL`
  itself** (and supply the target directory as the second positional argument); without
  it, `graphqlApiUrl` resolves to the empty string and the render step fails fast, naming
  the field. The `production` Dockerfile `CMD` compensates for this by exporting its own
  shell-level default
  (`RUNTIME_GRAPHQL_API_URL="${RUNTIME_GRAPHQL_API_URL:-https://api.vilnacrm.com/api/graphql}"`)
  immediately before invoking the script — that default lives in the `CMD` line itself,
  never in the script, and a direct invocation that skips that shell default gets none of
  it.

### Init-container contract (#580): runtime config read from a mounted file

On Kubernetes the serving image is static-web-server (no Node, read-only root filesystem,
non-root; S19.7), so nothing can render at serve time. Rendering runs instead in an **init
container** built from this image (Node and the script are there), which reads the runtime
config from a **mounted file** and writes the rendered site into a **shared `emptyDir`**
that the static-web-server container serves:

```text
pod
 |- initContainer render    image: website (pristine /app/out, read-only root)
 |     node scripts/render-runtime-config.mjs \
 |          --source /app/out --dest /site \
 |          --config-file /etc/website/runtime-config.json
 |     mounts: ConfigMap -> /etc/website (ro), emptyDir -> /site
 |- container  web          image: static-web-server, root-dir=/site
       mounts: emptyDir -> /site (ro)
```

**Invocation.** `--source <dir>` (default `out`, or `RUNTIME_CONFIG_SOURCE_DIR`),
`--dest <dir>` (required; or `RUNTIME_CONFIG_TARGET_DIR`) and `--config-file <path>` (or
`RUNTIME_CONFIG_FILE`; the flag wins). `--flag=value` works too, and the legacy positional
`<source> <dest>` still does. Unknown flags, a flag without a value and extra positionals
exit non-zero.

**File schema.** One JSON object. The keys are the schema fields the rendered block
carries; only `graphqlApiUrl` is required, the rest default as the env path does:

| Key                       | Type               | Env equivalent                      | Default |
| ------------------------- | ------------------ | ----------------------------------- | ------- |
| `graphqlApiUrl`           | string (URL)       | `RUNTIME_GRAPHQL_API_URL`           | none    |
| `sentryDsn`               | string             | `RUNTIME_SENTRY_DSN`                | `""`    |
| `sentryTracesSampleRate`  | number 0-1 or `""` | `RUNTIME_SENTRY_TRACES_SAMPLE_RATE` | `""`    |
| `analyticsId`             | string             | `RUNTIME_ANALYTICS_ID`              | `""`    |
| `tracePropagationTargets` | array of URLs      | `RUNTIME_TRACE_PROPAGATION_TARGETS` | `[]`    |
| `signUpEnabled`           | boolean            | `RUNTIME_SIGN_UP_ENABLED`           | `false` |
| `swaggerRequestsEnabled`  | boolean            | `RUNTIME_SWAGGER_REQUESTS_ENABLED`  | `false` |
| `flagsUrl`                | string (URL)       | `RUNTIME_FLAGS_URL`                 | `""`    |
| `environment`             | string             | `RUNTIME_ENVIRONMENT`               | unset   |

`environment` only feeds the production-loopback guard (`production` refuses a loopback
endpoint) and is never rendered. Values are validated by the same schema as the env path
and are **not** coerced: `"0.5"` for the sample rate is a type error, not `0.5`.

**Precedence.** When a file is given it is the complete source of the runtime fields:
`RUNTIME_*` env values are not merged in, so what is mounted is exactly what is rendered.
Only `RUNTIME_ENVIRONMENT` is still read from the env, as a fallback when the file has no
`environment`. With no file, the env path behaves exactly as before.

Example ConfigMap (the chart wiring lands in bootstrap S7.8 / website S19.5):

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: website-runtime-config
data:
  runtime-config.json: |
    {
      "graphqlApiUrl": "https://api.vilnacrm.com/api/graphql",
      "sentryDsn": "",
      "sentryTracesSampleRate": 0.1,
      "analyticsId": "G-XXXXXXXXXX",
      "tracePropagationTargets": [],
      "environment": "production"
    }
```

Keep `tracePropagationTargets` empty in the cluster. An entry makes Sentry add the headers
`sentry-trace` and `baggage` to the requests to that origin. The CORS policy of the API gateway
allows neither, so the browser would refuse every sign-up. The gateway must allow both first.

**`emptyDir` hand-off.** The init container renders into a staging directory inside
`/site`, then swaps the finished tree in (see steps 5-7 above), so the web container never
sees a half-rendered site and the image's `/app/out` is never modified. Because the
orchestrator starts the web container only after the init container exits `0`, a failed
render blocks the pod instead of serving stale or partial content.

**Failure modes** (all exit non-zero with `❌ <message>` on stderr; the target's existing
published entries are preserved, except an I/O error in the final swap, which can leave the
target incomplete):

- config file missing, unreadable or not valid JSON (`Cannot read runtime config file`);
- JSON that is not an object (`must contain a JSON object`);
- an unknown key (`unknown key(s): ...`, listing the allowed ones) or a non-string
  `environment`;
- a missing `graphqlApiUrl`, a wrong type, an out-of-range sample rate, an invalid
  `analyticsId`, or a cleartext non-loopback endpoint (schema errors, named by the file's
  own keys);
- `environment: "production"` with a loopback endpoint;
- an unsafe `--dest`, a `--source` directory that does not exist, or an HTML document
  without exactly one data block.

The chart wiring itself (init container, ConfigMap, volumes, SWS `root-dir`) is out of this
repo's scope: it lands in bootstrap S7.8 and website S19.5. The rendered block is identical
whichever input is used, so the one image still serves test and production from their own
config.

## T19.1.6 — `make lint-runtime-config`

`scripts/lint-runtime-config.mjs` scans a built `out/` directory, before the render step
runs, for four kinds of leak:

- The literal legacy origin `api.vilnacrm.com`, unconditionally.
- The removed continuous-deployment header's variable-name prefix
  (`NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER`) and the header name it sent
  (`aws-cf-cd-`), unconditionally (T19.1.4 below; WEB-FR-4).
- The two public hosts of the flag service (`flags.vilnacrm.com`, `flags.vilnacrmtest.com`) and
  every variable name that starts with `NEXT_PUBLIC_FLAGS`, unconditionally: the address of the
  flag service is the runtime setting `flagsUrl` ([`feature-flags.md`](feature-flags.md)).
- Every distinct value any of the six migrated `NEXT_PUBLIC_*` variables
  (`NEXT_PUBLIC_GRAPHQL_API_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_DEVELOPMENT_API_URL`,
  `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`,
  `NEXT_PUBLIC_GA_MEASUREMENT_ID`), or `NEXT_PUBLIC_FLAGS_URL`, could resolve to: the real process
  environment at scan time, plus whatever each of `.env.production.local`, `.env.local`,
  `.env.production` and `.env` under the build's working directory declares for that name — the
  same four files a real `next build` reads, but scanned independently rather than merged by a
  precedence order (issue #571 pass 13). An earlier version of this gate tried to reproduce
  `@next/env`'s precedence merge and `dotenv-expand`'s `${VAR}`/`$VAR` resolution so it could
  claim to see only the one value Next would actually have inlined; that emulation diverged from
  the real thing in several ways that made the leak gate fail open — a `${VAR:-default}` form,
  per-file expansion resolved against a running environment a real build would not have had, a
  `$1b`-shaped name the expansion regex could not even match, and, in the Makefile's host
  `EXEC_MODE`, a bare shell `export` handing the script whichever value Make's own
  `include`/`-include` chain happened to pick rather than the one a real build would read. The
  gate no longer tries: it collects every candidate from every source, with no merge and no
  "highest precedence wins", and scans the bundle for each one — a value a real build would never
  have used because some other file "wins" is still caught, which is the safer direction for a
  leak check to err in. Any candidate value that contains a `$` **at all**, whether written bare
  or backslash-escaped as `\$`, fails the gate closed immediately, naming the variable and the
  file (or `process.env`) it came from, rather than being compared to the bundle as if it were
  already the final, literal value: `@next/env`'s `dotenv-expand` — the real expander a production
  `next build` runs — turns `\$` into a literal `$` while leaving a genuinely unresolved
  `${VAR}`/`$VAR` alone, so a dotenv file written with `\$` inlines a `$` at build time exactly
  like one written with a bare `$` (issue #571 pass 14); there is no escaped form safe to wave
  through. These names are runtime variables now and must not be set at build time at all, so the
  fix is to inline the literal value or delete the entry from that dotenv file, never to teach the
  script another expansion form. Skipped entirely when one of them resolves to no candidates
  anywhere the scan looks, which is the normal case now that nothing sets them. It therefore
  detects a value actually left in the bundle, not, by itself, an application-code regression that
  reintroduces a `process.env.NEXT_PUBLIC_*` read for one of them: a build that never sets the
  variable anywhere gives the scan nothing to search for, even if that read were reintroduced. A
  candidate is only checked against the bundle when it is shaped like a URL/host (a scheme such as
  `https://`, or dot-separated host labels) or is at least 8 characters: a short scalar such as a
  sample rate (`"0.1"`) or a locale code (`"en"`/`"uk"`) is near-guaranteed to appear somewhere in
  a production bundle by sheer coincidence, so flagging it as a leak would be a false positive,
  not a finding — the dollar-sign check runs before and independently of that filter, so a short
  `${VAR}`-shaped candidate still fails closed. A candidate that is checked against the bundle is
  also checked in its JS-string-literal escaped form (`JSON.stringify(value).slice(1, -1)`) when
  that form differs from the raw value, because a value containing a `"`, a backslash or a newline
  is written into a built bundle as that escaped form, not as its raw characters.

The Make target is a local convenience. It forwards a value the caller supplied through the
environment or the command line to the script, and Make expands that value on the way (a literal
`$` in it is consumed by Make before the script sees it). The CI gate does not go through Make:
`scripts/ci/validate-build-artifact.sh` runs the script directly, reads the four dotenv files
itself and fails closed on any `$`, so it is unaffected. Run the script directly (`node
scripts/lint-runtime-config.mjs out`) to check a value containing `$`.

`make lint-runtime-config` is **not** folded into the `lint`/`CI_LINT_TARGETS` aggregates
`CLAUDE.md` documents today, and staying out of that documented composition is a
deliberate choice this change does not revisit: adding another gate to it would be its own,
separately-reviewed change. `CLAUDE.md` is edited only for the retired-AWS-workflow text —
the `smoke-prod`/post-deploy wording, the job-log secrets-scan section, the OIDC-exemption
wording, and the workflow-concurrency wording — and for assertion G of `make
lint-prod-guardrails`. `CLAUDE.md` carries selected one-line descriptions and command
examples for some Make targets under "Development" and "Testing" — it does not mirror the
Makefile's `## ...` help text for most targets, and many targets have no `CLAUDE.md` entry
at all, including `lint-runtime-config`. The Makefile's `##` comment beside each target is
the canonical help text. The `make` target
itself stays `EXEC_MODE=host`-friendly for local use (the
script needs nothing beyond `node:fs`/`node:path`, the same reason `lint-pins` and
`lint-placeholders` run host-only), but in CI the scan runs by calling
`scripts/lint-runtime-config.mjs` directly (not through `make`) from
`scripts/ci/validate-build-artifact.sh` (issue #571), which `.github/workflows/build-artifact.yml`'s
`build-artifact` job runs right after `make build-out` — the one place in CI that already
builds a real `out/` on the host. That keeps the leak scan and the rest of the artifact
validation as one gate instead of two separate steps scanning the same export.

## T19.1.4 — removed: the AWS continuous-deployment header

`NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME` / `_VALUE` sent an
`aws-cf-cd-<name>: <value>` header from Lighthouse, Playwright and the memlab scenarios so a
CloudFront continuous-deployment staging distribution could route that traffic. They carried
no production value for this story and are unrelated to the runtime-config seam; removed
from `.env`, `.env.example`, `lighthouserc.desktop.js`, `lighthouserc.mobile.js`,
`playwright.config.ts` and `docker-compose.memory-leak.yml`, and the now-dead
header-setting code in `src/test/memory-leak/utils/ScenarioBuilder.js`. A follow-up removed
the one remaining placeholder a first pass missed: `src/test/load/config.json.dist`'s
`params.headers` carried the same `Continuous-Deployment-Header-Name` entry for the K6
load suites, unused by `src/test/load/*.js` beyond passing it through as an ordinary
request header. No Lighthouse floor changed; no new request was added anywhere this header
used to be sent from.

## T19.1.7 — test coverage

- `src/test/unit/config/runtime/schema.test.ts` — `validateRuntimeConfig` positive/negative/
  boundary cases, including the https-or-loopback transport rule (replaces
  `src/test/unit/prod-env-transport.test.ts`, which read `.env.production` directly — that
  file no longer declares these values at all) and the `analyticsId` character-set rule.
- `src/test/unit/config/runtime/source.test.ts` — `readRuntimeConfig` against a real DOM
  (valid block, missing block, malformed JSON, wrong shape) and the `document === undefined`
  fallback.
- `src/test/unit/config/runtime/serialize.test.ts` — the `</script>`-safe round trip.
- `src/test/unit/config/runtime/from-env.test.ts` — `buildRuntimeConfigFromEnv`'s mapping,
  including the `sentryDsn`/`analyticsId` trim.
- `src/test/unit/config/runtime/document-runtime-config.test.ts` —
  `resolveDocumentRuntimeConfig`: a non-`'development'` `nodeEnv` always returns
  `NEUTRAL_RUNTIME_CONFIG`; `'development'` with a valid `RUNTIME_GRAPHQL_API_URL` returns
  the env-derived config; `'development'` with a missing/invalid one falls back to
  `NEUTRAL_RUNTIME_CONFIG` rather than throwing.
- `src/test/unit/render-runtime-config.test.ts` — the render script's pure functions against
  a fixture `out/` tree: two distinct configs render distinct documents, a missing
  `RUNTIME_GRAPHQL_API_URL` exits non-zero naming it, a value containing `</script>`
  round-trips through exactly one data block, `assertSafeTargetDir` refuses an empty/`.`/
  equal/containing/inside target naming it before anything is emptied, and
  `assertNoProductionLoopback` refuses a loopback `graphqlApiUrl`/`flagsUrl`/`tracePropagationTargets`
  entry only when `RUNTIME_ENVIRONMENT=production`, naming the offending key.
- `src/test/unit/lint-runtime-config.test.ts` — the lint script's literal-leak scan,
  including the length/URL-shape filter in both directions (a short scalar is never
  flagged; a long or URL-shaped leak-check value still is) and the unconditional
  continuous-deployment header literals. `tests/bats/lint_runtime_config.bats` covers the
  same script through a real `node` invocation over a seeded `out/` directory, and
  `tests/bats/validate_build_artifact.bats` covers it wired into
  `scripts/ci/validate-build-artifact.sh`.
- `tests/bats/dockerfile_runtime_config.bats` (issue #571 item 1, pass 17) — the
  `production` Dockerfile stage's own wiring: static assertions that it copies the render
  script, `src/config/runtime/` and `zod`, that its `CMD` renders into a directory other
  than `out/`, that it no longer carries a "serve out/ unrendered" branch at all, that it
  defaults `RUNTIME_GRAPHQL_API_URL` via `${RUNTIME_GRAPHQL_API_URL:-…}` to the production
  endpoint, and that the one remaining emptiness check is on that same variable; plus a
  behavioral run of the real extracted `CMD` script (with a stubbed `serve` on `PATH`)
  proving a set `RUNTIME_GRAPHQL_API_URL` renders and serves the target directory with no
  warning, and an unset/empty one renders and serves that same target directory with the
  default production value and the stderr warning naming it — `out/` stays untouched in
  every case. Two more cases cover `docker-compose.test.yml`'s `prod` service: it declares
  a non-empty `RUNTIME_GRAPHQL_API_URL`, and that value is not the bare
  `${RUNTIME_GRAPHQL_API_URL}` Make variable.
- `src/test/e2e/runtime-config.spec.ts` — one build, two runtime configurations each
  rendered by the real render step into its own `os.tmpdir()`-rooted directory and served
  on its own OS-assigned free port (`test.describe.configure({ mode: 'serial' })` keeps the
  file's two tests from racing within one worker; the per-run directories and ports are
  what keep the chromium/firefox/webkit projects, which each run this file in their own
  worker, from racing each other), the same sign-up journey run against each, asserting
  the GraphQL endpoint the form posts to differs between the two. It is picked
  up automatically by the chromium/firefox/webkit Playwright projects in
  `playwright.config.ts` (its `testMatch: ['**/*.spec.ts']` has no narrower `testDir`, and
  the spec sits outside the mobile-only `testIgnore`); no project config change was
  needed. This environment has no browsers installed, so the spec is written and verified
  via `tsc`/`eslint` only, never executed here.
  It skips, rather than fails, when no host-side `out/` exists (`make test-e2e` alone does
  not produce one — the prod container builds its own copy inside the image and nothing
  on the host ever sees it). `.github/workflows/browser-suites.yml`'s sharded `e2e` job closes
  that gap: once `make start-prod` brings the "prod" container up, a `docker cp
website-prod:/app/out ./out` step extracts the exact export that container was already
  built from onto the host, so the Playwright container's bind mount exposes it at
  `/app/out` before the shard runs — not a second build, just an extraction of the first
  one. Whichever of the four shards Playwright assigns this spec to then exercises it for
  real, proving in CI exactly what the test claims: one build, two renders, two endpoints.

## Follow-up closed: `tests/**` and the five other docs

A first pass left `tests/**` (integration layer and bats) and five other committed docs
assuming the pre-S19.1, build-time shape, because `src/test/**` was the only `tests`-shaped
surface in that change's allowed write paths. A follow-up closed every one of them:

- `tests/integration/setup.ts` no longer sets `process.env.NEXT_PUBLIC_GRAPHQL_API_URL`.
  It installs a real runtime-config data block instead — a DOM element in `<head>` under
  jsdom, or a minimal `{ getElementById }` stand-in on `globalThis.document` under
  `@jest-environment node` — so `readRuntimeConfig()` resolves `INTEGRATION_GRAPHQL_URL`
  deterministically everywhere `apollo.ts` is imported in that layer, exactly as the
  real `<script id="runtime-config">` block does in production.
- `tests/integration/coverage/config/env.integration.test.ts` now asserts only the fields
  `src/config/env.ts` still declares (locale, contact/policy links); the transport-rule and
  observability-field assertions it used to carry moved to the new
  `tests/integration/coverage/config/runtime-config.integration.test.ts` and
  `tests/integration/coverage/config/runtime-source-ssr.integration.test.ts`, which also
  bring `src/config/runtime/*` up to the integration layer's 100% coverage floor (a gap the
  first pass did not otherwise have an integration-layer consumer for).
  `tests/integration/coverage/observability/traces-sample-rate.integration.test.ts` now
  drives `resolveTracesSampleRate` through `validateRuntimeConfig`'s
  `sentryTracesSampleRate` field instead of a defunct `env.ts` key.
- `tests/bats/env_config.bats` now asserts the opposite of its old claim: `.env.production`
  must **not** declare `NEXT_PUBLIC_GRAPHQL_API_URL` / `NEXT_PUBLIC_API_URL` /
  `NEXT_PUBLIC_DEVELOPMENT_API_URL` / `NEXT_PUBLIC_SENTRY_DSN` /
  `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` / `NEXT_PUBLIC_GA_MEASUREMENT_ID` (a value for any
  of them would mean the production export bakes one in), and that `.env` / `.env.example`
  declare the required `RUNTIME_GRAPHQL_API_URL`.
- `tests/bats/makefile_targets.bats` and `tests/bats/make-target-coverage.tsv` now cover
  `lint-runtime-config` and `render-runtime-config` — the manifest-completeness check
  (`tests/bats/issue_175_contract.bats`) fails on any Makefile target the manifest does not
  list, and these two shipped with the rest of this story.

`tests/bats/check_placeholders.bats` mentions `NEXT_PUBLIC_API_URL`, but only as an
arbitrary example key in synthetic fixtures for the placeholder scanner itself — it does
not read the real schema or env files, so it was never affected.

`docs/availability.md`, `docs/extending-the-website.md`, `docs/cdn-cache-strategy.md`,
`docs/sign-up-hardening.md` and `docs/runbooks/monitoring.md` are repointed at this
document and no longer name a removed `NEXT_PUBLIC_*` variable as the live mechanism.
`docs/cdn-cache-strategy.md` also dropped its "Continuous deployment and staging" section,
since `NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME` / `_VALUE` (T19.1.4 above) were removed
outright with no replacement.

## Pass 17: the Dockerfile's "serve `out/` unrendered" fallback was the actual outage

Item 1 above shipped the `production` Dockerfile stage's own init step, but only when
`RUNTIME_GRAPHQL_API_URL` was already set — and nothing in this repository's checked-in
paths ever set it, because the one path that used to carry a working endpoint by
construction, the external AWS CodePipeline building the static export directly with
`NEXT_PUBLIC_GRAPHQL_API_URL=https://api.vilnacrm.com/graphql` baked in from
`.env.production` at `next build` time, was retired along with the AWS accounts it
deployed through (2026-12-11, `docs/availability.md`). That left the Docker/Compose image
as the one live serving path, defaulting to the neutral `.invalid` placeholder on every
deploy that did not separately wire up `RUNTIME_*` — silently broken sign-up, not a
hypothetical.

Three checked-in paths now keep a working endpoint with no manual step:

- **The `production` Dockerfile `CMD`** defaults an unset or empty
  `RUNTIME_GRAPHQL_API_URL` to `https://api.vilnacrm.com/api/graphql` before rendering, always
  renders (there is no more "serve `out/` unrendered" branch), and still warns on stderr
  when the default was used. See the T19.1.5 section above and the Dockerfile's own
  comment.
- **`.env.production`** declares that same value as `RUNTIME_GRAPHQL_API_URL` — public
  config, no secret (#212). Because this repository's own Makefile unconditionally
  `-include`s `.env.production` on every invocation, dev or CI, `make render-runtime-config`
  picks this value up automatically: it is the resolved default for a **local**
  `make render-runtime-config` run with no shell `export` and no command-line override —
  the Makefile restores a genuinely shell-exported `RUNTIME_GRAPHQL_API_URL` over this
  file's default (issue #571 pass 19, see the T19.1.5 section above for the mechanics), and
  a command-line override beats both. `tests/bats/makefile_targets.bats`'s "forwards the
  RUNTIME\_\* vars" test proves this against a real `make` run. A pipeline that instead
  invokes `node scripts/render-runtime-config.mjs` **directly** gets none of this: the
  script reads only `process.env` and never `.env.production`, so that invocation style
  must export `RUNTIME_GRAPHQL_API_URL` (and supply the target directory argument) itself,
  or the render step fails fast — see the T19.1.5 section above.
- **`docker-compose.test.yml`'s `prod` service** — the one every e2e, visual, memory-leak
  and load-testing CI job boots, and the source of the settings that the e2e and visual jobs
  mount into the published image ([`serving.md`](serving.md)) — now sets
  `RUNTIME_GRAPHQL_API_URL` explicitly to the Apollo mock's address, spelled out from the same `WEBSITE_DOMAIN`/`GRAPHQL_PORT`/
  `GRAPHQL_API_PATH` variables the sibling `apollo` service's healthcheck already uses,
  rather than referencing the bare `${RUNTIME_GRAPHQL_API_URL}` Make variable — which, per
  the point above, now resolves to the production endpoint by default and would otherwise
  hand every one of those suites the real API. See the comment on that service.

A test or staging deploy of the `production` image **must** set `RUNTIME_GRAPHQL_API_URL`
itself to its own endpoint; the Dockerfile default exists for production only. A local
`make render-runtime-config` run is not one of the paths that sets its own value — per the
T19.1.5 section above, it renders that same production default from `.env.production`
unless the caller exports or overrides `RUNTIME_GRAPHQL_API_URL`. The paths that do set
their own value explicitly are `scripts/ci/host-stack.sh` (`HOST_STACK_GRAPHQL_URL`,
forwarded by the Makefile) and `docker-compose.test.yml`'s `prod` service.

`tests/bats/dockerfile_runtime_config.bats` was rewritten for the new CMD shape (no
"serve `out/` unrendered" branch, the `[ -z … ]` emptiness check, the shell default
expansion, and the two new `docker-compose.test.yml` assertions); `tests/bats/env_config.bats`
gained the `.env.production` production-default assertion and a behavioral render through
the real script; and the one existing assertion that depended on the Make-resolved
`RUNTIME_GRAPHQL_API_URL` defaulting to the local Apollo mock
(`tests/bats/makefile_targets.bats`) was updated to the new, confirmed-against-a-real-`make`
value instead.

## The visit of a QA run

The browser of a QA run sets the cookie `vilna_synthetic=qa-agent` before the first page (S37.16
of bootstrap-infrastructure; its page `docs/qa-hooks.md` comes with pull request 948 there).
`pages/_app.tsx` reads it once at module load, before anything of a third party starts
(`src/lib/telemetry/synthetic-visit.ts`):

- `analyticsId` counts as empty, so Google Analytics is not rendered and no script of it is loaded.
- Every Sentry event, an error as well as a page load, has the tag `synthetic` with the value
  `qa-agent`.

Any other value, no cookie, or a browser that forbids cookies means a visitor, and nothing
changes. The cookie gives no right and no exemption. No environment sets `analyticsId` or
`sentryDsn` today, so this has no visible effect until one does.

## Flags address

`flagsUrl` (`RUNTIME_FLAGS_URL`, or the key in a mounted config file) is the address of the
feature-flag service, without a path. Empty, missing or mistyped means that flags are off, which is
the default everywhere: no flag code is loaded and no request is sent. A config without the key
stays valid. [`feature-flags.md`](feature-flags.md) describes the flags and how to switch them on.

## Sign-up switch

`signUpEnabled` (`RUNTIME_SIGN_UP_ENABLED`, or the key in a mounted config file) says whether the
sign-up form is offered. It exists because the site can launch before the user API
does: a form that can only fail must not be shown.

- **Fail safe.** Only the boolean `true` in the data block opens sign-up. A missing, mistyped
  (`"true"`, `1`, `null`) or unparsable value keeps it closed, and the other settings are still
  read (`readRuntimeConfig`). `RUNTIME_SIGN_UP_ENABLED` opens it only as the word `true`
  (case and surrounding spaces ignored). The image default is closed; `.env`, the host stack and
  the compose `prod` stack open it so the e2e and visual suites keep exercising the form.
- **Closed.** The landing page shows a notice (`sign_up.closed.*` in the landing i18n files) in
  place of the heading, social buttons and form. The form component is never rendered, so no
  mutation and no request to the API can start. The notice keeps the `id="signUp"` heading, so
  the "Try it out" and similar `#signUp` links still lead to it. `sign-up-closed.spec.ts` checks
  this on a rendered export. `sign-up-open.spec.ts` checks the open form with the settings of prod,
  on a rendered export and on the published image (`docs/serving.md`, "The suites on the published
  image").
- **First paint.** The static export cannot know the setting, so it always contains the closed
  notice, plus a hidden preview of the real section (the heading, social buttons and an empty box
  with the form's size). A visitor without JavaScript, and any visitor while the setting is
  closed, sees the notice. The page reads the value with `useSyncExternalStore` (server value
  `false`), so hydration matches the HTML. When the setting is open,
  `public/layout/sign-up-switch.js` runs after the config is filled in and marks
  `<html data-sign-up="on">`; the stylesheet then hides the notice and shows the preview
  (`visibility: hidden`, `display: contents`) with the same layout as the real section at every
  width, so hydrating it into the form moves nothing. The script also hands the `#signUp` id to
  the preview's heading.
- **Known limit (open state).** Without JavaScript the open state shows the notice, not the form
  (the form cannot work without JavaScript anyway: it submits through a script). The script is
  deferred like every `beforeInteractive` script, so on a very slow first paint the notice can show
  for a moment before it is hidden; never the other way round.
- **In the cluster.** `runtimeConfig.signUpEnabled` in `deploy/chart/values-<environment>.yaml` sets
  it. It is `true` in prod and test. The pods restart with the new setting; no new image is needed.

## Swagger requests

`swaggerRequestsEnabled` (`RUNTIME_SWAGGER_REQUESTS_ENABLED`, or the key in a mounted config file)
says whether `/swagger` offers "Try it out" and "Authorize". It is separate from the sign-up switch,
because the gateway accepts one call from this site, the sign-up: every other example request would
fail in the browser.

- **Fail safe.** Only the boolean `true` offers the requests, as for sign-up.
- **Where it is on.** `.env`, the host stack and the compose `prod` stack, where the API is a mock.
  The chart refuses the key.
