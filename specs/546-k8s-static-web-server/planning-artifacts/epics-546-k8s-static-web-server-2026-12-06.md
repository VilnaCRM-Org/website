---
stepsCompleted:
  - step-01-validate-prerequisites
  - step-02-design-epics
  - step-03-create-stories
  - step-04-final-validation
  - step-05-parity-amendment
inputDocuments:
  - ./prd-546-k8s-static-web-server-2026-12-06.md
  - ./architecture-546-k8s-static-web-server-2026-12-06.md
  - ./brief-546-k8s-static-web-server-2026-12-06.md
  - ./research-546-k8s-static-web-server-2026-12-06.md
  - specs/issue-307-k8s-native-platform/epics.md (VilnaCRM-Org/bootstrap-infrastructure#311), epics E19 (S19.1 to S19.13) and E36
workflowType: epics-and-stories
status: Final
---

# website - epic breakdown: E19 plus the E28 and E20 slices (website#546)

Org story ids are inherited unchanged (S19.1 to S19.13, S20.2). S28.3 is owned by crm; S28.3-W is an additive website slice and S28.5 depends on org S28.3. S19.7 to S19.9 were proposed by the first version of this bundle and the org plan adopted them ("added from repo bundle website"); S19.10 to S19.13 come from the parity amendment of 2026-12-07 (same-or-better capability, org NFR-33); WEB-FR-55 and the tasks T19.5.11, T19.7.9 and T19.13.5 come from round 14 of 2026-12-08 (parity audit against website-infrastructure). Tasks are named
`T<story>.<n>`. Every task runs through make targets; every task that touches `config/`,
`scripts/`, `Makefile`, `Dockerfile` or `.github/` needs code-owner review (CODEOWNERS), and
none edits a gate to turn it green. Production source gets no comments and no inline styles
(ADR 0005).

## Overview

| Story   | Title                                                            | Phase             | Org days   | Repo estimate    | Human-only | Depends on                                                                                                                                                                                 |
| ------- | ---------------------------------------------------------------- | ----------------- | ---------- | ---------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S28.3-W | Web provider slice (website side)                                | P0                | (in S28.3) | 1                | no         | S28.1                                                                                                                                                                                      |
| S19.1   | Runtime-config seam                                              | P4                | 3          | 3                | no         | S18.1                                                                                                                                                                                      |
| S19.2   | Fix `*.localhost` for local                                      | P4                | 1          | 1                | no         | S19.1, S10.3                                                                                                                                                                               |
| S19.3   | Generate server config from one source                           | P4                | 4          | 4                | no         | S19.1                                                                                                                                                                                      |
| S19.4   | Re-point `verify-edge-allowlist` and `lint-headers`              | P4                | 2          | 2                | no         | S19.3                                                                                                                                                                                      |
| S19.7   | Image on static-web-server, publish and promote                  | P4                | 3          | 3                | no         | S19.3, S6.3, S7.11, S24.2                                                                                                                                                                  |
| S19.5   | Chart, apex and `www` routes, uptime check, previews, edge tests | P4                | 2          | 4                | no         | S19.3, S19.7, S3.10                                                                                                                                                                        |
| S19.8a  | Flag client and sign-up gate with a build-time flags endpoint    | P3, before S14.12 | 2          | 2                | no         | S9.6, S28.5                                                                                                                                                                                |
| S19.8b  | Move the flags and legacy endpoints to runtime config            | P4                | 1          | 1                | no         | S19.1, S19.8a                                                                                                                                                                              |
| S19.10  | website deployed-origin suite                                    | P4                | 5          | 5                | no         | S19.1, S36.2 (per task: T19.10.1 T19.5.1 and T19.7.7; T19.10.4 S19.3; T19.10.7 S36.4)                                                                                                      |
| S19.11  | website publish quality target                                   | P4                | 2          | 2                | no         | S19.1, S36.1 (T19.11.2 also S19.7)                                                                                                                                                         |
| S19.12  | website live header snapshot and baseline                        | P4                | 2          | 2                | no         | S19.1 (T19.12.3 also S19.3, S19.4)                                                                                                                                                         |
| S19.13  | website runbooks and availability objective                      | P4                | 1          | 1                | no         | S19.1, S36.34, S36.44 (T19.13.5 also S19.5, S19.7, S19.10 and org S8.8)                                                                                                                    |
| S20.2   | Consumer verification of the ui-toolkit tarball                  | P4                | 2          | 2                | no         | S20.1                                                                                                                                                                                      |
| S19.6   | website origin switch                                            | P4                | 1          | 2 (website side) | yes        | S19.4, S19.5, S18.6, S3.11, S36.7 to S36.12, S19.10 to S19.13, S36.44                                                                                                                      |
| S19.9   | Retire the AWS delivery path, re-point guardrails                | P5                | 3          | 3                | yes        | S30.6, S19.6, S19.3 (per task: T19.9.1 also S36.20; T19.9.3 S19.6; T19.9.6 S11.3, not a story dependency; T19.9.7 T19.6.2, T19.6.4, T19.6.5, T19.6.6, T19.9.3 and T19.9.6, all inside E19) |

Org story E19 totals 14 stories and 32 planned days (S19.1 3, S19.2 1, S19.3 4, S19.4 2, S19.5 2,
S19.6 1, S19.7 3, S19.8a 2, S19.8b 1, S19.9 3, S19.10 5, S19.11 2, S19.12 2, S19.13 1); S20.2 adds 2
in E20. The repo breakdown is 35 days for the 14 stories of E19, plus S28.3-W (1) and S20.2 (2),
38 in this bundle (32 + 2 + 1 for S19.5 and S19.6 = 35; 35 + 1 + 2 = 38). Round 14 adds three tasks (T19.5.11, T19.7.9, T19.13.5) inside the days of S19.5, S19.7 and S19.13, so the estimate is unchanged and the story owners may raise it on review. The two differences from the org plan are recorded for the org plan owners:
S19.5 grows by 2 days (previews values, the origin host route, the chart wiring of the parity
pieces and the edge-protection checks) and S19.6 by 1 (the origin outage drill, the TTFB record and the egress estimate).
NFR coverage by task: WEB-NFR-1 S19.5 (rollout asset test, T19.5.2) and S19.6 probes; 2 S19.4 parity; 3 S19.7; 4 S19.5; 5 S19.7 (T19.7.5); 6 T19.1.6; 7 S19.7 (T19.7.3); 8 and 9 T19.7.5; 10 S19.9; 11 T19.7.5; 12 every story; 13 T19.3.8; 14 S19.9 and T19.7.3 (additive upload); 15 T19.6.6; 16 T19.13.2; 17 T19.10.5; 18 T19.13.4 (the PRD parity trace completed against the implementation before the switch, with the rows that close after it listed with owner and gate), T19.9.7 (those rows closed, then the hand-off to org S0.13, P5, whose owner signature follows) and T19.13.2.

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
  `src/test/memory-leak/utils/ScenarioBuilder.js`, `src/test/load/config.json.dist` (its `Continuous-Deployment-Header-Name` header), `scripts/ci/batch_lhci_leak.sh` and docs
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
  previous releases from the image at the lineage head, the digest in `release.yaml` on `main` (ADR W-2: 14 days counted from the moment the release stopped serving pages, which for a Kubernetes release is the completion of its successor's rollout and not the promotion; never fewer than two
  releases), removing only paths that no current or retained release references, records the predecessor digest it copied from, and writes the retention manifest (release, release date, end-of-service moment and the chunk index of the release, the sorted list of the hashed `_next/static` paths it references; the pruning takes the union of the indexes of the current build and of every retained entry and deletes only expired paths outside that union, because the image listing alone cannot say which release owns a path). For the first image it copies the `_next/static` sets of the S3 releases still inside the window from the S3 release inventory of T19.3.9 (the set of each release recorded at deploy time) and, for releases before that recording, from the one-off reconstruction over the deploy history and the retained build artifacts, one manifest entry each with its chunk index; the end-of-service moment of an earlier S3 release is the completion time of its successor's `release` action (`origin_change.py`, from the pipeline history of T19.3.9; the successor is the next release that reached visitors (with staged CloudFront origins, the default, its `release` action succeeded; with staging off, its upload completed, because the upload replaces the live files), and with staged origins an execution that uploaded but failed before `release` never served and is never a successor, its end time is never a bound, and the rule moves on to the next release that reached visitors; where that time is unavailable, the end time of that successor's CodePipeline execution, which is never earlier than its `release` action; where no upper bound is known either, the release is not pruned by the time window until a bound is recorded by the reconciliation or a backfill, and the successor's deploy start time is never used), and the last S3 release is recorded open-ended until the first build after the origin switch writes the recorded switch moment as its end of service; the end of service of a Kubernetes release is the rollout completion time recorded by T19.7.3. Listing tests: the retained sets are present, each entry's chunk index names exactly the hashed paths of its release, the listing equals the allow-listed current files plus the union of the indexes (an unindexed path and an indexed path that is missing both fail),
  a set that stopped serving pages more than 14 days ago and is beyond the two most recent previous releases is absent, the second-previous release is still present even when it stopped serving pages more than 14 days ago (the two-release minimum), a release with an old release date that stopped serving pages recently is present, an expired set that shares a path with a retained (or the current) set is pruned only for its unshared paths and the shared path stays in the image, the first image holds the seeded S3 sets and they equal the in-window S3 releases and sets taken from the S3 release inventory of T19.3.9 (the deploy-time S3 release manifest and the reconstruction, a source outside the image; a missing release or chunk fails the test), and retained files obey the allow-list. The seed import is also a rebuild mode of this step, `seed from the S3 release inventory`, that copies the predecessor's retained entries as usual (including the entries of Kubernetes releases) and records the predecessor digest, so the compare-and-swap of T19.7.3 is unchanged, and then adds every in-window S3 inventory entry that is missing; the first image and the refresh after the S3 freeze (T19.6.3) both use it, and it runs only after the reconciliation of T19.3.9 has passed. Test of the refresh: release B is deployed to S3 after the first seed and recorded; the rebuild yields an image whose retention manifest holds B with its chunk index, the listing holds its chunks, a rebuild that omits B is the failing case, and a Kubernetes release entry of the predecessor survives the refresh.
- T19.3.6 Regression specs: `/en` returns the English landing and `/en/docs/api` the docs page
  (named after #333); `/secret.json`, `/.env`, `/x.map`, `/offline`, `%2E` forms return the 404 shape; `/offline.html` returns 200. The hostile table holds a POST, a PUT, a DELETE and an OPTIONS request: through the edge each expects 405 or 403 and never 200 (`Allow` asserted only on a server-generated 405; with CloudFront on and its allowed methods GET and HEAD, as today, CloudFront answers 403 before the origin, recorded and not required to be 405), at the direct server each expects 405 with an `Allow` that excludes POST, PUT, PATCH, DELETE and TRACE (OPTIONS 405 or 204) and never 200 with a body, and the observed behaviour is recorded (WEB-FR-11; Q9), and includes an encoded spelling of an allow-listed file (`/%73w.js` against `/sw.js`) and expects the 404 shape. When the Q3 fallback is not selected, the direct-server table must give the 404 shape for every row. When Q3 shows that the server decodes `/%73w.js` and the edge fallback is selected, the direct server may legitimately return `/sw.js` with 200, so the direct-server rows are recorded but not required, and the edge run must give the 404 shape. The edge run in k3d happens in every case, not only when the fallback is chosen.
- T19.3.8 Add guardrail assertions B2 (generated configuration present, deterministic, generator
  coverage pinned at 100 in `jest.config.ts`) and D2 (generated output drift and size sanity)
  beside B and D, with Bats cases (WEB-FR-18). The generated 404 document keeps the `noindex`
  robots meta and contrast of the current body (WEB-NFR-13, checked by `make test-a11y` on the
  generated page) and lives outside the served root (Q5).
- T19.3.9 S3 release inventory (merges before the first-image test of T19.3.5 runs, and as early as possible so that the record fills the retention window; it is the work that T19.6.1 held before, moved here because S19.6 comes after S19.3): add the recorder `scripts/ci/record-s3-release.mjs` with the make target `record-s3-release`, which writes one JSON object per release (release id, commit, date, the sorted `_next/static` paths of `out/`) at deploy time to a prefix outside the served bucket and outside the image (the S3 release manifest, written by the last S3 deploys). It is not part of `make build-out` (the build runs first in the buildspec, and a deploy that fails after it would leave an inventory entry for a release that never reached S3): the website-infrastructure change adds `make record-s3-release` as its own step of `aws/buildspecs/website/deploy.yml` after `deploy_content.py` has succeeded, guarded so that it runs only when `S3_RELEASE_MANIFEST_URI` is set (pull-request and local builds never write); that step, the variable, the manifest prefix and its write permission are an explicit website-infrastructure dependency of T19.3.9, as the buildspec hook is for T19.1.5, to merge in the frozen stack before this task is relied on; and a one-off reconstruction for releases before that recording from the S3 deploy history and the retained build artifacts (an explicit input), filtered by the retention window. Together they give the expected list of in-window S3 releases and their sets, which does not rely on the current bucket contents alone and which T19.3.5 (first image) and T19.6.1 (asset check) both read. Fixture tests, including a chunk that the bucket no longer lists but the recorded set contains, a release with no recorded set that the reconstruction supplies, and a deploy that fails after the build, which leaves no release in the inventory. The task also adds the reconciliation `scripts/ci/reconcile-s3-release-inventory.mjs` with the make target `reconcile-s3-release-inventory`: it lists the deploy history of the window, which is the execution history of the `ci-cd-website-prod-pipeline` CodePipeline (pipeline and action executions, the source revision being the commit) (`deploy_content.py` runs inside the `deploy` CodeBuild action of that pipeline; the GitHub workflow only starts the execution), including the releases after the recording started, and compares it with the inventory. It counts every execution in which the upload completed, even when the action failed afterwards, detected from the `deployment.json` that `deploy_content.py` writes into the DeployOutput artifact right after the file upload, or from its completion log line; overcounting is the safe direction. A deployed release with no inventory entry (for example because the recorder, which runs later in the same build phase of `aws/buildspecs/website/deploy.yml`, failed after the upload and so marked the `deploy` action Failed, or because a later release became the last recorded one) blocks: the reconciliation exits non-zero until that release has been backfilled by the reconstruction from the retained build artifacts, and a release that cannot be backfilled keeps the block. It runs before the first image is seeded (T19.3.5) and again before the final asset check (T19.6.1, T19.6.3). Fixture test: a Failed `deploy` action whose upload completed, followed by a later successful release, is detected, and passes only after the backfill. With staged CloudFront origins (`ENABLE_CLOUDFRONT_STAGING`, on by default) the upload goes to the inactive bucket and visitors get the release only after the later `release` action runs `origin_change.py`; the reconciliation still counts the upload.
- T19.3.7 Update `security-headers.json.appliedBy` and `docs/edge-routing.md`,
  `docs/security-headers.md`, `docs/cdn-cache-strategy.md` for the new owner.

Acceptance:

- Given the sources, when the generator runs, then output is byte-identical on a second run.
- Given a hand edit to the generated file, when CI runs, then it fails.
- Given the hostile URI table and no edge fallback selected, when requested from the server and through the edge, then every row is the 404 shape.
- Given the edge fallback selected because the server decodes `/%73w.js`, when the table is requested from the server, then the rows are recorded and not required; when requested through the edge (run in every case), then every row is the 404 shape.
- Given a POST, a PUT, a DELETE or an OPTIONS request, when requested through the edge, then the answer is 405 or 403 and never 200, `Allow` is asserted only on a server-generated 405, and with CloudFront on and its allowed methods GET and HEAD, as today, CloudFront answers 403 before the origin, recorded and not required to be 405; when requested from the direct server, then it is 405 with an `Allow` that excludes POST, PUT, PATCH, DELETE and TRACE (OPTIONS 405 or 204) and never 200 with a body, and the observed behaviour is recorded; the six security headers are present on every answer whose generating layer can add them (the server, the gateway response-header filter, CloudFront's response headers policy when CloudFront is on), and the row asserts status and `Allow` only where a layer cannot.
- Given an image built after a release, when listed, then it holds the hashed assets of the releases inside the retention window (counted from the end of service of each release; for a Kubernetes release, the completion of its successor's rollout).
- Given a set that stopped serving pages more than 14 days ago and lies beyond the two most recent previous releases, when the image is listed, then every path of it that no current or retained release references is absent.
- Given an S3 release whose successor's `release` action time is unavailable, when the image is pruned, then the release is kept at least 14 days past a time that is not earlier than its real end of service (the end of the pipeline execution of the next release that reached visitors), and with no such bound it is kept and not pruned by the time window until a bound is recorded; with staged origins, a successor whose execution failed before `release` (it uploaded but never served) does not end the predecessor's service, and the rule uses the next release that reached visitors; with staging off, an execution whose upload completed and that later failed does end the predecessor's service.
- Given an expired set that shares a content-hashed path (for example a font) with a retained or the current release, when the image is listed, then the shared path is still present.
- Given a release entry of the retention manifest, when the image is listed, then its chunk index names exactly the hashed paths of that release, and the listing equals the allow-listed current files plus the union of the indexes.
- Given the S3 release inventory (T19.3.9), when a release is deployed to S3, then its `_next/static` set is recorded outside the image; given a release before the recording, then the reconstruction supplies its set, and a chunk that the bucket no longer lists is still in the expected list.
- Given a pipeline execution whose upload completed but whose `deploy` action failed in the recorder step, and a later release that was recorded, when the reconciliation runs before the seed or before the switch, then it blocks until the omitted release has an inventory entry.
- Given an S3 release deployed after the first image was seeded, when the image is rebuilt by the seed import after the freeze, then its manifest holds every in-window inventory entry including that release.
- Given class 1 and class 2 paths, when requested, then the cache directives match.

Verification: generator tests, live-server spec, `make test-a11y` on the generated 404, `make generate-serving-config SERVING_CONFIG_CHECK=1`.
Traces: WEB-FR-8 to 15, 33 (inventory, T19.3.9). Depends on S19.1; T19.3.9 also depends on the website-infrastructure change named in it (outside the story graph).

## Story S19.4: Re-point `verify-edge-allowlist` and `lint-headers`

Tasks:

- T19.4.1 `verify-edge-allowlist.mjs`: add a mode reading the generated configuration and the
  image-root listing (completeness over `out/`, rewrite-target minimality); the CloudFront mode
  stays until S19.9. `validate-build-artifact.sh` runs both.
- T19.4.2 `lint-headers.mjs`: add a live mode as its own target `make lint-headers-live` (outside the container-run `lint` aggregate; runs in the image job of S19.7 and on the host with the pinned binary) that requests a running server (the image from
  S19.7 when Docker is available, otherwise the pinned server binary on the host path used by
  `EXEC_MODE=host`; the container has no Docker socket) for a page, an asset, an unknown path and HEAD, a POST that must return 405 with an `Allow` that excludes POST, PUT, PATCH, DELETE and TRACE (exact value recorded, Q9) and the six headers, an OPTIONS that must return 405 or 204 and never 200 with a body, plus a conditional GET (`If-None-Match` or `If-Modified-Since` with the validator of the first response) that must return 304, asserting the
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
- Given a POST to the running image, when linted live, then the answer is 405 with an `Allow` that excludes POST, PUT, PATCH, DELETE and TRACE (exact value recorded), never 200, and the six headers are present; given an OPTIONS, then the answer is 405 or 204 and never 200 with a body.
- Given the parity table, when reviewed, then no CloudFront case lacks a counterpart.

Verification: `make lint-headers`, `make lint-headers-live`, `make lint-prod-guardrails`, `make test-bats`, `make test-unit-edge`.
Traces: WEB-FR-16, 17, 18, 19, 20. Depends on S19.3 (live mode runs in S19.7's image job).

## Story S19.7: Image on static-web-server, publish and promote (added to the org plan from this bundle)

Tasks:

- T19.7.1 Move every base off ECR and Docker Hub in `Dockerfile`, `Apollo.Dockerfile`, `MemoryLeak.Dockerfile`, `Mockoon.Dockerfile`, `Playwright.Dockerfile` and `src/test/load/Dockerfile`; `make lint-docker-policy` shall pass for all six Dockerfiles with no exception (WEB-FR-37); update or retire `scripts/ci/ecr-mirror.sh` and amend ADR 0014. Dockerfile `production` stage: server base from an accepted registry, digest-pinned
  (Dependabot docker ecosystem covers it), non-root, read-only root, no `serve`, no `curl` unless
  the variant has it; update compose `prod` healthcheck. `make lint-docker-policy` green.
- T19.7.2 Run the test stacks on it: `make test-e2e`, `test-visual`, `test-a11y`,
  `test-memory-leak`, `load-tests`, `lighthouse-desktop`, `lighthouse-mobile`. Record before and
  after numbers; baselines stay unchanged.
- T19.7.3 Multi-arch build matrix and arm64 smoke in the publish path; `ci.yml`, `publish.yml`
  (paths-ignore the release file) and `promote.yml` calling the org reusable workflows. Promotion is a compare-and-swap (ADR W-2): the build records the predecessor digest it copied from in the provenance and the manifest; `promote.yml` reads the digest in `release.yaml` on `main` (the lineage head, never the digest that prod serves, which is older after a rollback by `service-rollback.yml`) and refuses the promotion, telling the build to re-run from the new lineage head, when it differs; promotion runs in one serialised concurrency group without cancellation. During the 14-day rollback window `promote.yml` also uploads the `_next/static` set of each promoted release additively to the frozen S3 bucket (hashed paths only, no delete, HTML untouched; R-18), as a step that fails visibly, is idempotent and writes an upload record; the step is removed with the frozen stack (T19.9.6). Workflow test with a fake registry: a promotion from the lineage head succeeds, a promotion from a stale predecessor is refused, two concurrent promotions serialise, and after a prod rollback by `service-rollback.yml` (prod serves an older digest, `main` keeps the head) a build from the lineage head is promoted and a build copied from the served older digest is refused. A rollout-watching step records the end of service of the previous release: it waits for the Argo Rollouts status of the new release to be Healthy at 100% with all old replicas gone and stores that completion time (a record the next build copies into the manifest as the previous release's end of service; never the promotion time); test with a fake rollout: no end-of-service moment while old replicas remain, the recorded moment after completion. After a rollback of prod the watcher records the end of service of the rolled-back release at the completion of the rollback rollout and resets the end of service of the restored release to the completion of the later roll-forward rollout; fake-rollout test: rollout A to B, rollback to A, roll-forward to C gives B its end of service at the completion of the rollback and A its end of service at the completion of C, and the earlier record of A at the completion of B is superseded.
- T19.7.4 Supersede `release-provenance.yml` and amend ADR 0010 once the digest is attested
  by the org workflow; keep `out/version.json`.
- T19.7.5 Observability (WEB-NFR-8): access logs as JSON on stdout verified in k3d; layout lint of `deploy/` against the strategy 4.2 tree (WEB-NFR-9). Licence record of the server and any added dependency (WEB-NFR-11); memory and CPU
  measurement under k6 (WEB-NFR-5).
- T19.7.6 `deploy/Tiltfile` fragment.
- T19.7.7 Verify images: publish the Playwright, memlab and k6 runner images (`Playwright.Dockerfile`, `MemoryLeak.Dockerfile`, `src/test/load/Dockerfile`, and the Lighthouse step built from the Playwright image with the pinned lhci CLI) as test-only digests through a second call of the org publish workflow (org open item of S36.2), pin them in `deploy/chart/values-test.yaml`, and keep `make lint-docker-policy` green for them with no exception (WEB-FR-37, WEB-FR-39). The org S19.7 text allows a maintainer exception for a test-only image; this bundle asks for none.
- T19.7.8 Rollout exposure: check that the Rollout exposes a preview or canary Service, so that a tester and the verify Job of S19.10 can reach the new build before it takes traffic (today a tester sends the `aws-cf-cd-staging` header to reach the staging distribution, WEB-P-11); record the Service name in `docs/serving.md`.
- T19.7.9 Rollback on the org path (WEB-FR-55, ADR W-16): add the thin dispatch caller `rollback.yml` of the org reusable `service-rollback.yml` (org FR-47, S8.8), runnable by a maintainer with a previous `prod/*` tag, which resets `deploy/prod`, sets `deploy/prod=failure` on the rolled-back commit and opens the `hold-prod` issue; the website writes no second path and does not write `release.yaml`, which stays untouched on `main` as the lineage head of T19.7.3. Check the 10 minute bound on the website Rollout: 100 percent of the pods must serve the older digest within one Argo sync plus the rollout, so the task records whether the org workflow skips the canary steps (for example `promote --full`, or the Rollout `rollbackWindow`, which the website chart must be able to set through the library chart values) and triggers an Argo CD refresh (OQ-13). The rollback runs no verify Job, because the older digest passed them when it was promoted. If no fast org path holds, the task records the gap, WEB-P-18 stays weaker and is listed as an accepted exception for the owner (T19.13.4). Workflow test with the fake registry of T19.7.3, a fourth case: after a prod rollback by `service-rollback.yml` a build from the lineage head is promoted and a build copied from the served older digest is refused; Bats for the dispatch inputs.

Acceptance:

- Given the image, when run with a read-only root and a non-root user, then it serves the site.
- Given the test suites, when run against it, then all pass with unchanged baselines.
- Given the publish workflow, when it runs on `main`, then a multi-arch digest is signed.
- Given a build whose recorded predecessor digest equals the digest in `release.yaml` on `main` (the lineage head), when it is promoted, then the promotion succeeds and the image holds the chunks of the predecessor.
- Given two builds copied from the same promoted predecessor, when the second is promoted after the first, then the promotion is refused as a stale predecessor and the build re-runs from the new lineage head; the promoted image never lacks chunks that a promoted release added.
- Given a promoted release during the rollback window, when the upload step ran, then its `_next/static` files exist in the frozen S3 bucket, `index.html` is unchanged and nothing was deleted; given a failed upload, then the promote job reports it and the upload record shows the gap.
- Given a prod rollback by `service-rollback.yml`, when the next build is promoted, then it copies from the lineage head, a build copied from the served older digest is refused, and `release.yaml` on `main` was not changed by the rollback.
- Given a rollback of prod followed by a roll-forward, when the rollout watcher has run, then the end of service of the rolled-back release is the completion of the rollback rollout and the end of service of the restored release is the completion of the roll-forward rollout.

Verification: container test, full suites, render fixture with `cosign verify` in CI, the fake-registry workflow test of T19.7.3 (current, stale-predecessor and concurrent promotions) and its rollback case (T19.7.9).
Traces: WEB-FR-10 (promotion control), 21 to 23, 28, 37, 39 (images), 55 (rollback on the org path, T19.7.9), org FR-47, WEB-NFR-14 (additive upload). Depends on S19.3, S6.3, S7.11, S24.2 (org).

## Story S19.5: Chart, apex and `www` routes, uptime check, previews and edge tests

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
- T19.5.7 Previews: `deploy/chart/values-preview.yaml` (one replica, test runtime configuration, the noindex header rule of T19.5.3, no secrets, a host `pr-<n>` under the test domain, A-6); helm-unittest render with the preview values; the contract with the S36.20 generator, proposed to the org because ADR-28 and S36.20 set 72 hours and a cap of 3 shared by crm and website (readiness open item 11), namely 7 days from the last push with the timer reset on every push, recreated on the next push after expiry, a configured cap with a first-in-first-out queue as the overflow, comment with the URL and the content check result of T19.10.4, is written in `docs/serving.md` and proven in the S36.20 test-cluster run (WEB-FR-44).
- T19.5.8 Hosts: HTTPRoutes for apex and `www` with identical content and no redirect (WEB-FR-50), and a route for the origin host name the CloudFront distribution sends (WEB-FR-46a, the name comes from S36.12; until it exists the parallel host is used); render test that all routes point at an existing Service; the canonical link, `public/sitemap.xml` and `public/robots.txt` still name the apex (existing SEO specs).
- T19.5.9 Chart wiring of the parity pieces (needs T19.10.1, which owns the `verify:` block; this task only consumes it): the Rollout analysis that runs the verify Job of S19.10 with the edge request metric and the probe fallback of S36.6 (WEB-FR-43), the Argo CD notification subscriptions for the website Slack channel (WEB-FR-51), the dashboard switch of S36.19 and the alert rules with runbook links from `docs/runbooks/monitoring.md` (WEB-FR-53; including the Argo CD OutOfSync or Degraded alert, the admission-denial alert for unsigned images and the IP-reputation list age alert, with the successor of every old alarm as listed in architecture section 4), and the access-log fields (host, status, path, user agent, trace id) with an archive count check against S36.15 (WEB-FR-52); helm-unittest for each switch.
- T19.5.10 Edge protection checks on the test hosts (WEB-FR-47, 48): `config/waf-false-positives.json` (routes of `config/routes.json`, allow-listed asset classes, `/sw.js`, `/swagger-schema.json`, `/.well-known/security.txt`, the user agents of the verify suites) read by `scripts/ci/check-edge-protection.sh`, which also asserts the port 80 redirect, an injection probe answered 403, a POST, a PUT, a PATCH, a DELETE, a TRACE and an OPTIONS request each answered 405 or 403 and never 200 (`Allow` asserted only on a 405 that the server generates, with the observed value recorded; the six headers on those answers where the generating layer can add them: the gateway response-header filter, or CloudFront's response headers policy when CloudFront is on; where CloudFront itself answers 403 for a method outside its allowed methods, as today, that answer is recorded and not required to be 405), a TLS 1.1 handshake refused, HTTP/2 negotiated and, with the k6 smoke and average profiles, no 429 under 10000 requests in 5 minutes, a 429 for one address above 10000 requests in 5 minutes a 403 with a block log line for a request from a blocked country (the GeoIP test fixture address) and a 403 with a block log line for a request from a listed test address of the IP-reputation feed (WEB-FR-47; the fixture address is on the list by test configuration, and a failed refresh must keep the last good list) and no block for a request from the verify or k6 runner inside the cluster (the loaded feed has its private, CGNAT and loopback ranges removed and the block applies only to the resolved client address of WEB-FR-46 (d)), all on the website host and run on the test zone only; Bats for the script. The script also checks that the rendered edge configuration of the website hosts holds the explicit method rule (every method routed to the server, which answers 405, and the Core Rule Set method rule with `tx.allowed_methods=GET HEAD` denying OPTIONS; no HTTPRoute method match, because an unmatched method gets 404), because the Core Rule Set default `GET HEAD POST OPTIONS` is not relied on; the rule is a raised S36.7 item. The script runs in detection and blocking mode in the 7-day tuning window of S36.7.
- T19.5.11 Preview cap measurement (WEB-FR-44): from the pull-request history of this repository over the last 90 days (same-repository head branches only, pull requests that change the site), sample every hour the number of pull requests that had a push in the trailing 7 days (the preview lifetime; a pull request that is merely open and idle is not counted), record the peak and the 95th percentile in `docs/serving.md`, and propose the 95th percentile as the cap to the S36.20 generator (the generator's value, its 72 hours and its cap of 3 shared by crm and website belong to the org, readiness open item 11; this task sets nothing there), check the memory of that many previews (about 0.06 GB per website slot, one replica of the 0.12 GB of WEB-NFR-5, ADR W-11) against the node budget with the other test workloads (WEB-NFR-17), and keep the first-in-first-out queue as the overflow. A cap above 3 needs the org plan owners to confirm the node budget.

Acceptance:

- Given the chart, when rendered, then it passes admission fixtures.
- Given the uptime check failing, when it runs, then an alert issue is raised.
- Given a page of the previous release and a rollout to a new release, when its hashed assets are requested from any replica, then each returns 200 from the Service and from every pod directly.
- Given a pull request that changes the site, when its image is published, then a preview host answers with `X-Robots-Tag: noindex` and the comment carries the URL and the content check result; a pull request over the cap waits in the queue, a push resets the 7-day timer and a push after expiry recreates the preview.
- Given the apex, `www` and the origin host name, when requested, then each answers the same content and no host redirects.
- Given the test hosts, when the edge checks run, then the port 80 redirect, the 403 on an injection probe, the TLS floor and the false-positive set all pass, one address above 10000 requests in 5 minutes gets 429, a blocked country gets 403 with a block log line, a listed test address of the IP-reputation feed gets 403 with a block log line, an in-cluster request is not blocked by the feed, and a POST gets 405 or 403 and never 200.
- Given the chart rendered with its verify, analysis, Slack and dashboard switches (T19.5.9), when helm-unittest runs, then each switch renders its object and a chart without a `verify:` block fails to render.
- Given a day of website edge and WAF log lines, when the archive count check runs against S36.15, then the objects equal the lines and a one-year-old line is found by the runbook.
- Given a failed verify gate of the website, when the Slack receiver test with a stub runs (S36.17), then the message names the commit author and the report link and the GitHub issue exists even when the stub fails.
- Given the website chart, when rendered, then one dashboard object exists and its queries name existing series (S36.19).
- Given a canary with no real requests, when the analysis runs (S36.6), then the probe set supplies the signal, failing probes abort, and no data at all aborts.

Verification: helm-unittest, render fixtures, k3d install, Bats, `scripts/ci/check-edge-protection.sh`. Traces: WEB-FR-24 to 27, 29, 32, 43, 44, 46 (a), 47, 48, 50 to 53. Depends on S19.3, S3.10, S19.7 (T19.5.9 also T19.10.1, S36.6, S36.17, S36.19). Task-level order: T19.5.1, then T19.10.1, then T19.5.9; the two stories reference each other only through these tasks, so there is no cycle.

## Stories S19.8a and S19.8b: OpenFeature web seam and caller-side ladder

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
Scheduling decision: the org rehearses the ladder (S14.12, P3) before P4, and S19.1 (runtime config) depends on crm S18.1 in P4. So S19.8a (T19.8.1, T19.8.2, T19.8.3 to T19.8.5) lands in P3 with the flags endpoint and the optional legacy GraphQL endpoint read from build-time variables, and S19.8b (T19.8.6) moves both endpoints into the runtime block once S19.1 lands. The org plan owners are asked to add S19.8a as a dependency of S14.12.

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

## Story S19.6: website origin switch (human-only, website side)

As a product owner I want the website switched on the crm pattern, so that the second live site
moves safely: in VilnaCRM prod the aliases of apex and `www` move to the CloudFront distribution
whose origin is the cluster edge (S36.12), with the asset check, the parallel host, the old
distribution as rollback and the 14-day frozen stack; where CloudFront is off the switch is the DNS
change.

Tasks:

- T19.6.1 Asset check helper (shared with crm if bootstrap provides it, OQ-2): fetch the
  CloudFront `index.html`, list `_next/static` and other hashed references, request each from
  the parallel host (and, in prod, through the test-zone distribution), exit non-zero on any non-200; also read the expected S3 releases and their `_next/static` sets from the S3 release inventory of T19.3.9 (a source outside the image that does not rely on the current bucket contents alone, built in S19.3 so that the first image can be seeded); compare that list with the image retention manifest (release entries, each with its chunk index), the image listing (the combined chunk set) and the assets served through the new path (WEB-FR-33), request those assets through the new path, and block the switch when any in-window release has no entry in the image retention manifest or any chunk of its recorded set is missing from the chunk index of its entry, the image listing or the served assets; the helper also runs the reconciliation of T19.3.9 and blocks the switch when a deployed release has no inventory entry; fixture tests, including a chunk that the bucket no longer lists but the recorded set contains, a Failed `deploy` action whose upload completed followed by a later successful release, and a final check run against the image from before the refresh (blocked) and against the refreshed image (passes).
- T19.6.2 k6 scenario: every route in `config/routes.json` minus the recorded exemption read from
  the generator source (`/offline` probes as `/offline.html`), one request per minute (prod),
  stored under `src/test/load`; each probe also runs the content marker of T19.10.4 (WEB-FR-34, WEB-FR-41), on apex and `www`. Test-zone rehearsal record: switch and revert the test apex and
  `www` records (or, with `cloudfront.enabled`, the test-zone alias move of S36.12) with probes at zero failures (org criterion).
- T19.6.3 Switch runbook section in `docs/deployment-runbook.md`: preconditions (the parity stories S36.7 to S36.12, S19.10 to S19.13 and S36.44 merged or signed, and the log-delivery record of R-24 and WEB-FR-52, listed as a checklist that the code owner signs), TTL drop 24
  hours ahead, freeze of the S3 trigger (the old deploy action still pushes an S3 release on every merge to `main`, so an asset check can go stale before the alias move: a human disables the `website` workflow, `deploy.yml`, in the repository Actions settings, waits until no run of it is queued or in flight and the CodePipeline `ci-cd-website-prod-pipeline` has no running or queued execution, and confirms that the S3 release manifest of T19.3.9 names the last S3 release and that the CloudFront `index.html` belongs to it; then the reconciliation of T19.3.9 runs against the deploy history, and the image is rebuilt by the seed import of T19.3.5 so that it keeps the predecessor's retained entries and holds every in-window S3 inventory entry (the first image was seeded before the freeze and later images copy only the predecessor's entries, so a release deployed in between is missing from them), and promoted through the normal path; only then the final asset check runs, and its record names that last S3 release; no S3 release reaches visitors from the final check to the alias move, and if the workflow ran again or an S3 deploy completed after the check, the check is repeated before the alias move; merges to `main` during the freeze reach the new path only through `promote.yml`), switch (in prod the alias move of S36.12, otherwise the DNS change; recording the switch moment, which the next build writes into the
  manifest as the end of service of the last S3 release, T19.3.5), rollback (in prod the alias goes back to the old distribution, which stays unchanged and serves the last pre-switch build; including the check that the additive `_next/static` upload record covers every release promoted since the switch, T19.7.3, and the re-enable of the old deploy action, which fails at `Configure AWS Credentials` since 2026-09-22 until the trust policy of the pipeline trigger role accepts the `production` environment (issue #494), so the runbook records whether that fix is merged in website-infrastructure before the switch and, if it is not, that a rollback serves the last S3 release only), soak; test-zone rehearsal first.
- T19.6.4 A human approves and runs the Pulumi change (bootstrap S3.11 and S36.12). Agents do not.
- T19.6.5 Origin outage and release drill on the test-zone distribution (WEB-FR-46): stop the origin, request a page inside the stale-if-error window and expect the cached page; request one outside the window or never cached and record the answer; publish a new release and expect the new HTML at the distribution without an invalidation; record whether `must-revalidate` on class 2 stops the stale answer (OQ-10) and the chosen allowance; record TTFB from three regions before and after for the latency budget (WEB-P-23); check that the client address header reaches the edge (R-19) by a rate limit test through the distribution; record live check 5 of the research (Shield Standard reliance): the Shield subscription state read by a maintainer (`aws shield get-subscription-state`), whether any runbook or alarm of today relies on Shield, and whether the origin answers on its node address directly once CloudFront is on.
- T19.6.6 Egress estimate (WEB-NFR-15): export the CloudFront access logs of the last twelve months before they expire (a human with read access), compute monthly page views and cache share, multiply by the Lighthouse transfer size per route, and record the estimate as the website line of the cost ledger of S36.40 with the headroom under the always-free allowance; state what could not be measured.

Acceptance:

- Given the approved preview, when applied, then probes show no failures.
- Given a missing hashed asset, when checked, then the switch is blocked.
- Given an S3 release inside the window (per the deploy-time S3 release manifest and the reconstruction) missing its release entry from the image retention manifest, or with any chunk missing from the image listing or the served assets, even a chunk the bucket no longer lists, when checked, then the switch is blocked; present in all three (the manifest entry, the image listing and the served assets), then its assets answer 200 through the new path.
- Given an S3 release deployed after the first image was seeded, when the switch is attempted, then the S3 seed was refreshed after the freeze and the reconciliation passed before the final asset check; with an unrefreshed image or a deployed release without an inventory entry the switch is blocked.
- Given the final asset check has passed, when an S3 deploy has completed after it or the S3 trigger is not paused, then the alias move is refused until the check is repeated against the last S3 release.
- Given the website Rollout in test, when the test-zone apex and `www` records are switched and reverted before the prod switch, then k6 probes show zero failed requests.
- Given the switch has run, when the rollback is needed, then the CloudFront routing and header functions and `deploy.yml` are still on `main` and the reverse change works (they stay until S11.3).
- Given any of the stories S36.7 to S36.12, S19.10 to S19.13 or S36.44 is not merged or signed, when the switch is attempted, then it is blocked.
- Given the CloudFront access logs (R-24), when the switch is attempted, then it is blocked unless the runbook checklist holds either the log-delivery decision with its retention evidence (a delivery target for the standard logs with 365 days of retention, shown by the bucket configuration or a first delivered object) or the owner's signed acceptance of the loss of the 365-day record of requests served from the CloudFront cache, once the org plan owners add it to the accepted exceptions of the org parity matrix (today limited to P-D7, ADR-33; OQ-8).
- Given the test-zone distribution, when time to first byte is measured from three regions before and after the switch, then the numbers are recorded against a stated latency budget (T19.6.5).
- Given the egress inputs, when the estimate is written, then the cost ledger line of S36.40 holds the website figure and names every input that could not be measured (T19.6.6).
- Given the origin is stopped, when a cached page inside the stale window is requested through the test-zone distribution, then the cached page is served, and a new release is visible without an invalidation.
- Given live check 5, when the drill record is read, then it holds the Shield subscription state, whether anything of today relies on Shield, and whether the origin answers on its node address directly.

Verification: asset check, k6, Pulumi preview, test-zone switch record, origin outage drill record. Traces: WEB-FR-33, 34, 41, 45, 46, 52, WEB-NFR-15. Depends on S19.4, S19.5, S18.6, S3.11, S36.7, S36.8, S36.9, S36.10, S36.11, S36.12, S19.10, S19.11, S19.12, S19.13, S36.44.

## Story S19.9: Retire the AWS delivery path, re-point guardrails (added to the org plan from this bundle)

Phase P5, human-only (a human confirms that the frozen stack is destroyed before T19.9.6). Tasks, in this order. Dependencies are per task: T19.9.1 S30.6 and S36.20 (the org story list names only S30.6; D3 is now (b), so the sandboxes may go only after a preview has run end to end); T19.9.2 moves to S19.3 (T19.3.8); T19.9.3 after S19.6; T19.9.6 after S11.3 (deliberately not a story dependency, to keep E19 and E11 acyclic; E11 checks it).

- T19.9.1 (the only task of this P5 story that may start in P4, and only after a preview of S36.20 has run end to end) Remove `sandbox-creating.yml`, `sandbox-deleting.yml`,
  `.github/sandbox_workflows.md`, `docs/runbooks/sandbox-cleanup.md`, the sandbox variable
  docs; in the same PR invert assertion G (no workflow may start a sandbox pipeline) with Bats; update `job-log-secrets-scan.yml` (the `sandbox` and `Trigger Sandbox Deletion` entries and the backstop file list), the `excluded_checks` entries in `config/main-ruleset.json`, the sandbox block of `tests/bats/security_workflows.bats` (replace by an absence check), and the assertion E message that points at `.github/sandbox_workflows.md`; proved by `secrets_scanning.bats`, `apply_branch_ruleset.bats` and `security_workflows.bats`; rewrite the assertion G block and move the assertion E push-trigger case of `tests/bats/prod_guardrails.bats` onto a test-only workflow fixture, so E keeps real coverage after no committed workflow assumes a role. Also update the sandbox mentions in `docs/runbooks/monitoring.md`, `CLAUDE.md` and the `ci-infrastructure-failure-diagnosis` skill (the last two are code-owner protected, so they go as a maintainer-requested change).
- T19.9.2 (moved) B2 and D2 are delivered by T19.3.8; this task only verifies they are green.
- T19.9.3 After the switch: the old deploy action is disabled in the same Pulumi change as the switch (FR-74, T19.6.4); in this repository keep `deploy.yml` unmodified but record the re-enable step in the rollback runbook; make the smoke header, cache and noindex checks blocking for the production origin; move the post-promotion `make smoke-prod` into the prod smoke Job of S19.10 (T19.10.7) and the uptime
  workflow; assertions A and E stay armed.
- T19.9.4 Rewrite what S19.13 does not already replace: `docs/deployment-runbook.md`, `.github/website_deployment.md`,
  ADR 0001 (superseded by a new ADR), ADR 0010, README and CONTRIBUTING (`docs/availability.md`,
  `docs/runbooks/incident-response.md` and `monitoring.md` are written in S19.13).
- T19.9.5 Remove `PRODUCTION_SITE_URL` and AWS variables from docs; keep the canonical default.
- T19.9.6 After a human confirms the frozen stack is destroyed (S11.3): remove the additive S3 upload step of `promote.yml` (T19.7.3); then re-point every
  reader of the function file at the generated configuration or `config/serving-policy.json`
  (`route-manifest.test.ts`, `manifest-contract.test.ts`, `tests/bats/fixtures/edge-404-shape.mjs`,
  `smoke_response_shape.bats`, `validate_build_artifact.bats`, `ci_scripts.bats`,
  `agent_docs_codeowners.bats`, `link_check_workflow.bats`, `generate-route-manifest.mjs`, `src/test/unit/a11y/routes.test.ts`, `link-check.yml`, `smoke-response-shape.sh` (warning text), `public/sw.js`, `public/robots.txt`, `tests/bats/prod_guardrails.bats` (drop the two function-file copies and the B and D cases; move the A and E cases, including the multi-violation case, to `autorelease.yml` or a test-only role-assuming workflow; re-grep first), proved by `prod_guardrails.bats` itself, the `jest.config.ts` edge coverage pin, `link-check-remaps.mjs`), with a parity step; then delete the three batch scripts that the old CodeBuild batches source from this repository
  (`scripts/ci/batch_unit_mutation_lint.sh`, `batch_lhci_leak.sh`, `batch_pw_load.sh`; the buildspecs
  of the frozen stack call them, so a rollback needs them until the stack is destroyed, and `make
build-out` stays for the same reason), then delete
  `deploy.yml` (and with it the `website` entries of `job-log-secrets-scan.yml`, `ci-health-alerts.yml`, `rollback-info.sh`, proved by `secrets_scanning.bats`, `ci_health_alerts.bats`, `rollback_info.bats`), `scripts/cloudfront_routing.js`, `scripts/cloudfront_security_headers.js`, their edge tests,
  assertions B and D, the CloudFront mode of the lints, `link-check-remaps` dependence on
  ROUTE_MAP (read `config/routes.json`), CODEOWNERS lines, `.qlty` and `codecov.yml` entries.
- T19.9.7 Close the rows of the parity trace that T19.13.4 recorded as open work after the switch (after T19.6.2, T19.6.4, T19.6.5, T19.6.6, T19.9.3 and T19.9.6 have merged; all are inside E19, so this task adds no dependency on org S0.13): WEB-P-44 and 45 (T19.6.2), WEB-P-21, 23 and 24 (T19.6.4, T19.6.5), WEB-P-16 (T19.6.5), WEB-P-56 (T19.6.6), WEB-P-15 (T19.9.3) and WEB-P-55, 59, 60 (T19.9.6, the frozen stack destroyed by S11.3), plus any row that T19.13.4 added to that list. Re-run the trace check; each of these rows now names its merged task and its evidence, and a row that is still open keeps this task open. Only then hand the complete trace to org S0.13 as input to T0.13.2: every row closed, and the P-D7 exception rows (WEB-P-48 and WEB-P-46) with their verification steps as the only exceptions, plus, only on the log-loss path of WEB-FR-52 and only once the org parity matrix has admitted it, the logging row (WEB-P-28 and 39). The owner signature is collected later by org T0.13.3 (P5), outside this repository.

Acceptance:

- Given the repository after T19.9.6, when searched, then no CloudFront or CodePipeline reference
  remains outside ADR history.
- Given each removal PR, when `make lint` runs, then no assertion was deleted without an equal
  replacement.
- Given the sandbox workflows are removed, when the guardrail suite runs, then assertion G is inverted in the same pull request, and a preview of S36.20 has run end to end before the removal.
- Given the rows that the parity trace recorded as open work after the switch, when T19.9.7 completes, then each of them names its merged task and evidence, and the hand-off to org S0.13 happens after that and not before, with no row closed only by an accepted exception except the P-D7 rows and, on the log-loss path after the org parity matrix has admitted it, the logging row (WEB-P-28 and 39).
- Given the origin switch of S19.6 has happened, when the old deploy action is disabled, then `cloudfront_routing.js`, `cloudfront_security_headers.js`, `deploy.yml` and the batch scripts stay on `main` until S11.3 destroys the frozen stack, and the rollback runbook records the re-enable step.

Verification: `make lint`, `make test-bats`, grep, trace check. Traces: WEB-FR-18, 35, WEB-NFR-18. Depends on S30.6, S19.6, S19.3 (org); per task: S36.20 (T19.9.1), S19.6 (T19.9.3), S11.3 (T19.9.6), T19.6.2, T19.6.4, T19.6.5, T19.6.6, T19.9.3 and T19.9.6 (T19.9.7).

## Story S19.10: website deployed-origin suite

As a frontend developer I want Playwright e2e and visual, Lighthouse desktop and mobile, memlab, a
k6 smoke and the content check (language and route markers) run against the deployed test origin as
the verify Job, so that the old release-path tests run on the real origin and a red one stops the
release. Evidence of today: `scripts/ci/batch_lhci_leak.sh`, `batch_pw_load.sh` and
`route_healthcheck.py` (research section 2 and 11). The verify Job is not the only binding lane: the strict required-checks lane of the pull request (`config/main-ruleset.json`, `strict_required_status_checks_policy`) stays binding for what the Job leaves out (WEB-FR-39).

Tasks:

- T19.10.1 Package the suites: a `verify:` block in `deploy/chart/values.yaml` that the thin
  template `deploy/chart/templates/verify-job.yaml` renders (via the library chart of S36.2) into
  one Job with ordered steps and a deadline per step: `e2e` and `visual` (Playwright image), `lighthouse-desktop` and
  `lighthouse-mobile` (the Lighthouse step image of T19.7.7 with `lighthouserc.desktop.js` and
  `lighthouserc.mobile.js`), `memlab` (`MemoryLeak.Dockerfile`), `k6-smoke` (the `smoke` profile of
  `src/test/load/config.json.dist`) and `content-check`; browser steps run one at a time. helm-unittest for the render and for the fail-closed rule (no `verify:` block, no promotion).
- T19.10.2 Point the suites at the deployed origin by environment variables, keeping the
  pull-request defaults: the base URL of `playwright.config.ts` (`NEXT_PUBLIC_API_BASE_URL`,
  default `http://prod:3001`), the URL list of `lighthouserc.shared.js`, `protocol`, `host` and `port` of
  `src/test/load/config.json.dist`, and the memlab base URL in `docker-compose.memory-leak.yml` and
  `src/test/memory-leak/utils/ScenarioBuilder.js`. Tag the specs that run on the deployed origin
  `@deployed`; specs that need the Apollo or Mockoon mocks (OQ-6) stay in the pull-request checks
  and no spec is removed from them. Visual baselines are unchanged because the image is the same.
- T19.10.3 Publish the reports: the Playwright report, `.lighthouseci` reports, the memlab results
  (`src/test/memory-leak/results`) and the k6 summary (`src/test/load/results`) go to an emptyDir and
  are uploaded and linked by the org status step (T36.2.3).
- T19.10.4 The content check `scripts/ci/check-deployed-content.mjs` (make target
  `check-deployed-content`): expected `(path, lang, page)` derived from `config/routes.json` minus the recorded exemption `/offline` (read from the generator source, as in T19.6.2; `/offline` returns the 404 shape under WEB-FR-9 and is never required to return 200, so the check requests `/offline.html` in its place) and the
  locale configuration (today `/` is `uk`, `/en` and `/en/` are `en`), requires status 200, `<html lang>`,
  `__NEXT_DATA__.page` and a runtime block that is not the neutral default; parity table with `route_healthcheck.py` in
  `docs/serving.md`; Jest to the per-file floor and Bats fixtures: a missing marker, a route served as the root fallback, neutral defaults, a 500, and the exempt `/offline` (never requested for 200; `/offline.html` is).
- T19.10.5 Seeded failures and measurement: a fixture that fails each of e2e, visual, Lighthouse
  desktop, Lighthouse mobile, memlab, k6 and the content check on its own and turns `deploy/verify`
  red (k3d run with the org fixture of S36.2); a missed deadline is red; record the duration and peak
  memory of every step and of the whole Job (WEB-NFR-17) with the configured cap of previews running; memlab keeps
  its Chrome launch retry at one with the retry recorded (the old CodeBuild skip is the reason, research section 2).
- T19.10.6 Nightly profile for S36.5: a `verify.nightly` values profile (Playwright e2e and visual, accessibility route scans, Lighthouse, memlab, k6 average through the edge, k6 stress and spike against the in-cluster Service because they exceed the per-IP edge limit); the schedule and the issue are T36.5.1 to T36.5.3.
- T19.10.7 Prod smoke Job: the read-only Job of S36.4 runs `make smoke-prod` (branded 404, homepage, `/swagger`, header and cache checks, blocking after T19.9.3) and the content check against the public host after each prod sync, and posts the commit status. It is wired as an analysis step of the prod canary (the Job provider of the Rollout analysis, S36.4), so a red result aborts the canary and the previous digest keeps serving (ADR-32 layer 3); a Bats case proves that the Job image carries no write path (`smoke-response-shape.sh` issues only GET and HEAD).

Acceptance:

- Given a release whose route marker is missing, when the verify Job runs, then `deploy/verify` is failure.
- Given a seeded failure in each of e2e, visual, Lighthouse, memlab and k6, when the verify Job runs, then each one makes `deploy/verify` failure on its own.
- Given a verify step that misses its deadline, when the deadline passes, then `deploy/verify` is failure and never success.
- Given a run, when it ends, then the reports are linked in the status.
- Given a prod sync, when the smoke Job ends, then its result is a commit status, and a write call from it is rejected.
- Given a red smoke Job after a prod sync, when it ends, then the Rollout aborts and the previous digest serves.
- Given a red nightly run, when it ends, then one issue with the report link exists and the next red night updates it.

Verification: verify Job run with seeded failures; Jest, Bats and helm-unittest. Traces: WEB-FR-39 to 42, WEB-NFR-17; org FR-81, FR-91. Depends on S19.1, S36.2 (org); per task T19.10.1 T19.5.1 (the chart skeleton; T19.10.1 owns the `verify:` block and its template) and T19.7.7, T19.10.4 S19.3, T19.10.7 S36.4.

## Story S19.11: website publish quality target

As a frontend developer I want unit, mutation and lint checks as the website quality target, so
that publish runs them on the exact commit and no failing commit is released.

Tasks:

- T19.11.1 Add the make target `ci-quality` (the three checks of `scripts/ci/batch_unit_mutation_lint.sh`: `ci-lint`, `ci-test` for unit client and server and integration, and `ci-mutation`), with a Bats row for the new target (make-target maintenance). It is not `make ci`: the prod-side half of `make ci` runs in the verify Job instead. Choose the mutation scope (OQ-11) from the measured duration.
- T19.11.2 Declare it in `.github/workflows/publish.yml` (`quality_target: ci-quality`, S19.7 T19.7.3) and list the checks in the help text of the target and in `docs/runbooks/release.md` (S19.13).
- T19.11.3 Test the failure with the org fixtures of S36.1: a merged commit with a failing unit test builds, signs and pushes no image and `deploy/ci` is red; a missing declaration fails and names the key.

Acceptance:

- Given a failing unit test on a merged commit, when publish runs, then no image is released.
- Given the declaration, when read, then the checks are listed.
- Given a clean checkout, when the target runs, then lint, unit, integration and mutation all run and their list matches the old first batch.

Verification: workflow run; Bats. Traces: WEB-FR-38; org FR-81, FR-91. Depends on S19.1, S36.1 (org); T19.11.2 also S19.7.

## Story S19.12: website live header snapshot and baseline

As a security engineer I want a snapshot of the headers the live site sends today, compared with the
baseline (CSP, COOP, COEP, CORP, referrer policy), so that no header is dropped and the sign-up
call to the API host still works.

Tasks:

- T19.12.1 Take the snapshot: `curl -sI` and `curl -s -D -` of `/`, `/en`, a missing path, one `/_next/static/` asset and `/sw.js` on the apex and on `www`, GET and HEAD; `dig` for A and AAAA of both hosts; and, by a maintainer with read-only AWS access (an agent holds none), `aws cloudfront get-distribution-config` and the response headers policy; also, by the same maintainer before the origin switch, the WAF web ACL JSON (`aws wafv2 get-web-acl`), the logging block of the distribution config, and the state history of the canary alarm (`aws cloudwatch describe-alarm-history`), which settle the live checks 1 to 3 of the research (section 11); for live check 4 (origin failover), `aws cloudfront get-distribution-config` for the origin group and its failover status codes, `aws s3api get-bucket-replication` and the replication metrics of the website bucket, a comparison of the newest objects of the replica with the primary, and, where a test stack of the old platform exists, an exercise by a human that denies the primary bucket and records whether the replica answers. Also read `aws/scripts/sh/create_env.sh` of `website-infrastructure`, which exports `NEXT_PUBLIC_GRAPHQL_API_URL` as the site's own host (`https://$WEBSITE_URL/api/graphql`), against the API host in the live bundle and in `.env.production`: whether it overrides the production value at build is unverified (research 11.6) and may change what the CSP `connect-src` must allow. Store them in `docs/header-snapshot-2026-12.md` with the date.
- T19.12.2 Compare with `config/security-headers.json` and the Terraform policy (`modules/aws/cloudfront/headers.tf`): list every difference, including `Cache-Control` set by the policy on all responses (WEB-P-22), X-XSS-Protection, the HSTS value and the absence or presence of an AAAA record.
- T19.12.3 Record a decision per difference in `docs/security-headers.md`; add the kept headers to `config/security-headers.json`, the generator of S19.3 and the `lint-headers` baseline (tighten-only, code owner), and the live expectations of `lint-headers-live`; add `src/test/e2e/csp-signup.spec.ts`, which fails on a CSP violation for the API host and the analytics script during the sign-up journey; decide COEP and CORP values against the cross-origin resources the page loads.

Acceptance:

- Given the live snapshot, when compared with the served headers, then every difference is listed and decided.
- Given a CSP that blocks the call to the API host, when the Playwright sign-up test runs, then it fails.
- Given a live header dropped without a recorded reason, when the diff is reviewed, then the review fails.
- Given the DNS answers, when read, then the presence or absence of AAAA is recorded.
- Given the origin switch of S19.6, when it is attempted, then `docs/header-snapshot-2026-12.md` holds the dated results of the live checks 1 to 4 (headers and policy, WAF and logging setting, canary alarm state, origin group failover); a missing result blocks the switch.

Verification: snapshot diff; Playwright run; `make lint-headers`. Traces: WEB-FR-49; org FR-91. Depends on S19.1 (org); T19.12.3 also S19.3, S19.4.

## Story S19.13: website runbooks and availability objective

As an SRE I want release and rollback runbooks and a stated availability target for the site, so
that the new path is documented and measured.

Tasks:

- T19.13.1 Write the runbooks: new `docs/runbooks/release.md` (promote, hold, rollback including the re-enable of the old deploy action, the rollback of WEB-FR-55 by `service-rollback.yml` with its dispatch, its 10 minute bound, the `hold-prod` issue and `deploy/prod=failure` that follow it, the roll-forward and the chunk 404 residual R-16, the quality target list), verify failure triage, preview use, WAF false positive handling and the origin switch with its rollback; rewrite `docs/runbooks/incident-response.md` and `docs/runbooks/monitoring.md` (the alarm table that names each old alarm of `static_alarms.tf`, `anomaly_detection_alarms.tf`, the S3 stack (`cloudwatch.tf`, `sns.tf`) and the canary next to its rule, following the successor table of architecture section 4, the Slack channel, the dashboards, flood and traffic-drop alerts, WEB-FR-53) and the index `docs/runbooks/README.md`.
- T19.13.2 State the target in `docs/availability.md` (A-8: 99.5 percent a month, owner may change it), report the monthly figure from the probes with a documented query, correct the statement that there is no failover and the statement that one S3 origin holds one export (the Terraform has an origin group with a `eu-west-1` replica and blue and green buckets that the release swaps), and write the website rows of the S36.44 record: RTO, RPO, the loss of the replica failover, the stale-if-error window, GHCR image retention, each beside today's value (WEB-NFR-16).
- T19.13.3 Drill on test: follow each runbook from a clean state and record every undocumented step until none remains.
- T19.13.4 Complete the parity trace of the PRD (WEB-P-1 to WEB-P-61, WEB-NFR-18) against the implementation as it stands before the switch, in three classes. (a) Closed: for each row name the merged story, task or test that closes it (better or parity). (b) Open work after the switch: S19.13 finishes before S19.6 starts, so a row whose closing task is in S19.6 or S19.9 cannot be closed by merged work at that point; it is recorded with a named owner task and a completion gate. All 61 rows were checked against the closing story or task of each, and class (b) holds these 11 rows: WEB-P-15 (post-deploy smoke) by T19.9.3, gate the prod smoke Job blocking and the old deploy action disabled; WEB-P-16 (cache invalidation) by T19.6.5, gate a new release visible at the distribution without an invalidation in the drill record; WEB-P-21, 23 and 24 (edge cache, latency, DDoS) by T19.6.4 (the approved Pulumi change that puts the distribution in front) and T19.6.5 (the stale-if-error drill and the TTFB record from three regions), gate the change applied and both records written; WEB-P-44 and 45 (synthetic probe, uptime check) by T19.6.2 (the k6 probe scenario), gate zero failed probes in the test-zone rehearsal and then on apex and `www` after the switch; WEB-P-55, 59 and 60 (infra scanning, diagrams, decommission) by T19.9.6, gate the frozen stack destroyed (S11.3) and the grep acceptance of S19.9 green; WEB-P-56 (cost visibility) by T19.6.6, gate the website line of the cost ledger of S36.40 holding the egress estimate. Every other row has a closing story outside S19.6 and S19.9. These rows are open work, not accepted exceptions, and the switch does not wait for them; T19.9.7 closes them after the switch, and a row found later whose only closing task is in S19.6 or S19.9 is added to the list with the same fields. (c) Accepted exceptions: only the P-D7 rows of the org parity matrix, the replica-bucket failover (WEB-P-48) and the DNS failover of the one-node origin (WEB-P-46), each with its verification step, and, on the log-loss path of WEB-FR-52 only, the logging row (WEB-P-28 and 39, "WAF logging, access logs and retention" of the PRD parity table) and, only when OQ-13 finds no fast org rollback path, the rollback row (WEB-P-18), on the same terms as the logging row. If OQ-13 finds no fast path, S19.6 waits for the owner's signature and the org matrix admission of the WEB-P-18 row, as for the logging row. The logging row is listed as accepted only when the owner has signed the loss of the CloudFront access logs and the org parity matrix has admitted the exception (OQ-8), and the rollback row only when the owner has signed it and the org parity matrix has admitted it; until both exist it is not recorded as accepted, the one-class check fails for it and the WEB-FR-52 precondition keeps S19.6 blocked. When the log-delivery decision with its retention evidence is taken instead, the row is closed in (a). Nothing is handed to org S0.13 here. The hand-off of the complete trace to org T0.13.2 is made by T19.9.7 after every row is closed, and the owner signature is collected later by org T0.13.3 (P5), outside this repository; S19.13 waits for neither.
- T19.13.5 Rollback drill (WEB-FR-55): on the website's prod Application before the origin switch, while it serves no visitors (S19.6 depends on S19.13, and the org rehearses its rollback on real prod in the same way in P2), with a prior release promoted and a newer one serving, a maintainer dispatches `service-rollback.yml` (T19.7.9) and the drill records, with timestamps, the time from the decision to 100 percent of the pods serving the previous digest (at most 10 minutes, one Argo sync plus the rollout), that no verify Job ran, that `deploy/prod=failure` and the `hold-prod` issue exist, that `release.yaml` on `main` is unchanged, whether the rollout walked the canary steps again (OQ-13), the 404 count for a chunk of a page of the newer release opened before the rollback (the residual R-16, recorded and not gated), and then the roll-forward through the full pipeline after a human has closed the hold; every undocumented step is added to the runbook. The drill promotes a throwaway newer release built for the drill, so the exclusion that `deploy/prod=failure` creates under org FR-47 (that commit and every earlier one) hits only drill commits.

Acceptance:

- Given the target, when the probes run, then the monthly figure is reported against it.
- Given the rollback drill, when it is timed, then 100 percent of the pods serve the previous digest within 10 minutes of the decision with no verify Job, `deploy/prod=failure` and the `hold-prod` issue exist, the record names the chunk 404 residual (R-16), and the roll-forward through the full pipeline follows; when the drill exceeds 10 minutes WEB-P-18 stays weaker and is listed as an accepted exception for the owner (OQ-13).
- Given the runbook, when a drill follows it, then it ends without an undocumented step.
- Given the monitoring runbook, when its alarm table is compared with the old alarms, then every old alarm has a rule or a recorded reason.
- Given the parity trace (T19.13.4), when it is checked against the implementation before the switch, then each of the 61 rows is in exactly one class: closed by a merged story, task or test; open work after the switch with a named owner task and a completion gate (the rows whose closing task is in S19.6 or S19.9: WEB-P-15, 16, 21, 23, 24, 44, 45, 55, 56, 59 and 60); or a P-D7 exception row (WEB-P-48, WEB-P-46) with its verification step; on the log-loss path of WEB-FR-52 only, the logging row (WEB-P-28 and 39) is also a permitted exception, with its verification step.
- Given the log-loss path, when the owner has signed the loss but the org parity matrix has not admitted the exception, then the logging row (WEB-P-28 and 39) is not recorded as accepted and the trace check fails for it; it is accepted only after both the signature and the admission exist.
- Given a row recorded as open work after the switch, when the trace is checked, then it is not counted as closed and not listed as an accepted exception, and the story and the switch S19.6 do not wait for it; T19.9.7 closes it.
- Given an exception row of the trace, then it is one of the two P-D7 rows (WEB-P-48, WEB-P-46) or, on the log-loss path of WEB-FR-52 only, the logging row (WEB-P-28 and 39), or, only when OQ-13 finds no fast org rollback path, the rollback row (WEB-P-18), and it names its verification step; for the P-D7 rows the owner signature is not a condition of this story (it is collected by org T0.13.3 in P5); for the logging row and the rollback row both the owner signature and the admission by the org parity matrix are conditions, as in the preceding criterion.

Verification: drill record; trace check. Traces: WEB-FR-53, 54, 55, WEB-NFR-16, 18; org FR-90, FR-91, NFR-33. Depends on S19.1, S36.34, S36.44 (T19.13.5 also S19.5, S19.7, S19.10 and org S8.8). Org S0.13 (P5) consumes the complete trace only after T19.9.7 has closed the rows that are open after the switch; neither S19.13 nor any other story of this bundle depends on S0.13.

## Requirements coverage

| Requirement                            | Stories                                                                |
| -------------------------------------- | ---------------------------------------------------------------------- |
| WEB-FR-1 to 5                          | S19.1                                                                  |
| WEB-FR-6, 7                            | S19.2                                                                  |
| WEB-FR-8 to 15                         | S19.3                                                                  |
| WEB-FR-16, 17, 19, 20                  | S19.4                                                                  |
| WEB-FR-18                              | S19.3 (T19.3.8), S19.4, S19.9                                          |
| WEB-FR-21 to 23, 28                    | S19.7                                                                  |
| WEB-FR-24 to 27, 29, 32                | S19.5                                                                  |
| WEB-FR-30, 31                          | S19.8a, S19.8b, S28.3-W                                                |
| WEB-FR-10 (promotion compare-and-swap) | S19.3 (listing), S19.7 (T19.7.3)                                       |
| WEB-FR-37                              | S19.7                                                                  |
| WEB-FR-33                              | S19.3 (T19.3.9), S19.6 (T19.6.1, T19.6.3)                              |
| WEB-FR-34                              | S19.6                                                                  |
| WEB-FR-35                              | S19.9                                                                  |
| WEB-FR-38                              | S19.11                                                                 |
| WEB-FR-39, 40                          | S19.10 (T19.7.7 images)                                                |
| WEB-FR-41                              | S19.10 (T19.10.7), S19.6 (T19.6.2)                                     |
| WEB-FR-42                              | S19.10 (T19.10.6) with S36.5                                           |
| WEB-FR-43                              | S19.5 (T19.5.9) with S36.6                                             |
| WEB-FR-44                              | S19.5 (T19.5.7, T19.5.11) with S36.20                                  |
| WEB-FR-45                              | S19.6                                                                  |
| WEB-FR-46                              | S19.5 (T19.5.8), S19.6 (T19.6.5)                                       |
| WEB-FR-47, 48                          | S19.5 (T19.5.10)                                                       |
| WEB-FR-49                              | S19.12                                                                 |
| WEB-FR-50                              | S19.5 (T19.5.8)                                                        |
| WEB-FR-51                              | S19.5 (T19.5.9)                                                        |
| WEB-FR-52                              | S19.5 (T19.5.9), S19.6 (switch precondition, T19.6.3), S19.7 (T19.7.5) |
| WEB-FR-53                              | S19.5 (T19.5.9), S19.13 (T19.13.1)                                     |
| WEB-FR-54                              | S19.13                                                                 |
| WEB-FR-55                              | S19.7 (T19.7.9), S19.13 (T19.13.1, T19.13.5)                           |
| WEB-FR-36                              | S20.2                                                                  |
| WEB-NFR-1 to 18                        | per-task mapping in the line under the overview table                  |

## Epic issue checklist

```text
- [ ] S28.3-W Web provider slice (P0)
- [ ] S19.1 Runtime-config seam
- [ ] S19.2 Fix *.localhost for local
- [ ] S19.3 Generate server config from one source
- [ ] S19.4 Re-point verify-edge-allowlist and lint-headers
- [ ] S19.5 Chart, apex and www routes, uptime check, previews, edge tests
- [ ] S19.6 website origin switch (human-only)
- [ ] S19.7 Image on static-web-server, publish and promote
- [ ] S19.8a Flag client and sign-up gate, build-time endpoint (P3, before S14.12)
- [ ] S19.8b Flags and legacy endpoints in runtime config (P4)
- [ ] S19.9 Retire the AWS delivery path, re-point guardrails (P5, human-only)
- [ ] S19.10 website deployed-origin suite
- [ ] S19.11 website publish quality target
- [ ] S19.12 website live header snapshot and baseline
- [ ] S19.13 website runbooks and availability objective
- [ ] S20.2 Consumer verification of the ui-toolkit tarball
```
