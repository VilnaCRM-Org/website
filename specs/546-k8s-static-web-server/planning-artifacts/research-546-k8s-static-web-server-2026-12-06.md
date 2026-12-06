---
stepsCompleted:
  - step-01-source-discovery
  - step-02-current-state-inventory
  - step-03-gap-and-risk-analysis
inputDocuments:
  - specs/issue-307-k8s-native-platform/migration-strategy.md (VilnaCRM-Org/bootstrap-infrastructure#311)
  - specs/issue-307-k8s-native-platform/prd.md, architecture.md, epics.md (same PR)
  - scripts/cloudfront_routing.js, scripts/cloudfront_security_headers.js
  - config/routes.json, config/security-headers.json
  - scripts/ci/lint-prod-guardrails.mjs, lint-headers.mjs, verify-edge-allowlist.mjs
  - .github/workflows/deploy.yml, sandbox-creating.yml, sandbox-deleting.yml, uptime-check.yml
  - Dockerfile, docker-compose.test.yml, Makefile, CODEOWNERS, AGENTS.md, CLAUDE.md
  - docs/edge-routing.md, docs/security-headers.md, docs/cdn-cache-strategy.md, docs/deployment-runbook.md
  - docs/adr/0001-static-export-s3-cloudfront.md, docs/adr/0010-build-and-release-provenance.md
workflowType: research
status: Final
---

# Research - serve the website from Kubernetes with static-web-server (E19, website#546)

Mode: planning only. Nothing in `src/`, `scripts/`, `config/`, `Makefile`, `Dockerfile` or
`.github/` changes in this PR.

## 1. What the org plan asks of this repository

Source of truth: `specs/issue-307-k8s-native-platform/` in VilnaCRM-Org/bootstrap-infrastructure#311
(strategy section 5.6, epic E19, FR-22, FR-54, FR-61, FR-74, FR-75).

| Org item | Wording | Where it lands here |
| --- | --- | --- |
| E19 (P4, 6 stories, 10 days) | Runtime-config seam, `*.localhost`, generated server config, re-point the two lints, chart and routes, DNS switch | S19.1 to S19.6, expanded in the epics file |
| E28 (P0 spike, flags) | `website` is a contributing repository: the JS web provider slice (S28.3) | S28.3-W, S19.8a and S19.8b |
| E20 (P4, ui-toolkit) | `website` owns S20.2, the consumer verification step | S20.2 |
| FR-75 | website evaluates the caller-side exposure flag through OpenFeature | S19.8a, S19.8b |
| ADR-15 | Static-web-server images, DNS switch, Terraform stack frozen 14 days | Architecture ADRs W-1 and W-5 |

The org epics list no website story for the image itself, for the AWS-era workflows, or for
the `lint-prod-guardrails` assertions. Section 6 turns those gaps into proposed stories S19.7
to S19.9.

## 2. Current delivery path (as committed on `main`, 92a5ac5)

```text
push to main
  -> deploy.yml: assume AWS role website-deploy-trigger-role (OIDC, environment production)
  -> aws codepipeline start-pipeline-execution ci-cd-website-prod-pipeline
  -> (website-infrastructure) CodeBuild builds out/, syncs to S3
  -> CloudFront: viewer-request  scripts/cloudfront_routing.js
                 viewer-response scripts/cloudfront_security_headers.js (declared target state)
  -> post-deploy-smoke job (only if vars.PRODUCTION_SITE_URL is set): headers, make smoke-prod
```

Facts that matter for the migration:

1. `output: 'export'` makes Next `headers()` a no-op. The edge is the only enforcement point
   for security headers today (docs/security-headers.md).
2. The CloudFront function code is not deployed from this repository. Terraform in
   website-infrastructure fetches the raw `scripts/cloudfront_routing.js` from `main` over
   HTTP (docs/edge-routing.md, "How the function reaches CloudFront"). **A rollback after the
   DNS switch re-uses the frozen Terraform stack, so the file must stay on `main` until the
   stack is destroyed (org S11.3, day 14).** Deleting it earlier would break a plan or apply
   during the rollback window.
3. The artifact that CI tests is not the artifact that production serves. The `production`
   Dockerfile stage is `node:24.18.0-alpine3.23` plus `serve@14.2.0` on port 3001, used by the
   compose `prod` service for e2e, visual, memory-leak, load and Lighthouse runs. It has no
   routing allow-list, no security headers and no synthetic 404. After the migration the
   tested image and the served image become one.
4. `release-provenance.yml` attests a rebuild of `out/` from the commit, not the bytes that
   CodePipeline ships (ADR 0010). With an image published by digest and signed (FR-35), the
   attested object and the served object become the same.

## 3. The CloudFront behaviour that must be re-expressed

### 3.1 Routing (viewer-request, `scripts/cloudfront_routing.js`)

| Element | Today | Note |
| --- | --- | --- |
| ROUTE_MAP | 7 entries: `/`, `/en`, `/en/`, `/en/docs/api`, `/en/docs/api/`, `/swagger`, `/swagger/` | 4 of the 5 entries of `config/routes.json` (`/offline` is deliberately unmapped) plus 3 trailing-slash spellings (service worker precaches `/offline.html`) |
| ALLOWED_DIRS | `_next`, `en`, `images`, `layout` | Directory entry plus extension test |
| ALLOWED_FILES | 14 exact paths, including `/.well-known/security.txt`, `/sw.js`, `/swagger-schema.json`, `/version.json`, `/404.html`, `/en.html` | Root files are exact-matched, never by extension |
| ALLOWED_EXTENSIONS | 11: css, html, ico, jpg, js, png, svg, webmanifest, webp, woff2, xml | `json` absent on purpose; `map` must never be added |
| Unsafe URIs | Any `%` and any `.` or `..` segment are rejected, never decoded | Protects against `%2E`-style dotfile reach |
| Everything else | Synthetic 404 | Fail-closed on the normal path |
| Error path | `catch` logs and returns the original request | Fails **open**, a recorded trade-off in ADR 0001 |

The tables are hand-maintained inside the function. They are held to a real export by
`verify-edge-allowlist.mjs` (completeness over `out/`, minimality for rewrite targets) and to
`config/routes.json` by `src/test/unit/routes/route-manifest.test.ts`.

### 3.2 The 404 shape (incident-derived)

Every property below exists because of a production incident, and each must survive:

| Property | Origin |
| --- | --- |
| Status exactly 404, never 500 | #226, #229 |
| `content-type: text/html; charset=utf-8` (Safari downloaded the page without it) | #235 |
| Non-empty body (CloudFront turned a body-less synthetic response into a 5xx) | #249 |
| Branded body, marker text `Page not found - VilnaCRM`, `noindex` robots meta, inline styles only, 16.8:1 contrast | #339 |
| `cache-control: public, max-age=60` | cdn-cache-strategy class 3 |
| The six security headers carried inline | #377 |

### 3.3 Security headers (viewer-response, `config/security-headers.json`)

Six headers: `content-security-policy` (`frame-ancestors 'none'`), `x-frame-options`,
`x-content-type-options`, `referrer-policy`, `strict-transport-security` (two years,
`includeSubDomains`, `preload`) and a `permissions-policy` denying 17 features. The policy is
the single source; `lint-headers.mjs` holds it to a baseline (a header cannot be dropped or
weakened without editing the gate).

Known gap carried by CloudFront: a viewer-response function does not run on origin 4xx or 5xx,
and Terraform declares no resource for the function as of September 2026 (docs/edge-routing.md).
A static-web-server delivery that sets headers in its own configuration closes the gap, if the
server applies them to error responses (open question Q1 in section 5).

### 3.4 Cache classes (docs/cdn-cache-strategy.md)

| Class | Paths | Required `cache-control` | Owner today |
| --- | --- | --- | --- |
| 1 content-addressed | `/_next/static/**` | `public, max-age=31536000, immutable` | S3 upload step or CloudFront policy (other repo) |
| 2 un-hashed | documents, `sw.js`, `swagger-schema.json`, `robots.txt`, `sitemap.xml`, `.well-known/security.txt`, `public/` copies | `public, max-age=0, must-revalidate` | same |
| 3 synthetic 404 | any rejected path | `public, max-age=60` | this repo (the function) |

Today classes 1 and 2 are only requested of the infrastructure repository and graded as
warnings by `smoke-response-shape.sh`. With static-web-server the repository owns all three.

## 4. Gates, workflows and docs that reference the AWS path

About 68 tracked files mention CloudFront or CodePipeline. The load-bearing ones:

| Item | What it does | Migration consequence |
| --- | --- | --- |
| `tests/bats/prod_guardrails.bats` | Every case copies `.github/` and both function files into a fixture and edits `deploy.yml` and the sandbox workflows with `sed`; assertion E has no other role-assuming workflow | Rewritten with test-only fixtures so A, E and G keep real coverage |
| `tests/bats/security_workflows.bats` | Hard-codes the two sandbox workflow files | Block replaced by an absence check when the sandbox pair goes |
| `lint-prod-guardrails.mjs` (949 lines) + `tests/bats/prod_guardrails.bats` (1218 lines) | Seven assertions A to G | See the matrix below |
| `lint-headers.mjs` (378 lines) | Loads both functions through `node:vm` and checks every header on page, asset and synthetic 404 | Must check real server responses instead |
| `verify-edge-allowlist.mjs` (148 lines), run by `validate-build-artifact.sh` | Replays the handler over `out/` | Must check the generated configuration and the image root |
| `src/test/edge/cloudfront-routing.test.ts` (344 lines), `cloudfront-security-headers.test.ts` (191 lines), `jest.config.ts` edge layer at 100 percent | Case-level pins of the functions | Cases carry over to generator and live-response tests before the functions are retired |
| `smoke-response-shape.sh` (286 lines), `uptime-check.sh` (146 lines), `make smoke-prod` | Negative path, cache advisories, homepage and `/swagger` probes | Stay; advisories become blocking once the repo owns the headers |
| `deploy.yml`, `sandbox-creating.yml`, `sandbox-deleting.yml` | AWS roles, CodePipeline starts, the production Environment | Sandbox pair removed per D3; `deploy.yml` disabled at the switch but kept until the frozen stack is destroyed (the rollback re-enables the old deploy action, FR-74) |
| `job-log-secrets-scan.yml` (follows `website`, `sandbox`, `Trigger Sandbox Deletion` runs), `config/main-ruleset.json` (`excluded_checks` name the sandbox jobs), `rollback-info.sh`, `ci-health-alerts.yml` | Name the retired workflows | Updated in the same PRs as the removals; `secrets_scanning.bats`, `apply_branch_ruleset.bats`, `rollback_info.bats` prove it |
| `src/test/unit/routes/route-manifest.test.ts`, `src/test/unit/pwa/manifest-contract.test.ts`, `tests/bats/fixtures/edge-404-shape.mjs`, `smoke_response_shape.bats`, `validate_build_artifact.bats`, `ci_scripts.bats`, `agent_docs_codeowners.bats` | Read ROUTE_MAP or the function file directly | Re-pointed at the generated configuration before the function file is deleted |
| `.github/website_deployment.md`, `.github/sandbox_workflows.md`, `docs/runbooks/sandbox-cleanup.md`, `docs/deployment-runbook.md`, `docs/edge-routing.md`, `docs/cdn-cache-strategy.md`, `docs/security-headers.md`, ADR 0001 and ADR 0010 | Describe the AWS path | Rewritten or superseded |
| `uptime-check.yml` | Every 30 minutes, defaults to the canonical origin, opens one `uptime-alert` issue | Stays out of cluster (FR-54); no AWS role, so no change in kind |

### 4.1 `lint-prod-guardrails` assertion matrix

| Assertion | Today | After migration | Ordering constraint |
| --- | --- | --- | --- |
| A privileged workflows are alerted | Covers workflows that assume an AWS role or cut a release | Still needed for the release lane (`autorelease.yml`); the AWS half becomes vacuous | None |
| B edge allow-list intact, coverage pinned | Reads `scripts/cloudfront_routing.js`, fails if missing | Add B2 over the generated server configuration and its generator tests; keep B until the frozen stack is destroyed | Keep B until org S11.3 |
| C no production source maps | `next.config.js` | Unchanged | None |
| D CloudFront function size under 10,000 bytes | Fails if either function file is missing | Retire only with the function files; replace by a determinism and size-sanity check on the generated configuration | Retire with the files, after S11.3 |
| E role-assuming jobs declare an environment | Vacuous when no workflow assumes a role | Keep as is; it must stay armed for any future role | None |
| F credential values masked before persisting | Generic | Unchanged | None |
| G sandbox lifecycle symmetric | **Fails closed when no workflow starts a sandbox pipeline** | Removing the sandbox workflows turns G red. Change in the same reviewed PR: G becomes "no workflow may start a sandbox pipeline" | With the sandbox removal (D3) |

Every one of these files is CODEOWNERS-protected (`/scripts/ci/`, `/config/`, `/Makefile`,
`/Dockerfile`, `/.github/`, `/scripts/`). The plan therefore lists maintainer review as a
hard step and never edits a gate to make it pass.

## 5. static-web-server: what is assumed and what must be proven

Static-web-server is a Rust HTTP file server (language policy, NFR-32). The org plan chooses it
and verifies its arm64 build in the P0 base-image spike (g). The following are **assumptions
from its documented feature set, each turned into a recorded check in task T19.3.1**, the first
task of S19.3:

| Id | Question | Why it matters | Fallback if it fails |
| --- | --- | --- | --- |
| Q1 | Are configured response headers applied to 404 and other error responses? | Security headers on the 404 (#377) | Gateway API `ResponseHeaderModifier` on the HTTPRoute, or a second header layer in the edge |
| Q2 | Do configured rewrites win over the directory redirect for `/en`, when both `en.html` and the directory `en/` exist? | `/en` returned 404 in production once (#333) | Different export layout, or an explicit redirect rule plus a rewrite |
| Q3 | Are percent-escaped and dot-segment URIs refused with 404 and never decoded to a file? | `%2E` family of bypasses (#383) | Reject in the edge before decoding. An image listing alone is not a fallback: if the server decodes `/%73w.js` it serves the required `/sw.js`, and a listing cannot reject that spelling while keeping the file. The hostile table includes such an encoded allow-listed name and runs against the selected server and edge |
| Q4 | Can `/.well-known/security.txt` be served while hidden files stay refused? | RFC 9116 gate `lint-security-txt` | Disable hidden-file blocking and prove by the image listing that no other dotfile exists |
| Q5 | Can the error page be a generated branded document with status 404 and be un-reachable as a 200 at its own URL? | Soft-404 risk, smoke marker | Accept a 200 duplicate only if documented |
| Q6 | Health endpoint and metrics: path, port, and whether the pinned version exposes Prometheus metrics | Probes (FR-43), `/metrics` (NFR-26) | Probe a static file; derive error ratio from edge metrics |
| Q7 | Non-root, read-only root, port above 1024, arm64 | NFR-14, NFR-25 | Pick the image variant that satisfies it |
| Q8 | Compression and pre-compressed files versus the Lighthouse transfer budgets | `lighthouserc*.js` budgets | Pre-compress at build |
| Q9 | HEAD requests and conditional requests (ETag, 304) | Header probes use `curl -I`; class 2 revalidation | None expected |
| Q10 | Header precedence when the built-in cache-control feature and per-path headers both apply | Cache classes 1 and 2 | Disable the built-in and set all classes explicitly |

Registry constraint: `make lint-docker-policy` forbids Docker Hub in any Dockerfile (#370) and
requires a digest pin. The server image must come from another registry (the project also
publishes to GHCR, to be confirmed in S19.7) or be copied into the org registry, and ADR 0014's
mirror logic for CI pulls then needs to cover it.

## 6. Gaps in the org epic, proposed as new stories

| Proposed | Gap | Evidence |
| --- | --- | --- |
| S19.7 Image, publish and promote workflows | No org story builds the website image on static-web-server, wires `service-publish.yml`, or moves the test stack onto it | `Dockerfile` production stage is `serve`; org S19.1 only mentions the seam |
| S19.8a and S19.8b OpenFeature web seam and caller-side ladder | FR-75 names website as an evaluator and E28 lists website as contributor; E19 has no flag story | Website has no flag code today (grep of `src/` and `pages/`) |
| S19.9 Retire the AWS delivery path and re-point guardrails | S19.4 covers two lints only; `lint-prod-guardrails`, deploy and sandbox workflows, smoke, docs and ADRs have no owner | Matrix in 4.1; D3 decision removes sandboxes |
| Size check | E19 is 10 planned days; the repo-level breakdown in the epics file is about 25 | Epics file totals |

## 7. Runtime configuration: what is environment-specific

`src/config/env.ts` (zod) reads `process.env.NEXT_PUBLIC_*`, which Next inlines at build time.
Consumers include `pages/_app.tsx` (Sentry DSN and trace sample rate, GA measurement id,
`tracePropagationTargets`) and the Apollo client (`src/features/landing/api/graphql/apollo.ts`), which
posts the sign-up mutation to `NEXT_PUBLIC_GRAPHQL_API_URL`. `NEXT_PUBLIC_API_URL` is read only by
`pages/_app.tsx` as a Sentry trace-propagation target, together with `NEXT_PUBLIC_DEVELOPMENT_API_URL`.

| Variable | Differs per environment | Decision |
| --- | --- | --- |
| `NEXT_PUBLIC_GRAPHQL_API_URL` (GraphQL endpoint of the sign-up mutation, `apollo.ts`) | yes (the production api host vs the test twin) | runtime |
| `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_DEVELOPMENT_API_URL` (Sentry `tracePropagationTargets` only) | yes (`api.vilnacrm.com` vs the test twin) | runtime |
| `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | yes | runtime |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | yes (empty in test) | runtime |
| New: flags endpoint (the `flags` host) | yes | runtime |
| New: indexable switch | yes (test must not be indexed) | runtime or edge filter |
| `NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME` and `_VALUE` | CloudFront continuous-deployment staging only | remove (no staging distribution) |
| `NEXT_PUBLIC_MAIN_LANGUAGE`, `NEXT_PUBLIC_FALLBACK_LANGUAGE` | no, and they shape the exported routes | stay build-time |
| Contact address, policy URLs | no | stay build-time |
| `USER_SERVICE_VERSION` (the single contract pin in `.env`; not a `NEXT_PUBLIC_*` variable and not in `src/config/env.ts`) | no | not part of runtime config; stays a build and contract-gate input, unchanged |

The crm precedent (`/home/user/crm/src/config/runtime`) keeps configuration in an inline JSON
data block of `index.html`, because a fetched config file cannot be found by the preload scanner
and adds a round trip to FCP and LCP. The website has a Lighthouse floor and the Lighthouse script-size assertions (750,000 bytes homepage, 1,050,000 swagger; 3.3 MB static JS in docs/ui-toolkit.md), so the same reasoning applies. The difference: the website exports many HTML documents,
all of which carry the block.

Canonical-origin artifacts (`public/robots.txt` Sitemap line, `public/sitemap.xml`,
`public/.well-known/security.txt` Canonical, all pinned by gates) name the production origin.
The test environment serves the same bytes and is kept out of search indexes by a response
header, not by rewriting those files (assumption A-3 in the PRD).

## 8. Flags and the caller-side ladder

Strategy 3.8 and FR-75: the exposure of the backend route is decided by the caller. The website
sign-up form posts the mutation to the user API GraphQL endpoint (`NEXT_PUBLIC_GRAPHQL_API_URL`). The website therefore evaluates the
flag `user-service.k8s-exposure` (QA cohort, then 1, 5, 25, 50, 100 percent of caller sessions)
through the OpenFeature web SDK and the GO Feature Flag web provider (OFREP) at the restricted
flags host (`POST /ofrep/v1/evaluate/*` only, CORS limited to the site origins, org S3.10). The
code default is off, so a relay outage keeps new behaviour dark. The flag definitions of the
user API live in the user-service repository; the website carries only the evaluation and its
own empty `deploy/flags/{test,prod}.yaml` so the relay's retriever list stays uniform.

Open product question: what a visitor sees while the flag is off for their session. Under decision A1-true the backend is greenfield (strategy 5: no legacy runtime, fallback is "route disabled"), so the plan assumes the existing "service unavailable" error state and adds no new UI. Under A1-false a legacy origin exists and "off" must mean "use the legacy origin"; the runtime schema therefore carries an optional second GraphQL endpoint (OQ-5). A1 is recorded in P0.

## 9. ui-toolkit consumer verification (E20, S20.2)

The website installs `@vilnacrm/ui-toolkit` as a release tarball URL pinned in `package.json`.
bun records no sha512 for it, so `make lint-ui-toolkit` (`scripts/verifyUiToolkit.mjs`)
compares the installed `build/` tree with `config/ui-toolkit-checksums.json`. S20.2 adds a
signature and provenance check of the tarball before use. A bump PR from a bot cannot run
`make update-ui-toolkit` (it must never be run to clear a red lint), so the automation in
S20.3 needs a rule on how digests are refreshed once the signature verified; that is a
maintainer decision (ADR W-8).

## 10. Risks found while reading the code

| Id | Risk | Mitigation in the plan |
| --- | --- | --- |
| R-1 | Deleting the CloudFront function files early breaks the frozen stack that is the rollback | Keep until S11.3; two-phase gate migration |
| R-2 | Guardrail G fails closed once the sandbox workflows go | Change G in the same reviewed PR |
| R-3 | A static server serving a whole `out/` directory is default-allow, the opposite of the fail-closed function | Build-time allow-list filter plus an image listing test |
| R-4 | `/en` file versus `en/` directory collision | Q2 spike and a regression test |
| R-5 | Protected paths (`config/`, `scripts/`, `Makefile`, `Dockerfile`, `.github/`) need maintainer review for every implementation PR | Called out per task; no gate is edited to go green |
| R-6 | Docker Hub is forbidden for base images | Registry decision in S19.7 |
| R-7 | Test stacks (Lighthouse, visual baselines, load) move to a different server | Baselines are rendered from the same HTML; only headers and compression change; run all suites before and after |
| R-8 | One digest for test and prod needs a runtime seam in every HTML document | Init step renders into an emptyDir, tested for idempotence and failure |
| R-9 | Library chart `vilna-service` may lack HTTPRoute filters or probe-path overrides this site needs | Raised as questions to E7 in the PRD |
