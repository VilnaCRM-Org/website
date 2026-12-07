---
stepsCompleted:
  - step-01-source-discovery
  - step-02-current-state-inventory
  - step-03-gap-and-risk-analysis
  - step-04-parity-and-cdn-analysis
inputDocuments:
  - specs/issue-307-k8s-native-platform/migration-strategy.md (VilnaCRM-Org/bootstrap-infrastructure#311)
  - specs/issue-307-k8s-native-platform/prd.md, architecture.md, epics.md (same PR)
  - specs/issue-307-k8s-native-platform/parity-matrix.md (rows WEB-P-1 to WEB-P-61) and the
    parity decisions P-D1 to P-D10 (ADR-27 to ADR-36), epics E19 (S19.1 to S19.13) and E36
  - website-infrastructure: terraform/app/stacks/ci-cd-infrastructure/tfvars/prod.tfvars,
    terraform/app/modules/aws/cloudfront (main.tf, wafv2.tf, static_alarms.tf, headers.tf),
    aws/buildspecs/website, aws/scripts/py/route_healthcheck.py
  - scripts/ci/batch_unit_mutation_lint.sh, batch_lhci_leak.sh, batch_pw_load.sh, src/test/load/config.json.dist,
    playwright.config.ts, lighthouserc.*.js, docs/availability.md, docs/runbooks/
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

Amended on 2026-12-07 for the product owner's requirement that the website on Kubernetes gives
the same or better capabilities than today's `website-infrastructure` (org NFR-33, decisions
P-D1 to P-D10). Sections 11 to 13 are new; sections 1, 2, 4 and 10 are corrected to match.

## 1. What the org plan asks of this repository

Source of truth: `specs/issue-307-k8s-native-platform/` in VilnaCRM-Org/bootstrap-infrastructure#311
(strategy section 5.6, epic E19, FR-22, FR-54, FR-61, FR-74, FR-75; after the parity amendment
also FR-81, FR-83, FR-90, FR-91 and the E36 stories listed below).

| Org item                                                | Wording                                                                                                                                                                                                                                                                                                                                                                          | Where it lands here                                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| E19 (P3 to P5, 14 stories, 32 days after the amendment) | Runtime-config seam, `*.localhost`, generated server config, re-point the two lints, chart and routes, origin switch, image, flags, retirement, deployed-origin suite, publish quality target, header snapshot, runbooks                                                                                                                                                         | S19.1 to S19.13 (S19.6 is now the origin switch), expanded in the epics file                   |
| E36 (P1 to P4, 44 stories)                              | Capability parity: publish precondition S36.1, verify Jobs S36.2, prod smoke S36.4, nightly S36.5, canary fallback S36.6, edge WAF S36.7, rate limit and GeoIP S36.8, port 80 and TLS S36.9, edge logs S36.10, alerts S36.11, CloudFront switch S36.12, log archive S36.15, Slack S36.17, dashboards S36.18 and S36.19, previews S36.20, cost S36.40, availability record S36.44 | The website owns the integration of each, as requirements WEB-FR-38 to 54 and WEB-NFR-15 to 18 |
| E28 (P0 spike, flags)                                   | `website` is a contributing repository: the JS web provider slice (S28.3)                                                                                                                                                                                                                                                                                                        | S28.3-W, S19.8a and S19.8b                                                                     |
| E20 (P4, ui-toolkit)                                    | `website` owns S20.2, the consumer verification step                                                                                                                                                                                                                                                                                                                             | S20.2                                                                                          |
| FR-75                                                   | website evaluates the caller-side exposure flag through OpenFeature                                                                                                                                                                                                                                                                                                              | S19.8a, S19.8b                                                                                 |
| ADR-15 (amended by ADR-27)                              | Static-web-server images; the switch is a DNS change where CloudFront is off and a CloudFront origin switch in VilnaCRM prod; Terraform stack frozen 14 days                                                                                                                                                                                                                     | Architecture ADRs W-1, W-5 and W-12                                                            |
| ADR-27 to ADR-36                                        | Edge WAF and CloudFront as a values switch, previews in test, log archive, Slack, Perses, three test-gate layers, availability record, backups, prune safety, account baseline                                                                                                                                                                                                   | Architecture ADRs W-10 to W-15                                                                 |

The first org epics listed no website story for the image itself, for the AWS-era workflows, or
for the `lint-prod-guardrails` assertions. Section 6 turned those gaps into stories S19.7 to
S19.9, which the org plan has since adopted ("added from repo bundle website"). The parity
audit added S19.10 to S19.13 (section 12).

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

