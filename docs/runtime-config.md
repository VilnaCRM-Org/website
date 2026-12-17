# Runtime config (S19.1)

Issue [VilnaCRM-Org/website#550](https://github.com/VilnaCRM-Org/website/issues/550) (org
issue `VilnaCRM-Org/bootstrap-infrastructure#580`). The goal: one built image digest runs
in both test and production, by reading the GraphQL endpoint, Sentry DSN/sample-rate,
analytics id and Sentry trace-propagation targets **when the container starts** instead of
baking them into the static export at build time.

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
- `NEXT_PUBLIC_VILNACRM_USE_POLICY_URL` — Build-time (`src/config/env.ts`); consumed
  by the sign-up form's terms-of-use link and the footer.
- `NEXT_PUBLIC_PROD_HOST` — Build-time, infra-only; read by `docker-compose*.yml`
  service naming, never by `src/` or `pages/`.
- `NEXT_PUBLIC_PROD_PORT` — Build-time, infra-only; read by `Makefile` and
  `docker-compose*.yml`, never by `src/` or `pages/`.
- `NEXT_PUBLIC_MOCKOON_CONTAINER_API_URL` / `NEXT_PUBLIC_MOCKOON_LOCAL_API_URL` —
  Build-time, infra-only; Mockoon wiring in `docker-compose*.yml`, never read by
  `src/` or `pages/`.
- `NEXT_PUBLIC_PROD_HOST_API_URL` — Build-time, infra-only; read by
  `lighthouserc.*.js` collect URLs.
- `NEXT_PUBLIC_API_BASE_URL` — Build-time, infra-only; read by
  `playwright.config.ts`, `src/test/e2e/**` and `src/test/memory-leak/**` (Node-side
  test/build tooling, never the browser bundle).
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
  `sentryTracesSampleRate`, `analyticsId`, `tracePropagationTargets`.
- `constants.ts` — `RUNTIME_CONFIG_ELEMENT_ID`, the id of the inline data block.
- `defaults.ts` — `NEUTRAL_RUNTIME_CONFIG`, the non-production placeholder values the build
  embeds (`graphqlApiUrl` points at `runtime-config-not-rendered.invalid`, everything else
  empty/absent). A document still carrying this after the init step has not been rendered.
- `serialize.ts` — `serializeRuntimeConfig`, the one escaping routine both the build
  (`pages/_document.tsx`) and the init step (`scripts/render-runtime-config.mjs`) call to
  turn a `RuntimeConfig` into the data block's text. It replaces every `<` with `<`
  before embedding, which is sufficient to make `</script>` unformable in the output; the
  `<` JSON escape round-trips back to `<` through an ordinary `JSON.parse`, so the
  value is unchanged on the other side.
