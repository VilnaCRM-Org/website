---
stepsCompleted:
  - step-01-validate-prerequisites
  - step-02-design-epics
  - step-03-create-stories
  - step-04-final-validation
inputDocuments:
  - ./prd-546-k8s-static-web-server-2026-12-06.md
  - ./architecture-546-k8s-static-web-server-2026-12-06.md
  - ./brief-546-k8s-static-web-server-2026-12-06.md
  - ./research-546-k8s-static-web-server-2026-12-06.md
  - specs/issue-307-k8s-native-platform/epics.md (VilnaCRM-Org/bootstrap-infrastructure#311)
workflowType: epics-and-stories
status: Final
---

# website - epic breakdown: E19 plus the E28 and E20 slices (website#546)

Org story ids are inherited unchanged (S19.1 to S19.6, S20.2). S28.3 is owned by crm; S28.3-W is an additive website slice and S28.5 depends on org S28.3. S19.7 to S19.9 are **proposed** because the org epics leave the work unowned. Tasks are named
`T<story>.<n>`. Every task runs through make targets; every task that touches `config/`,
`scripts/`, `Makefile`, `Dockerfile` or `.github/` needs code-owner review (CODEOWNERS), and
none edits a gate to turn it green. Production source gets no comments and no inline styles
(ADR 0005).

## Overview

| Story | Title | Phase | Org days | Repo estimate | Human-only | Depends on |
| --- | --- | --- | --- | --- | --- | --- |
| S28.3-W | Web provider slice (website side) | P0 | (in S28.3) | 1 | no | S28.1 |
| S19.1 | Runtime-config seam | P4 | 2 | 3 | no | S18.1 |
| S19.2 | Fix `*.localhost` for local | P4 | 1 | 1 | no | S19.1, S10.3 |
| S19.3 | Generate server config from one source | P4 | 3 | 4 | no | S19.1 |
| S19.4 | Re-point `verify-edge-allowlist` and `lint-headers` | P4 | 1 | 2 | no | S19.3 |
| S19.7 | Image on static-web-server, publish and promote (proposed) | P4 | - | 3 | no | S19.3, S6.x publish workflow, S7 chart |
| S19.5 | Chart, apex and `www` routes, uptime check | P4 | 2 | 2 | no | S19.3, S19.7, S3.10 |
| S19.8a | Flag client and sign-up gate with a build-time flags endpoint (proposed) | P3, before S14.12 | - | 2 | no | S9.6, S28.5 |
| S19.8b | Move the flags and legacy endpoints to runtime config (proposed) | P4 | - | 1 | no | S19.1, S19.8a |
| S20.2 | Consumer verification of the ui-toolkit tarball | P4 | 2 | 2 | no | S20.1 |
| S19.6 | website DNS switch | P4 | 1 | 1 (website side) | yes | S19.4, S19.5, S18.6, S3.11 |
| S19.9 | Retire the AWS delivery path, re-point guardrails (proposed) | P4 to P5 | - | 3 | partly | per task: T19.9.1 S30.6 (D3); T19.9.3 S19.6; T19.9.6 S11.3 |

Org stories S19.1 to S19.6 total 10 days (S20.2 adds 2); repo estimate about 25 days including the proposed stories. NFR coverage by task: WEB-NFR-1 S19.5 (rollout asset test, T19.5.2) and S19.6 probes; 2 S19.4 parity; 3 S19.7; 4 S19.5; 5 S19.7 (T19.7.5); 6 T19.1.6; 7 S19.7 (T19.7.3); 8 and 9 T19.7.5; 10 S19.9; 11 T19.7.5; 12 every story; 13 T19.3.8; 14 S19.9 and T19.7.3 (additive upload).

## Story S28.3-W: Web provider slice (website side of E28)

As a service developer I want the web OpenFeature provider evaluated from the website, so
that S28.5 can record a JS provider.

Tasks:

- T28.3W.1 In a throwaway branch or a Playwright-only spec under `src/test/e2e/`, evaluate
  one boolean flag through OFREP against the k3d relay of S28.1. No production file changes.
- T28.3W.2 Record bundle size added by the SDK and provider against the
  JS payload and the `resource-summary:script:size` assertions of `lighthouserc.shared.js` (750,000 bytes homepage, 1,050,000 swagger).
- T28.3W.3 Record the CORS behaviour for an origin not on the list.

Acceptance:

- Given the relay and a web slice, when the flag is evaluated, then the value returns.
- Given an origin outside the list, when the provider calls the route, then the call is rejected.
- Given the SDK added, when the bundle is measured, then the delta is recorded for S19.8a.

Verification: Playwright slice. Traces: FR-52.

## Story S19.1: Runtime-config seam

As a service developer I want runtime values supplied at start, so that one digest runs in
test and prod.

Tasks:

- T19.1.1 Inventory every `NEXT_PUBLIC_*` consumer in `src` and `pages` and classify build or
  runtime (research section 7). Output: a table in `docs/` (new `docs/runtime-config.md`). Also record which in-repo make target the S3 build (CodeBuild, owned by website-infrastructure) calls.
- T19.1.2 Add `src/config/runtime/` (source reader, schema, types) modelled on the crm
  `app-config-source` and `app-config-schema` split: dependency-free reader on the paint
  path, schema-validated accessor elsewhere. Place it where dependency-cruiser's allowed
  folders accept it; adjust only through the `architecture` skill, never the rules.
- T19.1.3 Add the inline data block to `pages/_document.tsx` with neutral defaults; change
  `pages/_app.tsx` (Sentry DSN, trace sample rate, `tracePropagationTargets`, analytics id)
  and the Apollo link (GraphQL endpoint, `NEXT_PUBLIC_GRAPHQL_API_URL`) to the runtime accessor; reduce `src/config/env.ts` to
  build-time values. Jest unit tests to the 100 percent floor; mutation scope entries if the
  files sit under the mutable segments.
- T19.1.4 Remove `NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME` and `_VALUE` from `.env`,
  `.env.example`, `lighthouserc.*.js`, `playwright.config.ts`, `docker-compose.memory-leak.yml`,
  `src/test/memory-leak/utils/ScenarioBuilder.js`, `scripts/ci/batch_lhci_leak.sh` and docs
  (re-grep first; the list is from a read of `main`).
- T19.1.5 Init step: `scripts/render-runtime-config.mjs` copies the served root into the
  emptyDir and rewrites the block in each document; validates with the same schema; exits
  non-zero naming the variable. It also has a build mode that rewrites the block in `out/`
  with the production values from `.env.production`, which keeps them (and only for this mode) until S19.9 removes the mode; it runs after `lint-runtime-config` has checked the plain `out/`. The CodeBuild project lives in website-infrastructure, so T19.1.1 names the in-repo make target that CodeBuild calls and the build mode is hooked into that target; if it cannot be, a buildspec change in website-infrastructure is an explicit dependency of S19.1. The CodePipeline build that
  publishes to S3 runs this mode, so the live site keeps its
  GraphQL endpoint, Sentry and analytics values until the switch; the mode is removed in
  S19.9 with the CloudFront path. Values are serialised HTML-safe (escape `<`, `>`, `&`, U+2028, U+2029) and a Jest test renders a hostile value such as `</script>` and asserts the block stays one intact data block and parses back to the original value. Decide the image variant (shell or separate init image),
  measure copy time and size (including the growth of the retained asset sets, T19.3.5), size the startup probe from it.
- T19.1.6 `make lint-runtime-config` (the flags endpoint and the optional legacy GraphQL endpoint are exempt until T19.8.6 lands in S19.8b): scans `out/` before the build mode runs, for values that must be runtime (a seeded
  environment value) and for the CD header variables. It needs a build, so it runs from
  `validate-build-artifact.sh` after `build-out`, not in the hermetic `make lint`; Bats case
  that seeds a value and expects red. The WEB-NFR-6 grep gate (no AWS reference in image or chart) is added in T19.7.5 where the image and chart exist.
- T19.1.7 Playwright: one build, two runtime configurations, same journey; asserts the GraphQL
  endpoint the form posts to differs. A Jest or Bats case runs the build mode over a fixture
  `out/` and asserts that every value of the runtime schema of S19.1 (the GraphQL endpoint, Sentry DSN and sample rate, analytics id, trace targets) is in
  every document (the S3 artifact is not left on neutral defaults). The flags endpoint and, under A1-false, the legacy GraphQL endpoint join the schema, the build mode and this assertion in S19.8b (T19.8.6).

Acceptance:

- Given one image, when started with test and prod configuration, then each serves correctly.
- Given the S3 build before the switch, when the build mode has run, then every document of `out/` carries every production runtime value of the S19.1 schema (GraphQL endpoint, Sentry, analytics, trace targets) and none of the neutral defaults; the flags endpoint and the legacy endpoint are asserted in S19.8b.
- Given a build-time environment variable in the bundle, when the check runs, then it fails.
- Given a missing required value, when the init step runs, then it exits non-zero naming it.
- Given a value containing `</script>`, when the block is rendered, then the document still has one data block and the value round-trips unchanged.
- Given the Lighthouse mobile gate, when run, then no floor is lowered and no extra request exists.

Verification: Jest, Playwright, `make lint-runtime-config`, `make test-bats`. Traces: WEB-FR-1 to 5.

## Story S19.2: Fix `*.localhost` for local

Tasks:

- T19.2.1 Replace `WEBSITE_DOMAIN=localhost` defaults used for the served site with
  `website.localhost` in the platform path only; the existing dev and compose stacks keep
  working (`Makefile`, `.env`, `docker-compose*.yml`).
- T19.2.2 Add `deploy/Tiltfile` host wiring (completed in S19.7 T19.7.6).
- T19.2.3 Lint: fail on a hard-coded environment domain in `src`, `deploy/` and values, with
  an allow-list for `SITE_ORIGIN`, robots, sitemap, security.txt, docs and ADRs; Bats seeded
  case. The `lint-placeholders` token list is not touched.
- T19.2.4 Playwright: open `website.localhost`, home and `/en` render.

Acceptance:

- Given local start, when `website.localhost` is opened, then the site loads.
- Given a hard-coded domain, when the lint runs, then it fails.

Verification: Playwright, lint. Traces: WEB-FR-6, 7. Depends on S19.1, S10.3 (Tilt wiring completes in S19.7; the Playwright criterion runs once S19.7 lands).

## Story S19.3: Generate server configuration from one source

Tasks:

- T19.3.1 **Capability spike** (time-boxed, first): run the pinned static-web-server on
  arm64 and amd64 against a real `out/` and record answers Q1 to Q10 of the research in
  `docs/serving.md` (new), choosing each fallback explicitly. Includes the registry check for
  the image (feeds S19.7).
- T19.3.2 Create `config/serving-policy.json`: allowed directories (`_next`, `en`, `images`,
  `layout`), files (the 14 exact paths), extensions (the 11), cache classes, 404 parameters
  (status, `max-age=60`, marker text). Initial content is copied from the current function so
  parity is mechanical.
- T19.3.3 Generator `scripts/ci/generate-serving-config.mjs` with an importable core module
  (pattern of `sitemap.mjs`) and a thin CLI. Emits the server configuration and the branded
  404 document; adds `make generate-serving-config` and the check mode
  `SERVING_CONFIG_CHECK=1`; check included in `lint`.
- T19.3.4 Generator unit tests (Jest, 100 percent per-file like the `edge` layer): determinism,
  rewrites equal ROUTE_MAP including trailing slashes, `/offline` excluded from the rewrite sources (no rewrite for it, so `/offline` is the 404 shape), headers equal the
  JSON, cache classes, hostile-input table, refuses an empty allow-list, refuses an unknown
  header name.
- T19.3.5 Image-root filter step (build-time copy of the allow-listed subset) and the listing
  test (used in S19.4 and S19.7). The step also copies the hashed `_next/static` files of the
  previous releases from the previously promoted image (ADR W-2: 14 days counted from the moment the release stopped serving pages, which for a Kubernetes release is the completion of its successor's rollout and not the promotion; never fewer than two
  releases), removing only paths that no current or retained release references, records the predecessor digest it copied from, and writes the retention manifest (release, release date, end-of-service moment). For the first image it copies the `_next/static` sets of the S3 releases still inside the window from the S3 release manifest of T19.6.1 (the set of each release recorded at deploy time) and, for releases before that recording, from the one-off reconstruction over the deploy history and the retained build artifacts, one manifest entry each; the end-of-service moment of an earlier S3 release is the S3 deployment of its successor, and the last S3 release is recorded open-ended until the first build after the DNS switch writes the recorded switch moment as its end of service; the end of service of a Kubernetes release is the rollout completion time recorded by T19.7.3. Listing tests: the retained sets are present,
  a set that stopped serving pages more than 14 days ago and is beyond the two most recent previous releases is absent, the second-previous release is still present even when it stopped serving pages more than 14 days ago (the two-release minimum), a release with an old release date that stopped serving pages recently is present, an expired set that shares a path with a retained (or the current) set is pruned only for its unshared paths and the shared path stays in the image, the first image holds the seeded S3 sets and they equal the in-window S3 releases and sets taken from the deploy-time S3 release manifest and the reconstruction (a source outside the image; a missing release or chunk fails the test), and retained files obey the allow-list.
- T19.3.6 Regression specs: `/en` returns the English landing and `/en/docs/api` the docs page
  (named after #333); `/secret.json`, `/.env`, `/x.map`, `/offline`, `%2E` forms return the 404 shape; `/offline.html` returns 200. The hostile table includes an encoded spelling of an allow-listed file (`/%73w.js` against `/sw.js`) and expects the 404 shape. When the Q3 fallback is not selected, the direct-server table must give the 404 shape for every row. When Q3 shows that the server decodes `/%73w.js` and the edge fallback is selected, the direct server may legitimately return `/sw.js` with 200, so the direct-server rows are recorded but not required, and the edge run must give the 404 shape. The edge run in k3d happens in every case, not only when the fallback is chosen.
- T19.3.8 Add guardrail assertions B2 (generated configuration present, deterministic, generator
  coverage pinned at 100 in `jest.config.ts`) and D2 (generated output drift and size sanity)
  beside B and D, with Bats cases (WEB-FR-18). The generated 404 document keeps the `noindex`
  robots meta and contrast of the current body (WEB-NFR-13, checked by `make test-a11y` on the
  generated page) and lives outside the served root (Q5).
- T19.3.7 Update `security-headers.json.appliedBy` and `docs/edge-routing.md`,
  `docs/security-headers.md`, `docs/cdn-cache-strategy.md` for the new owner.

Acceptance:

- Given the sources, when the generator runs, then output is byte-identical on a second run.
- Given a hand edit to the generated file, when CI runs, then it fails.
- Given the hostile URI table and no edge fallback selected, when requested from the server and through the edge, then every row is the 404 shape.
- Given the edge fallback selected because the server decodes `/%73w.js`, when the table is requested from the server, then the rows are recorded and not required; when requested through the edge (run in every case), then every row is the 404 shape.
- Given an image built after a release, when listed, then it holds the hashed assets of the releases inside the retention window (counted from the end of service of each release; for a Kubernetes release, the completion of its successor's rollout).
- Given a set that stopped serving pages more than 14 days ago and lies beyond the two most recent previous releases, when the image is listed, then every path of it that no current or retained release references is absent.
- Given an expired set that shares a content-hashed path (for example a font) with a retained or the current release, when the image is listed, then the shared path is still present.
- Given class 1 and class 2 paths, when requested, then the cache directives match.

Verification: generator tests, live-server spec, `make test-a11y` on the generated 404, `make generate-serving-config SERVING_CONFIG_CHECK=1`.
Traces: WEB-FR-8 to 15. Depends on S19.1.

## Story S19.4: Re-point `verify-edge-allowlist` and `lint-headers`

Tasks:

- T19.4.1 `verify-edge-allowlist.mjs`: add a mode reading the generated configuration and the
  image-root listing (completeness over `out/`, rewrite-target minimality); the CloudFront mode
  stays until S19.9. `validate-build-artifact.sh` runs both.
- T19.4.2 `lint-headers.mjs`: add a live mode as its own target `make lint-headers-live` (outside the container-run `lint` aggregate; runs in the image job of S19.7 and on the host with the pinned binary) that requests a running server (the image from
  S19.7 when Docker is available, otherwise the pinned server binary on the host path used by
  `EXEC_MODE=host`; the container has no Docker socket) for a page, an asset, an unknown path and HEAD, plus a conditional GET (`If-None-Match` or `If-Modified-Since` with the validator of the first response) that must return 304, asserting the
  policy baseline and the minimum-denied features on each, and on the 304 the six headers and the applicable cache directive; keep the baseline table. If T19.3.1 shows that the server omits headers on error responses and the HTTPRoute header layer of ADR W-7 is selected, the same checks for the 404 and the other error responses also run through the edge in k3d (S19.5), and the gate fails when only the server was probed.
- T19.4.3 Parity table in `docs/serving.md`: every case of `cloudfront-routing.test.ts` and
  `cloudfront-security-headers.test.ts` mapped to a generator test, a live test or marked
  "not applicable: reason" (for example the fail-open catch).
- T19.4.4 `smoke-response-shape.sh`: add a flag that makes the header, cache-control and noindex
  checks blocking for in-cluster hosts (the parallel host and the test host); against the production
  origin they stay warnings until T19.9.3, because the scheduled uptime check probes the CloudFront
  origin every 30 minutes until the switch. Bats cases updated.
- T19.4.6 Add B2 and D2 verification to the S19.4 gate run (they are written in T19.3.8).
- T19.4.5 Bats for the two lints, including a seeded missing header.

Acceptance:

- Given a valid configuration, when the lints run, then they pass.
- Given a missing security header, when linted, then they fail.
- Given a conditional GET with a valid validator, when linted live, then the response is 304 with all six headers and the cache directive of its class.
- Given the parity table, when reviewed, then no CloudFront case lacks a counterpart.

Verification: `make lint-headers`, `make lint-headers-live`, `make lint-prod-guardrails`, `make test-bats`, `make test-unit-edge`.
Traces: WEB-FR-16, 17, 18, 19, 20. Depends on S19.3 (live mode runs in S19.7's image job).

## Story S19.7 (proposed): Image on static-web-server, publish and promote

Tasks:

- T19.7.1 Move every base off ECR and Docker Hub in `Dockerfile`, `Apollo.Dockerfile`, `MemoryLeak.Dockerfile`, `Mockoon.Dockerfile`, `Playwright.Dockerfile` and `src/test/load/Dockerfile`; `make lint-docker-policy` shall pass for all six Dockerfiles with no exception (WEB-FR-37); update or retire `scripts/ci/ecr-mirror.sh` and amend ADR 0014. Dockerfile `production` stage: server base from an accepted registry, digest-pinned
  (Dependabot docker ecosystem covers it), non-root, read-only root, no `serve`, no `curl` unless
  the variant has it; update compose `prod` healthcheck. `make lint-docker-policy` green.
- T19.7.2 Run the test stacks on it: `make test-e2e`, `test-visual`, `test-a11y`,
  `test-memory-leak`, `load-tests`, `lighthouse-desktop`, `lighthouse-mobile`. Record before and
  after numbers; baselines stay unchanged.
- T19.7.3 Multi-arch build matrix and arm64 smoke in the publish path; `ci.yml`, `publish.yml`
  (paths-ignore the release file) and `promote.yml` calling the org reusable workflows. Promotion is a compare-and-swap (ADR W-2): the build records the predecessor digest it copied from in the provenance and the manifest; `promote.yml` reads the current promoted digest and refuses the promotion, telling the build to re-run from the new promoted image, when it differs; promotion runs in one serialised concurrency group without cancellation. During the 14-day rollback window `promote.yml` also uploads the `_next/static` set of each promoted release additively to the frozen S3 bucket (hashed paths only, no delete, HTML untouched; R-18), as a step that fails visibly, is idempotent and writes an upload record; the step is removed with the frozen stack (T19.9.6). Workflow test with a fake registry: a promotion from the current predecessor succeeds, a promotion from a stale predecessor is refused, and two concurrent promotions serialise. A rollout-watching step records the end of service of the previous release: it waits for the Argo Rollouts status of the new release to be Healthy at 100% with all old replicas gone and stores that completion time (a record the next build copies into the manifest as the previous release's end of service; never the promotion time); test with a fake rollout: no end-of-service moment while old replicas remain, the recorded moment after completion.
- T19.7.4 Supersede `release-provenance.yml` and amend ADR 0010 once the digest is attested
  by the org workflow; keep `out/version.json`.
- T19.7.5 Observability (WEB-NFR-8): access logs as JSON on stdout verified in k3d; layout lint of `deploy/` against the strategy 4.2 tree (WEB-NFR-9). Licence record of the server and any added dependency (WEB-NFR-11); memory and CPU
  measurement under k6 (WEB-NFR-5).
- T19.7.6 `deploy/Tiltfile` fragment.

Acceptance:

- Given the image, when run with a read-only root and a non-root user, then it serves the site.
- Given the test suites, when run against it, then all pass with unchanged baselines.
- Given the publish workflow, when it runs on `main`, then a multi-arch digest is signed.
- Given a build whose recorded predecessor digest equals the current promoted digest, when it is promoted, then the promotion succeeds and the image holds the chunks of the predecessor.
- Given two builds copied from the same promoted predecessor, when the second is promoted after the first, then the promotion is refused as a stale predecessor and the build re-runs from the new promoted image; the promoted image never lacks chunks that a promoted release added.
- Given a promoted release during the rollback window, when the upload step ran, then its `_next/static` files exist in the frozen S3 bucket, `index.html` is unchanged and nothing was deleted; given a failed upload, then the promote job reports it and the upload record shows the gap.

Verification: container test, full suites, render fixture with `cosign verify` in CI, the fake-registry workflow test of T19.7.3 (current, stale-predecessor and concurrent promotions).
Traces: WEB-FR-10 (promotion control), 21 to 23, 28, 37, WEB-NFR-14 (additive upload). Depends on S19.3 and org E6, E7.

## Story S19.5: Chart, apex and `www` routes, uptime check

Tasks:

- T19.5.1 `deploy/chart`: Chart.yaml (library dependency), values, `values.schema.json`,
  local, test, prod values, thin template, `release.yaml` placeholder written only by the org
  App (never by a human or agent), helm-unittest tests.
- T19.5.2 Values: 2 replicas prod, 1 test, rollout `maxUnavailable` 0 (WEB-NFR-1); rollout test in k3d (WEB-NFR-1, ADR W-2): hold a page of release N open, roll out release N+1, then request every hashed asset of that page through the Service, before, during (replicas of both releases answer) and after the rollout, and expect 200 each time, plus one asset of a set that stopped serving pages more than 14 days ago and is beyond the two most recent previous releases, expecting the 404 shape (an asset of the second-previous release must still return 200 even when it stopped serving pages more than 14 days ago). Each earlier-release asset is also requested from every pod directly (per-pod port-forward or pod IP), in addition to the user-path probe through the Service, so that a single failing pod cannot be missed. Forward case: load a page served by an N+1 replica during the canary and request its assets while N replicas still answer; the test records the status per step and does not gate on it, because the residual window is accepted in R-16 (a 404 during the canary steps is expected and recorded, not gated; gated and deterministic: once the rollout has completed, every asset of the new release returns 200 from every pod). Also a roll-forward test: rebuild the earlier commit on the current image and assert that the newer chunks are still present; probe paths; resources; PDB; hostname spread;
  default-deny network with edge and observability ingress and DNS egress only; Pod Security
  restricted.
- T19.5.3 HTTPRoutes: apex, `www`, test twins, parallel host; test `X-Robots-Tag: noindex`
  as an HTTP response header on every response, HTML and non-HTML, from a chart filter or a server header rule enabled for the test environment (per OQ-1; an init render of the HTML cannot satisfy WEB-FR-26); a route pointing at a missing Service fails render.
- T19.5.4 Metrics: ServiceMonitor and recording-rule inputs; confirm series in k3d (Q6).
- T19.5.5 `deploy/flags/test.yaml` and `prod.yaml` (empty definitions) passing `flags-lint`.
- T19.5.6 Uptime check: keep `uptime-check.yml` out of cluster; add a Bats case where a failing
  probe files the alert; document it as the FR-54 external check.

Acceptance:

- Given the chart, when rendered, then it passes admission fixtures.
- Given the uptime check failing, when it runs, then an alert issue is raised.
- Given a page of the previous release and a rollout to a new release, when its hashed assets are requested from any replica, then each returns 200 from the Service and from every pod directly.

Verification: helm-unittest, render fixtures, k3d install, Bats. Traces: WEB-FR-24 to 27, 29, 32.

## Stories S19.8a and S19.8b (proposed): OpenFeature web seam and caller-side ladder

Tasks:

- T19.8.1 `src/config/flags/` with provider initialisation after first paint, anonymous
  session key, defaults off. In S19.8a the flags endpoint comes from a build-time variable (the runtime seam of S19.1 is not yet available in P3); T19.8.6 moves it to the runtime config.
- T19.8.2 Gate the sign-up submit on `user-service.k8s-exposure` (A-4): off is route disabled,
  the existing unavailable state under A1-true, or the optional legacy GraphQL endpoint under A1-false. In S19.8a that legacy endpoint is a build-time variable, as the runtime config does not exist in P3; T19.8.6 moves it to the runtime config.
- T19.8.3 Jest with a mocked provider; Playwright for flag on, off, relay down (site loads).
- T19.8.4 Bundle budget check against `lighthouserc*.js`; no floor change.
- T19.8.5 Accessibility: the unavailable state is announced as today; `make test-a11y`.

Acceptance:

- Given the flag on for the QA cohort, when the form submits, then the route is called.
- Given the relay unreachable, when the site starts, then defaults apply and the page loads.
- Given the flag off, when the form submits, then the Kubernetes route is not called and the A1 outcome applies (unavailable state, or the legacy origin).

Verification: Jest, Playwright, `make test-a11y`. Traces: WEB-FR-30, 31. Depends on S9.6, S28.5 (S19.8b also S19.1).
Scheduling decision: the org rehearses the ladder (S14.12, P3) before P4, and S19.1 (runtime config) depends on crm S18.1 in P4. So S19.8a (T19.8.1, T19.8.2, T19.8.3 to T19.8.5) lands in P3 with the flags endpoint and the optional legacy GraphQL endpoint read from build-time variables, and S19.8b (T19.8.6) moves both endpoints into the runtime block once S19.1 lands. The orchestrator is asked to add S19.8a as a dependency of S14.12.

- T19.8.6 Move the flags endpoint and the optional legacy GraphQL endpoint from their build-time variables to the runtime block: add both to the schema, the init step and the build mode of S19.1, drop the exemption of T19.1.6, and extend the fixture assertion of T19.1.7 to them; Playwright with two configurations.

Acceptance (S19.8b):

- Given the S3 build before the switch, when the build mode has run, then every document of `out/` carries the flags endpoint and, under A1-false, the legacy GraphQL endpoint, with production values and none of the neutral defaults.
- Given a flags or legacy endpoint value in the bundle as a build-time variable, when `make lint-runtime-config` runs, then it fails.

## Story S20.2: Consumer verification of the ui-toolkit tarball

Tasks:

- T20.2.1 Signature and provenance verification of the pinned tarball in CI. Keyless
  verification needs the network, so it is a separate target outside the hermetic `make lint`
  (like `lint-contracts`) with its own workflow step; the offline digest check stays in `lint`.
- T20.2.2 Tampered-tarball Bats and Jest cases.
- T20.2.3 Write ADR W-8 as `docs/adr/0017-...` and update `docs/ui-toolkit.md`; ask the
  maintainer for the digest-refresh rule for bump pull requests.

Acceptance:

- Given a signed release, when installed, then verification passes.
- Given a tampered tarball, when installed, then it fails.

Verification: CI in website. Traces: WEB-FR-36. Depends on S20.1.

## Story S19.6: website DNS switch (human-only, website side)

Tasks:

- T19.6.1 Asset check helper (shared with crm if bootstrap provides it, OQ-2): fetch the
  CloudFront `index.html`, list `_next/static` and other hashed references, request each from
  the parallel host, exit non-zero on any non-200; also derive the expected S3 releases and their `_next/static` sets from a source outside the image that does not rely on the current bucket contents alone: add a step to the S3 deploy path that records each release's `_next/static` set at deploy time (the S3 release manifest, written by the last S3 deploys), and a one-off reconstruction for releases before that recording from the deploy history and the retained build artifacts (an explicit input), filtered by the retention window; compare that list with the image retention manifest (release entries), the image listing (chunks) and the assets served through the new path (WEB-FR-33), request those assets through the new path, and block the switch when any in-window release has no entry in the image retention manifest or any of its chunks is missing from the image listing or the served assets; fixture tests, including a chunk that the bucket no longer lists but the recorded set contains.
- T19.6.2 k6 scenario: every route in `config/routes.json` minus the recorded exemption read from
  the generator source (`/offline` probes as `/offline.html`), one request per minute (prod),
  stored under `src/test/load`. Test-zone rehearsal record: switch and revert the test apex and
  `www` records with probes at zero failures (org criterion).
- T19.6.3 Switch runbook section in `docs/deployment-runbook.md`: preconditions, TTL drop 24
  hours ahead, switch (recording the switch moment, which the next build writes into the
  manifest as the end of service of the last S3 release, T19.3.5), rollback (including the check that the additive `_next/static` upload record covers every release promoted since the switch, T19.7.3), soak; test-zone rehearsal first.
- T19.6.4 A human approves and runs the Pulumi change (bootstrap S3.11). Agents do not.

Acceptance:

- Given the approved preview, when applied, then probes show no failures.
- Given a missing hashed asset, when checked, then the switch is blocked.
- Given an S3 release inside the window (per the deploy-time S3 release manifest and the reconstruction) missing its release entry from the image retention manifest, or with any chunk missing from the image listing or the served assets, even a chunk the bucket no longer lists, when checked, then the switch is blocked; present in all three (the manifest entry, the image listing and the served assets), then its assets answer 200 through the new path.
- Given the website Rollout in test, when the test-zone apex and `www` records are switched and reverted before the prod switch, then k6 probes show zero failed requests.

Verification: asset check, k6, Pulumi preview, test-zone switch record. Traces: WEB-FR-33, 34. Depends on S19.4, S19.5, S18.6, S3.11.

## Story S19.9 (proposed): Retire the AWS delivery path, re-point guardrails

Tasks, in this order. Dependencies are per task: T19.9.1 S30.6 (D3); T19.9.2 moves to S19.3 (T19.3.8); T19.9.3 after S19.6; T19.9.6 after S11.3.

- T19.9.1 (P4 start, D3) Remove `sandbox-creating.yml`, `sandbox-deleting.yml`,
  `.github/sandbox_workflows.md`, `docs/runbooks/sandbox-cleanup.md`, the sandbox variable
  docs; in the same PR invert assertion G (no workflow may start a sandbox pipeline) with Bats; update `job-log-secrets-scan.yml` (the `sandbox` and `Trigger Sandbox Deletion` entries and the backstop file list), the `excluded_checks` entries in `config/main-ruleset.json`, the sandbox block of `tests/bats/security_workflows.bats` (replace by an absence check), and the assertion E message that points at `.github/sandbox_workflows.md`; proved by `secrets_scanning.bats`, `apply_branch_ruleset.bats` and `security_workflows.bats`; rewrite the assertion G block and move the assertion E push-trigger case of `tests/bats/prod_guardrails.bats` onto a test-only workflow fixture, so E keeps real coverage after no committed workflow assumes a role. Also update the sandbox mentions in `docs/runbooks/monitoring.md`, `CLAUDE.md` and the `ci-infrastructure-failure-diagnosis` skill (the last two are code-owner protected, so they go as a maintainer-requested change).
- T19.9.2 (moved) B2 and D2 are delivered by T19.3.8; this task only verifies they are green.
- T19.9.3 After the switch: the old deploy action is disabled in the same Pulumi change as the switch (FR-74, T19.6.4); in this repository keep `deploy.yml` unmodified but record the re-enable step in the rollback runbook; make the smoke header, cache and noindex checks blocking for the production origin; move the post-promotion `make smoke-prod` into the promote caller or the uptime
  workflow; assertions A and E stay armed.
- T19.9.4 Rewrite `docs/deployment-runbook.md`, `.github/website_deployment.md`,
  `docs/availability.md`, ADR 0001 (superseded by a new ADR), ADR 0010, README and CONTRIBUTING.
- T19.9.5 Remove `PRODUCTION_SITE_URL` and AWS variables from docs; keep the canonical default.
- T19.9.6 After a human confirms the frozen stack is destroyed (S11.3): remove the additive S3 upload step of `promote.yml` (T19.7.3); then re-point every
  reader of the function file at the generated configuration or `config/serving-policy.json`
  (`route-manifest.test.ts`, `manifest-contract.test.ts`, `tests/bats/fixtures/edge-404-shape.mjs`,
  `smoke_response_shape.bats`, `validate_build_artifact.bats`, `ci_scripts.bats`,
  `agent_docs_codeowners.bats`, `link_check_workflow.bats`, `generate-route-manifest.mjs`, `src/test/unit/a11y/routes.test.ts`, `link-check.yml`, `smoke-response-shape.sh` (warning text), `public/sw.js`, `public/robots.txt`, `tests/bats/prod_guardrails.bats` (drop the two function-file copies and the B and D cases; move the A and E cases, including the multi-violation case, to `autorelease.yml` or a test-only role-assuming workflow; re-grep first), proved by `prod_guardrails.bats` itself, the `jest.config.ts` edge coverage pin, `link-check-remaps.mjs`), with a parity step; then delete
  `deploy.yml` (and with it the `website` entries of `job-log-secrets-scan.yml`, `ci-health-alerts.yml`, `rollback-info.sh`, proved by `secrets_scanning.bats`, `ci_health_alerts.bats`, `rollback_info.bats`), `scripts/cloudfront_routing.js`, `scripts/cloudfront_security_headers.js`, their edge tests,
  assertions B and D, the CloudFront mode of the lints, `link-check-remaps` dependence on
  ROUTE_MAP (read `config/routes.json`), CODEOWNERS lines, `.qlty` and `codecov.yml` entries.

Acceptance:

- Given the repository after T19.9.6, when searched, then no CloudFront or CodePipeline reference
  remains outside ADR history.
- Given each removal PR, when `make lint` runs, then no assertion was deleted without an equal
  replacement.

Verification: `make lint`, `make test-bats`, grep. Traces: WEB-FR-18, 35. Depends on, per task: S30.6 (T19.9.1), S19.6 (T19.9.3), S11.3 (T19.9.6).

## Requirements coverage

| Requirement | Stories |
| --- | --- |
| WEB-FR-1 to 5 | S19.1 |
| WEB-FR-6, 7 | S19.2 |
| WEB-FR-8 to 15 | S19.3 |
| WEB-FR-16, 17, 19, 20 | S19.4 |
| WEB-FR-18 | S19.3 (T19.3.8), S19.4, S19.9 |
| WEB-FR-21 to 23, 28 | S19.7 |
| WEB-FR-24 to 27, 29, 32 | S19.5 |
| WEB-FR-30, 31 | S19.8a, S19.8b, S28.3-W |
| WEB-FR-10 (promotion compare-and-swap) | S19.3 (listing), S19.7 (T19.7.3) |
| WEB-FR-37 | S19.7 |
| WEB-FR-33, 34 | S19.6 |
| WEB-FR-35 | S19.9 |
| WEB-FR-36 | S20.2 |
| WEB-NFR-1 to 14 | per-task mapping in the line under the overview table |

## Proposed epic issue checklist

```text
- [ ] S28.3-W Web provider slice (P0)
- [ ] S19.1 Runtime-config seam
- [ ] S19.2 Fix *.localhost for local
- [ ] S19.3 Generate server config from one source
- [ ] S19.4 Re-point verify-edge-allowlist and lint-headers
- [ ] S19.5 Chart, apex and www routes, uptime check
- [ ] S19.6 website DNS switch (human-only)
- [ ] S19.7 Image on static-web-server, publish and promote (proposed)
- [ ] S19.8a Flag client and sign-up gate, build-time endpoint (proposed, P3, before S14.12)
- [ ] S19.8b Flags and legacy endpoints in runtime config (proposed, P4)
- [ ] S19.9 Retire the AWS delivery path, re-point guardrails (proposed)
- [ ] S20.2 Consumer verification of the ui-toolkit tarball
```