The pipeline that `deploy.yml` starts (`ci_cd_website_stage_input` in `ci-cd-infrastructure/tfvars/prod.tfvars`
lines 45 to 52) runs these stages in order: `batch-unit-mutation-lint`, `deploy` (to the staging
distribution), `healthcheck`, `batch-lhci-leak`, `batch-pw-load`, `release`. The test pipeline
(`test.tfvars`) has no test stages. The CodeBuild project is serialised (V2, QUEUED).

Facts that matter for the migration:

1. `output: 'export'` makes Next `headers()` a no-op. The edge is the only enforcement point
   for security headers today (docs/security-headers.md).
2. The CloudFront function code is not deployed from this repository. Terraform in
   website-infrastructure fetches the raw `scripts/cloudfront_routing.js` from `main` over
   HTTP (docs/edge-routing.md, "How the function reaches CloudFront"). **A rollback after the
   origin switch re-uses the frozen Terraform stack, so the file must stay on `main` until the
   stack is destroyed (org S11.3, day 14).** Deleting it earlier would break a plan or apply
   during the rollback window.
3. The artifact that CI tests is not the artifact that production serves. The `production`
   Dockerfile stage is `node:24.18.0-alpine3.23` plus `serve@14.2.0` on port 3001, used by the
   compose `prod` service for e2e, visual, memory-leak, load and Lighthouse runs. It has no
   routing allow-list, no security headers and no synthetic 404. After the migration the
   tested image and the served image become one.