- `schema.ts` — `runtimeConfigSchema` (Zod) and `validateRuntimeConfig`, used by the init
  step before it writes anything. `graphqlApiUrl` is the only required field and carries
  the same https-or-loopback transport rule `src/config/env.ts` used to enforce for
  `NEXT_PUBLIC_GRAPHQL_API_URL`/`NEXT_PUBLIC_API_URL` (#378); every entry of
  `tracePropagationTargets` carries the same rule. Everything else may be empty.
- `source.ts` — `readRuntimeConfig`, the dependency-free paint-path reader. It has no
  imports beyond the local `types`/`constants`/`defaults` modules: it reads
  `document.getElementById(RUNTIME_CONFIG_ELEMENT_ID)`, `JSON.parse`s the text content, and
  structurally checks the shape by hand (no Zod on this path). A missing `document` (the
  Node prerender pass during `next build`/static export), a missing element, invalid JSON,
  or a value that does not match the shape all fall back to `NEUTRAL_RUNTIME_CONFIG` rather
  than throwing — the paint path must never crash on a config it cannot yet trust.

`pages/_document.tsx` embeds `NEUTRAL_RUNTIME_CONFIG` via
`serializeRuntimeConfig` in a single
`<script type="application/json" id="runtime-config">` element. `pages/_app.tsx` calls
`readRuntimeConfig()` once at module load and uses the result for Sentry's `dsn`, `enabled`,
`tracePropagationTargets` and `tracesSampleRate`, and for the Google Analytics `gaId`.
`src/features/landing/api/graphql/apollo.ts` calls it for the `HttpLink` `uri`. Both modules
run their top-level `readRuntimeConfig()` call once per module load: in the browser, by the
time that code executes the document has already been parsed (the data block sits in
`<Head>`, before `<NextScript />`), so it reads whatever `scripts/render-runtime-config.mjs`
wrote; during the Node prerender pass at build time there is no `document`, so it reads
`NEUTRAL_RUNTIME_CONFIG` — harmless, since no network call happens at prerender time for a
fully client-rendered app.

## T19.1.5 — `scripts/render-runtime-config.mjs`

The container-start init step. Given a source directory (the static export the image
ships, default `out`) and a target directory (an `emptyDir` volume the web server serves
from):

1. Builds a candidate config from `RUNTIME_GRAPHQL_API_URL`, `RUNTIME_SENTRY_DSN`,
   `RUNTIME_SENTRY_TRACES_SAMPLE_RATE`, `RUNTIME_ANALYTICS_ID` and
   `RUNTIME_TRACE_PROPAGATION_TARGETS` (comma-separated).
2. Validates it with the same `validateRuntimeConfig` the schema module exports. A missing
   `RUNTIME_GRAPHQL_API_URL` (or any other invalid field) exits non-zero, naming the field.
3. Empties the target directory and copies the source directory into it.
4. Rewrites the single `id="runtime-config"` data block in every `*.html` document under
   the target directory with the validated config, asserting there is exactly one such
   block before **and** after the rewrite. A document with zero or more than one block
   fails the run, naming the file.

`make render-runtime-config` runs it locally with `OUT_DIR` (default `out`) and
`RUNTIME_CONFIG_TARGET_DIR`. This is the same command a container's init/entry step runs;
nothing here is Docker-specific.

## T19.1.6 — `make lint-runtime-config`

`scripts/lint-runtime-config.mjs` scans a built `out/` directory, before the render step
runs, for two kinds of leak:

- The literal legacy origin `api.vilnacrm.com`, unconditionally.
- The literal value of any of the six migrated `NEXT_PUBLIC_*` variables
  (`NEXT_PUBLIC_GRAPHQL_API_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_DEVELOPMENT_API_URL`,
  `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`,
  `NEXT_PUBLIC_GA_MEASUREMENT_ID`), if still set in the build environment — the regression
  this catches is application code reintroducing a `process.env.NEXT_PUBLIC_*` read for one
  of them, which would make webpack inline it again.

The flags endpoint and the optional legacy GraphQL endpoint that story S19.8b
(T19.8.6) adds to the runtime schema are **exempt from this check for now** — they are not
part of the S19.1 schema this story ships, so there is nothing yet for this gate to watch
for them. Widening `scripts/lint-runtime-config.mjs` to cover them is S19.8b's job.

`make lint-runtime-config` is **not** folded into the `lint`/`CI_LINT_TARGETS` aggregates
`CLAUDE.md` documents today. Adding a ninth gate to that documented composition is a
deliberate, separately-reviewed change (`CLAUDE.md` is outside this story's change
surface); until that happens, run it explicitly or wire it into CI as its own job.

## T19.1.4 — removed: the AWS continuous-deployment header

`NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME` / `_VALUE` sent an
`aws-cf-cd-<name>: <value>` header from Lighthouse, Playwright and the memlab scenarios so a
CloudFront continuous-deployment staging distribution could route that traffic. They carried
no production value for this story and are unrelated to the runtime-config seam; removed
from `.env`, `.env.example`, `lighthouserc.desktop.js`, `lighthouserc.mobile.js`,
`playwright.config.ts` and `docker-compose.memory-leak.yml`, and the now-dead
header-setting code in `src/test/memory-leak/utils/ScenarioBuilder.js`. No Lighthouse floor
changed; no new request was added anywhere this header used to be sent from.

## T19.1.7 — test coverage

- `src/test/unit/config/runtime/schema.test.ts` — `validateRuntimeConfig` positive/negative/
  boundary cases, including the https-or-loopback transport rule (replaces
  `src/test/unit/prod-env-transport.test.ts`, which read `.env.production` directly — that
  file no longer declares these values at all).
- `src/test/unit/config/runtime/source.test.ts` — `readRuntimeConfig` against a real DOM
  (valid block, missing block, malformed JSON, wrong shape) and the `document === undefined`
  fallback.
- `src/test/unit/config/runtime/serialize.test.ts` — the `</script>`-safe round trip.
- `src/test/unit/render-runtime-config.test.ts` — the render script's pure functions against
  a fixture `out/` tree: two distinct configs render distinct documents, a missing
  `RUNTIME_GRAPHQL_API_URL` exits non-zero naming it, and a value containing `</script>`
  round-trips through exactly one data block.
- `src/test/unit/lint-runtime-config.test.ts` — the lint script's literal-leak scan.
- `src/test/e2e/runtime-config.spec.ts` — one build, two runtime configurations rendered
  into two separate static-export copies, the same sign-up journey run against each,
  asserting the GraphQL endpoint the form posts to differs between the two. This environment
  has no browsers installed, so this spec is written and verified via `tsc`/`eslint` only,
  never executed here; `make test-e2e` runs it where Playwright's browsers are available.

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
outright with no replacement, and `scripts/ci/batch_lhci_leak.sh` no longer exports them.