4. Two of today's release-path tests did not test what they appear to test. `scripts/ci/batch_lhci_leak.sh`
   runs Lighthouse against a local `make start-prod` container (the `serve` image), not the CDN, and
   it **skips the memory-leak suite when `CODEBUILD_BUILD_ID` or `AWS_REGION` is set** ("known
   Chrome/CDP issues", a TODO). `batch_pw_load.sh` likewise runs e2e, visual and k6 against a local
   container. So memlab never ran in the release path, and nothing ran against the deployed site
   except the three route checks of `route_healthcheck.py`. The new verify Jobs (WEB-FR-39) run
   all of them against the deployed test origin, which is better, but the Chrome and memlab
   stability problem has to be solved, not skipped (risk R-20).
5. `release-provenance.yml` attests a rebuild of `out/` from the commit, not the bytes that
   CodePipeline ships (ADR 0010). With an image published by digest and signed (FR-35), the
   attested object and the served object become the same.

## 3. The CloudFront behaviour that must be re-expressed

### 3.1 Routing (viewer-request, `scripts/cloudfront_routing.js`)

| Element            | Today                                                                                                                             | Note                                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ROUTE_MAP          | 7 entries: `/`, `/en`, `/en/`, `/en/docs/api`, `/en/docs/api/`, `/swagger`, `/swagger/`                                           | 4 of the 5 entries of `config/routes.json` (`/offline` is deliberately unmapped) plus 3 trailing-slash spellings (service worker precaches `/offline.html`) |
| ALLOWED_DIRS       | `_next`, `en`, `images`, `layout`                                                                                                 | Directory entry plus extension test                                                                                                                         |
| ALLOWED_FILES      | 14 exact paths, including `/.well-known/security.txt`, `/sw.js`, `/swagger-schema.json`, `/version.json`, `/404.html`, `/en.html` | Root files are exact-matched, never by extension                                                                                                            |
| ALLOWED_EXTENSIONS | 11: css, html, ico, jpg, js, png, svg, webmanifest, webp, woff2, xml                                                              | `json` absent on purpose; `map` must never be added                                                                                                         |
| Unsafe URIs        | Any `%` and any `.` or `..` segment are rejected, never decoded                                                                   | Protects against `%2E`-style dotfile reach                                                                                                                  |
| Everything else    | Synthetic 404                                                                                                                     | Fail-closed on the normal path                                                                                                                              |
| Error path         | `catch` logs and returns the original request                                                                                     | Fails **open**, a recorded trade-off in ADR 0001                                                                                                            |

The tables are hand-maintained inside the function. They are held to a real export by
`verify-edge-allowlist.mjs` (completeness over `out/`, minimality for rewrite targets) and to
`config/routes.json` by `src/test/unit/routes/route-manifest.test.ts`.

### 3.2 The 404 shape (incident-derived)

Every property below exists because of a production incident, and each must survive:

| Property                                                                                                          | Origin                     |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Status exactly 404, never 500                                                                                     | #226, #229                 |
| `content-type: text/html; charset=utf-8` (Safari downloaded the page without it)                                  | #235                       |
| Non-empty body (CloudFront turned a body-less synthetic response into a 5xx)                                      | #249                       |
| Branded body, marker text `Page not found - VilnaCRM`, `noindex` robots meta, inline styles only, 16.8:1 contrast | #339                       |
| `cache-control: public, max-age=60`                                                                               | cdn-cache-strategy class 3 |
| The six security headers carried inline                                                                           | #377                       |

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

Which header set is live today is not known. The repository policy (`config/security-headers.json`)
has six headers. The Terraform response headers policy (`modules/aws/cloudfront/headers.tf`) is
described by the parity audit as a different, larger set (CSP with `connect-src 'self'` and an
analytics host, COOP, COEP, CORP, X-XSS-Protection, HSTS of one year) whose CSP would block the sign-up
call to the API host, so it may not be applied as written. No file in the repository settles it,
so S19.12 snapshots the live headers before the switch (section 11.4).

### 3.4 Cache classes (docs/cdn-cache-strategy.md)

| Class               | Paths                                                                                                                | Required `cache-control`              | Owner today                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------ |
| 1 content-addressed | `/_next/static/**`                                                                                                   | `public, max-age=31536000, immutable` | S3 upload step or CloudFront policy (other repo) |
| 2 un-hashed         | documents, `sw.js`, `swagger-schema.json`, `robots.txt`, `sitemap.xml`, `.well-known/security.txt`, `public/` copies | `public, max-age=0, must-revalidate`  | same                                             |
| 3 synthetic 404     | any rejected path                                                                                                    | `public, max-age=60`                  | this repo (the function)                         |

Today classes 1 and 2 are only requested of the infrastructure repository and graded as
warnings by `smoke-response-shape.sh`. With static-web-server the repository owns all three.

## 4. Gates, workflows and docs that reference the AWS path

About 68 tracked files mention CloudFront or CodePipeline. The load-bearing ones:

| Item                                                                                                                                                                                                                                                 | What it does                                                                                                                                                                     | Migration consequence                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/bats/prod_guardrails.bats`                                                                                                                                                                                                                    | Every case copies `.github/` and both function files into a fixture and edits `deploy.yml` and the sandbox workflows with `sed`; assertion E has no other role-assuming workflow | Rewritten with test-only fixtures so A, E and G keep real coverage                                                                                                                                                                             |
| `tests/bats/security_workflows.bats`                                                                                                                                                                                                                 | Hard-codes the two sandbox workflow files                                                                                                                                        | Block replaced by an absence check when the sandbox pair goes                                                                                                                                                                                  |
| `lint-prod-guardrails.mjs` (949 lines) + `tests/bats/prod_guardrails.bats` (1218 lines)                                                                                                                                                              | Seven assertions A to G                                                                                                                                                          | See the matrix below                                                                                                                                                                                                                           |
| `lint-headers.mjs` (378 lines)                                                                                                                                                                                                                       | Loads both functions through `node:vm` and checks every header on page, asset and synthetic 404                                                                                  | Must check real server responses instead                                                                                                                                                                                                       |
| `verify-edge-allowlist.mjs` (148 lines), run by `validate-build-artifact.sh`                                                                                                                                                                         | Replays the handler over `out/`                                                                                                                                                  | Must check the generated configuration and the image root                                                                                                                                                                                      |
| `src/test/edge/cloudfront-routing.test.ts` (344 lines), `cloudfront-security-headers.test.ts` (191 lines), `jest.config.ts` edge layer at 100 percent                                                                                                | Case-level pins of the functions                                                                                                                                                 | Cases carry over to generator and live-response tests before the functions are retired                                                                                                                                                         |
| `smoke-response-shape.sh` (286 lines), `uptime-check.sh` (146 lines), `make smoke-prod`                                                                                                                                                              | Negative path, cache advisories, homepage and `/swagger` probes                                                                                                                  | Stay; advisories become blocking once the repo owns the headers                                                                                                                                                                                |
| `deploy.yml`, `sandbox-creating.yml`, `sandbox-deleting.yml`                                                                                                                                                                                         | AWS roles, CodePipeline starts, the production Environment                                                                                                                       | Sandbox pair removed only after the replacement previews exist (P-D2, S36.20; decision D3 is now (b)); `deploy.yml` disabled at the switch but kept until the frozen stack is destroyed (the rollback re-enables the old deploy action, FR-74) |
| `job-log-secrets-scan.yml` (follows `website`, `sandbox`, `Trigger Sandbox Deletion` runs), `config/main-ruleset.json` (`excluded_checks` name the sandbox jobs), `rollback-info.sh`, `ci-health-alerts.yml`                                         | Name the retired workflows                                                                                                                                                       | Updated in the same PRs as the removals; `secrets_scanning.bats`, `apply_branch_ruleset.bats`, `rollback_info.bats` prove it                                                                                                                   |
| `src/test/unit/routes/route-manifest.test.ts`, `src/test/unit/pwa/manifest-contract.test.ts`, `tests/bats/fixtures/edge-404-shape.mjs`, `smoke_response_shape.bats`, `validate_build_artifact.bats`, `ci_scripts.bats`, `agent_docs_codeowners.bats` | Read ROUTE_MAP or the function file directly                                                                                                                                     | Re-pointed at the generated configuration before the function file is deleted                                                                                                                                                                  |
| `.github/website_deployment.md`, `.github/sandbox_workflows.md`, `docs/runbooks/sandbox-cleanup.md`, `docs/deployment-runbook.md`, `docs/edge-routing.md`, `docs/cdn-cache-strategy.md`, `docs/security-headers.md`, ADR 0001 and ADR 0010           | Describe the AWS path                                                                                                                                                            | Rewritten or superseded                                                                                                                                                                                                                        |
| `uptime-check.yml`                                                                                                                                                                                                                                   | Every 30 minutes, defaults to the canonical origin, opens one `uptime-alert` issue                                                                                               | Stays out of cluster (FR-54); no AWS role, so no change in kind                                                                                                                                                                                |
| `scripts/ci/batch_unit_mutation_lint.sh`, `batch_lhci_leak.sh`, `batch_pw_load.sh`                                                                                                                                                                   | The three CodeBuild batches of the release path                                                                                                                                  | Their contents become the quality target (S19.11) and the verify Job suites (S19.10); the scripts are retired with the pipeline (S19.9)                                                                                                        |
| `docs/availability.md`, `docs/runbooks/incident-response.md`, `docs/runbooks/monitoring.md`                                                                                                                                                          | AWS-centric; availability.md says "no second origin and no failover" although the Terraform has an origin group with a replica bucket                                            | Rewritten by S19.13 and S19.9, with the contradiction recorded                                                                                                                                                                                 |

### 4.1 `lint-prod-guardrails` assertion matrix

| Assertion                                     | Today                                                       | After migration                                                                                                                  | Ordering constraint                                              |
| --------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| A privileged workflows are alerted            | Covers workflows that assume an AWS role or cut a release   | Still needed for the release lane (`autorelease.yml`); the AWS half becomes vacuous                                              | None                                                             |
| B edge allow-list intact, coverage pinned     | Reads `scripts/cloudfront_routing.js`, fails if missing     | Add B2 over the generated server configuration and its generator tests; keep B until the frozen stack is destroyed               | Keep B until org S11.3                                           |
| C no production source maps                   | `next.config.js`                                            | Unchanged                                                                                                                        | None                                                             |
| D CloudFront function size under 10,000 bytes | Fails if either function file is missing                    | Retire only with the function files; replace by a determinism and size-sanity check on the generated configuration               | Retire with the files, after S11.3                               |
| E role-assuming jobs declare an environment   | Vacuous when no workflow assumes a role                     | Keep as is; it must stay armed for any future role                                                                               | None                                                             |
| F credential values masked before persisting  | Generic                                                     | Unchanged                                                                                                                        | None                                                             |
| G sandbox lifecycle symmetric                 | **Fails closed when no workflow starts a sandbox pipeline** | Removing the sandbox workflows turns G red. Change in the same reviewed PR: G becomes "no workflow may start a sandbox pipeline" | With the sandbox removal, which waits for the previews of S36.20 |

Every one of these files is CODEOWNERS-protected (`/scripts/ci/`, `/config/`, `/Makefile`,
`/Dockerfile`, `/.github/`, `/scripts/`). The plan therefore lists maintainer review as a
hard step and never edits a gate to make it pass.

## 5. static-web-server: what is assumed and what must be proven

Static-web-server is a Rust HTTP file server (language policy, NFR-32). The org plan chooses it
and verifies its arm64 build in the P0 base-image spike (g). The following are **assumptions
from its documented feature set, each turned into a recorded check in task T19.3.1**, the first
task of S19.3:

| Id  | Question                                                                                                             | Why it matters                                    | Fallback if it fails                                                                                                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Are configured response headers applied to 404 and other error responses?                                            | Security headers on the 404 (#377)                | Gateway API `ResponseHeaderModifier` on the HTTPRoute, or a second header layer in the edge                                                                                                                                                                                                                                  |
| Q2  | Do configured rewrites win over the directory redirect for `/en`, when both `en.html` and the directory `en/` exist? | `/en` returned 404 in production once (#333)      | Different export layout, or an explicit redirect rule plus a rewrite                                                                                                                                                                                                                                                         |
| Q3  | Are percent-escaped and dot-segment URIs refused with 404 and never decoded to a file?                               | `%2E` family of bypasses (#383)                   | Reject in the edge before decoding. An image listing alone is not a fallback: if the server decodes `/%73w.js` it serves the required `/sw.js`, and a listing cannot reject that spelling while keeping the file. The hostile table includes such an encoded allow-listed name and runs against the selected server and edge |
| Q4  | Can `/.well-known/security.txt` be served while hidden files stay refused?                                           | RFC 9116 gate `lint-security-txt`                 | Disable hidden-file blocking and prove by the image listing that no other dotfile exists                                                                                                                                                                                                                                     |
| Q5  | Can the error page be a generated branded document with status 404 and be un-reachable as a 200 at its own URL?      | Soft-404 risk, smoke marker                       | Accept a 200 duplicate only if documented                                                                                                                                                                                                                                                                                    |
| Q6  | Health endpoint and metrics: path, port, and whether the pinned version exposes Prometheus metrics                   | Probes (FR-43), `/metrics` (NFR-26)               | Probe a static file; derive error ratio from edge metrics                                                                                                                                                                                                                                                                    |
| Q7  | Non-root, read-only root, port above 1024, arm64                                                                     | NFR-14, NFR-25                                    | Pick the image variant that satisfies it                                                                                                                                                                                                                                                                                     |
| Q8  | Compression and pre-compressed files versus the Lighthouse transfer budgets                                          | `lighthouserc*.js` budgets                        | Pre-compress at build                                                                                                                                                                                                                                                                                                        |
| Q9  | HEAD requests and conditional requests (ETag, 304)                                                                   | Header probes use `curl -I`; class 2 revalidation | None expected                                                                                                                                                                                                                                                                                                                |
| Q10 | Header precedence when the built-in cache-control feature and per-path headers both apply                            | Cache classes 1 and 2                             | Disable the built-in and set all classes explicitly                                                                                                                                                                                                                                                                          |

Registry constraint: `make lint-docker-policy` forbids Docker Hub in any Dockerfile (#370) and
requires a digest pin. The server image must come from another registry (the project also
publishes to GHCR, to be confirmed in S19.7) or be copied into the org registry, and ADR 0014's
mirror logic for CI pulls then needs to cover it.

## 6. Gaps in the org epic, proposed as new stories

| Proposed                                                      | Gap                                                                                                                      | Evidence                                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| S19.7 Image, publish and promote workflows                    | No org story builds the website image on static-web-server, wires `service-publish.yml`, or moves the test stack onto it | `Dockerfile` production stage is `serve`; org S19.1 only mentions the seam |
| S19.8a and S19.8b OpenFeature web seam and caller-side ladder | FR-75 names website as an evaluator and E28 lists website as contributor; E19 has no flag story                          | Website has no flag code today (grep of `src/` and `pages/`)               |
| S19.9 Retire the AWS delivery path and re-point guardrails    | S19.4 covers two lints only; `lint-prod-guardrails`, deploy and sandbox workflows, smoke, docs and ADRs have no owner    | Matrix in 4.1; D3 decision removes sandboxes                               |
| Size check                                                    | E19 is 10 planned days; the repo-level breakdown in the epics file is about 25                                           | Epics file totals                                                          |

## 7. Runtime configuration: what is environment-specific

`src/config/env.ts` (zod) reads `process.env.NEXT_PUBLIC_*`, which Next inlines at build time.
Consumers include `pages/_app.tsx` (Sentry DSN and trace sample rate, GA measurement id,
`tracePropagationTargets`) and the Apollo client (`src/features/landing/api/graphql/apollo.ts`), which
posts the sign-up mutation to `NEXT_PUBLIC_GRAPHQL_API_URL`. `NEXT_PUBLIC_API_URL` is read only by
`pages/_app.tsx` as a Sentry trace-propagation target, together with `NEXT_PUBLIC_DEVELOPMENT_API_URL`.

| Variable                                                                                                                  | Differs per environment                        | Decision                                                                     |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `NEXT_PUBLIC_GRAPHQL_API_URL` (GraphQL endpoint of the sign-up mutation, `apollo.ts`)                                     | yes (the production api host vs the test twin) | runtime                                                                      |
| `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_DEVELOPMENT_API_URL` (Sentry `tracePropagationTargets` only)                       | yes (`api.vilnacrm.com` vs the test twin)      | runtime                                                                      |
| `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`                                                         | yes                                            | runtime                                                                      |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`                                                                                           | yes (empty in test)                            | runtime                                                                      |
| New: flags endpoint (the `flags` host)                                                                                    | yes                                            | runtime                                                                      |
| New: indexable switch                                                                                                     | yes (test must not be indexed)                 | runtime or edge filter                                                       |
| `NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME` and `_VALUE`                                                              | CloudFront continuous-deployment staging only  | remove (no staging distribution)                                             |
| `NEXT_PUBLIC_MAIN_LANGUAGE`, `NEXT_PUBLIC_FALLBACK_LANGUAGE`                                                              | no, and they shape the exported routes         | stay build-time                                                              |
| Contact address, policy URLs                                                                                              | no                                             | stay build-time                                                              |
| `USER_SERVICE_VERSION` (the single contract pin in `.env`; not a `NEXT_PUBLIC_*` variable and not in `src/config/env.ts`) | no                                             | not part of runtime config; stays a build and contract-gate input, unchanged |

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

| Id  | Risk                                                                                                                             | Mitigation in the plan                                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| R-1 | Deleting the CloudFront function files early breaks the frozen stack that is the rollback                                        | Keep until S11.3; two-phase gate migration                                                                      |
| R-2 | Guardrail G fails closed once the sandbox workflows go                                                                           | Change G in the same reviewed PR                                                                                |
| R-3 | A static server serving a whole `out/` directory is default-allow, the opposite of the fail-closed function                      | Build-time allow-list filter plus an image listing test                                                         |
| R-4 | `/en` file versus `en/` directory collision                                                                                      | Q2 spike and a regression test                                                                                  |
| R-5 | Protected paths (`config/`, `scripts/`, `Makefile`, `Dockerfile`, `.github/`) need maintainer review for every implementation PR | Called out per task; no gate is edited to go green                                                              |
| R-6 | Docker Hub is forbidden for base images                                                                                          | Registry decision in S19.7                                                                                      |
| R-7 | Test stacks (Lighthouse, visual baselines, load) move to a different server                                                      | Baselines are rendered from the same HTML; only headers and compression change; run all suites before and after |
| R-8 | One digest for test and prod needs a runtime seam in every HTML document                                                         | Init step renders into an emptyDir, tested for idempotence and failure                                          |
| R-9 | Library chart `vilna-service` may lack HTTPRoute filters or probe-path overrides this site needs                                 | Raised as questions to E7 in the PRD                                                                            |

Risks added by the parity amendment are numbered in the architecture (R-19 to R-26).

## 11. Same or better: what today's infrastructure does, and the CDN replacement (P-D1)

The product owner requires that the site on Kubernetes keeps every capability of
`website-infrastructure` or improves on it. The parity audit read the Terraform, the buildspecs
and this repository and listed 61 capabilities (WEB-P-1 to WEB-P-61): 18 better, 14 at parity, 19
weaker and 10 missing in the first plan. Everything below is read from code and documents; no AWS
account was queried (section 11.5 lists what a live check must settle).

### 11.1 Capabilities with evidence

| Group                                | Today (evidence)                                                                                                                                                                                         | Gap in the first plan                                         | Closed by                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Release test gate                    | Unit, mutation and lint run on the exact commit; then Lighthouse, memlab (skipped in CodeBuild), Playwright e2e, visual and k6 run (`prod.tfvars:45-52`, `scripts/ci/batch_*.sh`)                        | Nothing runs after a merge (WEB-P-2 to 5)                     | S19.11 and S36.1 (publish precondition), S19.10 and S36.2 (verify Jobs on the deployed test origin) |
| Pre-release content check            | `route_healthcheck.py:56-60` requests `/`, `/en`, `/en/` on the staging distribution and checks HTTP 200, `<html lang>` (`uk`, `en`, `en`) and `__NEXT_DATA__.page` (`/`, `/en`, `/en`) (WEB-P-13)       | Plan probes would check status only                           | S19.10 (content check), S36.4                                                                       |
| Certificate check                    | `healthcheck.yml` checks CN, issuer and at least 30 days left on apex and `www` (WEB-P-14)                                                                                                               | Certificate renewal moves to cert-manager                     | Alert 14 days before expiry (org FR-24); parity                                                     |
| Post-deploy smoke                    | `deploy.yml` runs `make smoke-prod` only when `vars.PRODUCTION_SITE_URL` is set, so it is skipped on every deploy (WEB-P-15)                                                                             | None; the plan arms it                                        | S36.4, T19.9.3                                                                                      |
| Synthetic probe                      | CloudWatch canary every 8 hours; alarm period 28800 and threshold 48 on three runs a day, which looks permanently in alarm (WEB-P-44, live state unverified)                                             | Canary on low traffic could stall (WEB-P-17 and the analysis) | S36.6, WEB-FR-41, WEB-FR-43                                                                         |
| Per-PR sandbox                       | S3 bucket per pull request, comment with link, 7-day cleanup (WEB-P-20)                                                                                                                                  | Decision D3 (a) removed it                                    | P-D2: previews in test, S36.20, WEB-FR-44                                                           |
| WAF                                  | `wafv2.tf:18-92` managed rule groups (common, IP reputation, known bad inputs) (WEB-P-25)                                                                                                                | "WAF not used"                                                | S36.7 Coraza with the OWASP Core Rule Set                                                           |
| Rate limit                           | `wafv2.tf:94-113` 10000 per IP, action block (WEB-P-26)                                                                                                                                                  | Flags route only                                              | S36.8                                                                                               |
| Geo block                            | `main.tf:83-88` blacklist `RU` (WEB-P-27)                                                                                                                                                                | None                                                          | S36.8 (DB-IP Lite country database)                                                                 |
| DDoS absorption, edge cache, latency | CloudFront with Shield Standard (implicit), cache policy, `PriceClass_100` (WEB-P-21, 23, 24)                                                                                                            | Node IPs exposed, no cache                                    | S36.12 CloudFront switch on in prod (section 11.2)                                                  |
| HTTP to HTTPS, TLS floor             | `viewer_protocol_policy = redirect-to-https`, `TLSv1.2_2019` (WEB-P-30, 31)                                                                                                                              | Port 80 answered nothing for static hosts                     | S36.9                                                                                               |
| Headers                              | Terraform response headers policy (CSP, COOP, COEP, CORP, HSTS preload) against the repository's six; live set unknown (WEB-P-34)                                                                        | Six headers only                                              | S19.12 snapshot and baseline                                                                        |
| Logs                                 | CloudFront access logs kept 365 days (`base.tfvars:4-9`), WAF logs 60 days (WEB-P-28, 39)                                                                                                                | 3 days of logs in prod                                        | S36.13, S36.15 (Object Lock archive, 365 days), WEB-FR-52                                           |
| Alarms                               | 5xx over 1 percent for a minute, origin latency over 200 ms, request flood at or above 1000 a minute, anomaly detection, WAF alarms (`static_alarms.tf`, `anomaly_detection_alarms.tf`) (WEB-P-40 to 42) | No flood or drop alert                                        | S36.11, WEB-FR-53                                                                                   |
| Slack                                | Chatbot channels for alarms and pipeline state (WEB-P-50 to 52)                                                                                                                                          | GitHub issues only                                            | S36.17, WEB-FR-51                                                                                   |
| Dashboards                           | `website-dashboard` CloudWatch module (WEB-P-53)                                                                                                                                                         | No shared dashboard                                           | S36.18, S36.19 (Perses)                                                                             |
| Origin DR                            | Replica bucket in `eu-west-1`, origin group failover on 500 and 502 (`main.tf:6-20`, `replication.tf:53-70`) (WEB-P-48); `docs/availability.md` says there is no failover                                | Zone outage means rebuild                                     | P-D7 accepted exception: stale-if-error (S36.12), RTO and RPO record (S36.44), WEB-NFR-16           |
| `www`                                | CNAME to apex, both are aliases of the distribution, no redirect (`dns/main.tf:35-41`) (WEB-P-37)                                                                                                        | Open question OQ-3                                            | Answered: serve both, no redirect (WEB-FR-50)                                                       |
| Runbooks and target                  | `incident-response.md` and `monitoring.md` are AWS-centric; no availability target (WEB-P-58, 61)                                                                                                        | Stale on day one                                              | S19.13, S36.44                                                                                      |
| Cost                                 | Infracost on infrastructure pull requests; CloudFront egress (WEB-P-56)                                                                                                                                  | No egress line                                                | S36.40, WEB-NFR-15                                                                                  |

### 11.2 CDN replacement analysis (P-D1)

What the CDN gave today, and what replaces it in the amended plan:

| CDN function                  | Replaced by                                                                                                       | Where it is delivered        | Residual                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| Edge caching                  | CloudFront in front of the cluster edge, a Pulumi switch (`cloudfront.enabled`), on in VilnaCRM prod, off on-prem | S36.12, WEB-FR-45, WEB-FR-46 | On-prem and the test zone have no cache: all traffic reaches the node                                  |
| Global latency                | Same switch (`PriceClass_100`, as today)                                                                          | S36.12                       | The test zone is single-region; TTFB is measured from three regions (T19.6.5)                          |
| DDoS absorption               | Shield Standard comes with CloudFront                                                                             | S36.12                       | Without the switch the node IPs are exposed; the in-cluster rate limit is the only protection          |
| WAF                           | Coraza with the OWASP Core Rule Set in blocking mode, in the cluster edge; no AWS WAF resource                    | S36.7                        | The `api` host passes TLS through and is not inspected; not a website concern                          |
| Rate limit                    | Per-IP limit at least as strict as 10000 per 5 minutes                                                            | S36.8                        | Behind CloudFront the edge sees CloudFront addresses unless it trusts the client-address header (R-19) |
| Geo block                     | GeoIP list that keeps `RU`                                                                                        | S36.8                        | Same client-address dependency as the rate limit                                                       |
| HTTP to HTTPS                 | Port 80 redirect on the edge; `redirect-to-https` on CloudFront                                                   | S36.9, S36.12                | None                                                                                                   |
| TLS minimum                   | TLS 1.2, HTTP/2 on the edge; the distribution policy                                                              | S36.9, S36.12                | HTTP/3 stays off                                                                                       |
| Compression                   | static-web-server at the origin (Q8) and brotli at CloudFront                                                     | S36.12, WEB-FR-15            | Q8 still unproven                                                                                      |
| Origin failover               | stale-if-error at CloudFront for cached pages; DNS failover otherwise                                             | S36.12, P-D7                 | A page not in the cache is lost during an outage; RTO and RPO recorded and signed (S36.44)             |
| Cache invalidation on release | Not needed if class 2 stays `max-age=0, must-revalidate` and CloudFront honours origin cache directives           | WEB-FR-46                    | If CloudFront ignores them, a release is stale until the TTL ends; tested                              |

The decision recorded by the org: D2's "CloudFront may be added later" is taken up now. In prod the
cutover is a CloudFront origin switch (the alias moves to the new distribution whose origin is the
cluster edge, the old distribution stays unchanged for 14 days). Where CloudFront is off the
cutover remains a DNS switch. AWS WAF is not used on the new distribution.

### 11.3 Gates and previews that change because of the parity decisions

- Decision D3 is now (b): previews exist, so the sandbox workflows are removed after S36.20 and not
  without a replacement (epics T19.9.1).
- The old `deploy.yml` smoke was effectively off; the new prod post-sync smoke and the one-minute
  probes are on (WEB-FR-41).
- The visual suite's Playwright image becomes a verify Job image, so its digest is pinned and its
  baselines are the same ones the pull-request checks use.

### 11.4 Header baseline: what is unknown

`config/security-headers.json` is the repository policy. The Terraform policy differs and may not
be live. The parity audit found that a CSP with `connect-src 'self'` and one analytics host would
block `https://api.vilnacrm.com` (the sign-up GraphQL call, `NEXT_PUBLIC_GRAPHQL_API_URL`), so one of
the two is not what visitors receive. COEP `require-corp` would block cross-origin resources that
send no CORP header. S19.12 settles this by a snapshot and a decision per header (WEB-FR-49).

### 11.5 Items that need a live check before the switch

1. Which response headers are live: `curl -I` of `/`, a 404 path and a hashed asset on apex and
   `www`, and the distribution's response headers policy.
2. Whether `enable_waf`, alarms and access logging are on in prod (`base.tfvars:31-33` sets them
   true and `prod.tfvars` does not override them).
3. Whether the canary alarm is permanently in alarm.
4. Whether the origin group failover works in practice.
5. Whether Shield Standard protection is relied on (implicit with CloudFront).
6. Whether an AAAA record exists for apex and `www` (the distribution has IPv6 on; the Terraform
   creates no AAAA record, so IPv6 is probably unreachable today).

Before the origin switch, task T19.12.1 of S19.12 captures the evidence of checks 1 to 3 and the DNS
answers of check 6 in `docs/header-snapshot-2026-12.md`: the header snapshot and the response headers
policy (1), the WAF web ACL JSON and the logging setting of `get-distribution-config` (2), and the
state history of the canary alarm (3). S19.6 depends on S19.12, so the switch cannot run without
them. S11.3 is only the later gate that destroys the frozen stack at day 14; it captures nothing.

## 12. Gaps added to the plan by the parity audit

| Proposed                                                   | Gap                                                                                                                                 | Evidence                                 |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| S19.10 website deployed-origin suite (5 days)              | The old release path ran e2e, visual, k6, Lighthouse and the content check; the new path ran none of them against the deployed site | Section 2 item 4; section 11.1           |
| S19.11 website publish quality target (2 days)             | Unit, mutation and lint ran on the exact released commit                                                                            | `batch_unit_mutation_lint.sh`            |
| S19.12 live header snapshot and baseline (2 days)          | CSP, COOP, COEP, CORP of the live site are unknown and may be lost                                                                  | Section 11.4                             |
| S19.13 website runbooks and availability objective (1 day) | AWS-centric runbooks, no target, a wrong availability statement                                                                     | `docs/availability.md`, `docs/runbooks/` |
| S19.6 amended (1 day)                                      | The switch is now an origin switch and waits for the parity stories                                                                 | Org epics S19.6                          |
| Size check                                                 | E19 is now 32 planned days across 14 stories; this bundle adds S28.3-W (1) and S20.2 (2)                                            | Epics file totals                        |

## 13. Egress and traffic assumptions

Nothing in the repository or the parity audit measures the site's traffic or egress. The cost
ledger of the org plan has no internet egress line (WEB-P-56). The website needs three numbers to
fill it: bytes served per page view (the Lighthouse transfer size per route, already measured by the
`lighthouserc*.js` budgets), page views a month (from the CloudFront access logs of the last twelve
months, which must be exported before the logs expire), and the share served from the CloudFront
cache. WEB-NFR-15 turns this into a recorded estimate; until the logs are read the estimate is
unquantified and no budget claim is made.
