---
stepsCompleted:
  - step-01-init
  - step-02-requirements
  - step-03-traceability
inputDocuments:
  - ./research-546-k8s-static-web-server-2026-12-06.md
  - ./brief-546-k8s-static-web-server-2026-12-06.md
  - specs/issue-307-k8s-native-platform/prd.md (VilnaCRM-Org/bootstrap-infrastructure#311)
workflowType: prd
status: Final
---

# PRD - website on Kubernetes with static-web-server (E19, website#546)

Prefix: `WEB-FR` and `WEB-NFR`. Each requirement names the org FR or NFR it refines. Org
numbering is from `specs/issue-307-k8s-native-platform/prd.md` in
VilnaCRM-Org/bootstrap-infrastructure#311. Stories are in the
[epics file](./epics-546-k8s-static-web-server-2026-12-06.md).

## Functional requirements

### A. Runtime configuration (S19.1)

| Id | Requirement | Acceptance | Org |
| --- | --- | --- | --- |
| WEB-FR-1 | One image digest shall serve test and prod. Environment-specific values (GraphQL endpoint, api origin for Sentry trace targets, Sentry DSN and sample rate, analytics id; the flags endpoint joins the schema in S19.8b) shall be supplied at start, never at build. Until the DNS switch the S3 artifact is still published by CodePipeline without the init step, so the init script has a build mode that writes the production values (kept in `.env.production` for this mode only, until S19.9) into `out/` for that artifact. WEB-FR-4 checks the neutral `out/` before the build mode runs; this render, after the gate, for the S3 artifact is the transitional exception to WEB-FR-4 until S19.9. A second, staged exemption covers the flags endpoint and, when A1 is false, the legacy GraphQL endpoint: until S19.8b moves them into the runtime schema they are still build-time values and the gate exempts them (T19.1.6); the exemption ends with S19.8b. | The same digest passes the same Playwright journey with two runtime configurations | FR-61 |
| WEB-FR-2 | Runtime values shall reach the browser as an inline JSON data block present in every exported HTML document, read synchronously, validated by a schema, with safe defaults. Operator-supplied values shall be serialised HTML-safe (`<`, `>`, `&`, U+2028 and U+2029 escaped) so no value can close the script element or inject markup. No fetched config file. | Unit test over the reader; rendering test with a hostile value such as `</script>`; Lighthouse mobile floor unchanged | FR-61 |
| WEB-FR-3 | An init step shall render the block into an emptyDir copy of the site and fail non-zero, naming the variable, when a required value is missing or invalid. It shall never start the server on partial configuration. | Container test for each failure | FR-61, NFR-14 |
| WEB-FR-4 | A build gate shall fail when `out/` contains an environment-specific value or a continuous-deployment header variable; it runs on the neutral `out/`, before the transitional build mode of WEB-FR-1 (an exception until S19.9; the flags and legacy GraphQL endpoints are exempt until S19.8b, WEB-FR-1). The two `NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_*` variables shall be removed. | Seeded-value test turns the gate red | FR-61 |
| WEB-FR-5 | Build-time constants (languages, policy URLs, contact address, canonical `SITE_ORIGIN`) shall stay build-time. | Existing SEO and env specs unchanged | FR-61 |

### B. Local development (S19.2)

| Id | Requirement | Acceptance | Org |
| --- | --- | --- | --- |
| WEB-FR-6 | Local start through the platform Tiltfile shall serve the site at `website.localhost`. | Playwright against that host | FR-55, FR-61 |
| WEB-FR-7 | A lint shall fail on a hard-coded environment domain in source, chart and values, with a recorded allow-list for the canonical origin artifacts. | Seeded-domain test | FR-61 |

### C. Generated server configuration (S19.3)

| Id | Requirement | Acceptance | Org |
| --- | --- | --- | --- |
| WEB-FR-8 | One generator shall emit the static-web-server configuration from `config/routes.json`, `config/security-headers.json` and a new `config/serving-policy.json` (allowed directories, files and extensions, cache classes, 404 parameters). Output shall be deterministic and committed; a check mode shall fail CI on any hand edit or stale output. | Generator tests; drift check | FR-61 |
| WEB-FR-9 | Route rewrites shall equal today's ROUTE_MAP: `/`, `/en`, `/en/`, `/en/docs/api`, `/en/docs/api/`, `/swagger`, `/swagger/`. `/offline` stays unmapped: it is excluded from the generated rewrite sources and requests for `/offline` return the 404 shape, while `/offline.html` is served. Every rewrite target shall exist in the export. | Live requests including `/offline`; minimality check | FR-61 |
| WEB-FR-10 | The served root shall contain only allow-listed files (fail-closed by construction): allowed directories with allowed extensions, plus the exact root files. No source map, no unexported JSON, no dotfile except `.well-known/security.txt`. The root also holds the hashed `_next/static` files of earlier releases inside the retention window, so an older open page still gets its chunks (ADR W-2). The window is 14 days measured from the moment a release stopped serving pages, and never fewer than the two previous releases. For a Kubernetes release that moment is no earlier than the last response from its replicas, which is the completion of its successor's rollout (all old replicas gone, Argo Rollouts status Healthy at 100%), not the promotion of the successor; it is recorded in the image manifest. The one exception is the last S3 release: it still serves through CloudFront until the DNS switch, so its retention is open-ended until then and its 14 days start at the switch, even though the first Kubernetes image is promoted earlier. Promotion is a compare-and-swap: each build records the predecessor digest it copied from, promotion is refused when the current promoted digest differs (the build re-runs from the new promoted image), and promotion runs in one serialised concurrency group, so concurrent builds cannot drop chunks. | Image listing test equals the allow-list plus the retained sets; rollout test; promotion test: a promotion from the current predecessor succeeds and a stale-predecessor promotion is refused | FR-61, NFR-14 |
| WEB-FR-11 | Percent-escaped URIs and dot segments shall return the 404 and never be decoded to a file. Rejection happens before decoding, so an encoded spelling of an allow-listed file (such as `/%73w.js`) is also the 404, at the edge when the edge fallback is selected because the server decodes it. | Table of hostile URIs, including an encoded allow-listed name, against the direct server (every row the 404 shape when the fallback is not selected; recorded but not required when the edge fallback is selected, where the server may serve `/sw.js` with 200), and through the edge in every case (every row the 404 shape) | FR-61 |
| WEB-FR-12 | Every rejected path shall return the synthetic 404: status exactly 404, `text/html; charset=utf-8`, `cache-control: public, max-age=60` and six security headers; for GET, a non-empty branded body containing `Page not found - VilnaCRM` and a robots `noindex` meta; for HEAD, the same status and headers (including content-type) and no body. Never 500, never the SPA shell with 200. | Shape test; `smoke-response-shape.sh` | FR-61 |
| WEB-FR-13 | The six security headers shall be present on 200, 304 and 404 responses of every path class. A configuration that cannot be parsed shall stop the server (no pass-through). | `lint-headers` over live responses | FR-61, NFR-14 |
| WEB-FR-14 | Cache classes shall be set by the server: `/_next/static/**` `public, max-age=31536000, immutable`; every other allowed path `public, max-age=0, must-revalidate`; conditional requests answered with 304. | Live header test per class | FR-61 |
| WEB-FR-15 | Text responses shall be compressed with no regression of the Lighthouse transfer budgets. | `make lighthouse-desktop`, `lighthouse-mobile` | project Lighthouse floors |

### D. Gates (S19.4, S19.9)

| Id | Requirement | Acceptance | Org |
| --- | --- | --- | --- |
| WEB-FR-16 | `verify-edge-allowlist` shall check the generated configuration and the image root: completeness over `out/`, minimality of rewrite targets. | Pass on a real export; fail on a missing file | FR-61 |
| WEB-FR-17 | `lint-headers` shall assert the same policy baseline over real responses of the running image (page, asset, 404, HEAD, and a conditional GET with the server's validator that returns 304 with all six headers and the applicable cache directive), keeping the minimum-denied-feature rule. | Fail on a missing or weakened header, including on the 304 | FR-61 |
| WEB-FR-18 | `lint-prod-guardrails` shall gain assertions over the generated configuration (B2, D2) in S19.3 and S19.4, beside B and D; B and D retire only after the frozen stack is destroyed (S19.9). G shall change in the same reviewed PR that removes the sandbox workflows. | Bats cases for each assertion | FR-61, FR-76 |
| WEB-FR-19 | Each case of `cloudfront-routing.test.ts` and `cloudfront-security-headers.test.ts` shall have a named counterpart (a generator test, a live-server test, or a recorded not-applicable reason such as the fail-open catch) before those files are removed. | Parity table in the story | FR-61 |
| WEB-FR-20 | The smoke advisories (headers, cache-control, noindex) shall become blocking for in-cluster hosts in S19.4 and for the production origin only after the switch (T19.9.3). | `make smoke-prod` red on a missing directive | FR-54 |

### E. Image, chart and delivery (S19.5, S19.7)

| Id | Requirement | Acceptance | Org |
| --- | --- | --- | --- |
| WEB-FR-21 | The `production` image stage shall be static-web-server from a registry the Docker policy accepts, digest-pinned, non-root, read-only root, port above 1024, built for amd64 and arm64. | `lint-docker-policy`; container test | FR-39, FR-40, NFR-14, NFR-25 |
| WEB-FR-22 | The test stacks (e2e, visual, a11y, memory-leak, load, Lighthouse) shall run against that same image. | Suites green; baselines unchanged | NFR-25 |
| WEB-FR-23 | Images shall be built, signed and attested by the org `service-publish.yml` (digest, cosign, SBOM, provenance); `ci.yml`, `publish.yml`, `promote.yml` shall call the org reusable workflows. `release-provenance.yml` is superseded. | Verify by digest in a render fixture | FR-35, FR-36, FR-46 |
| WEB-FR-24 | `deploy/chart` shall consume the `vilna-service` library chart: Chart.yaml, values, schema, local, test and prod values, `release.yaml` (written only by the org App), thin templates, helm-unittest. Two replicas in prod, one in test. | helm-unittest; admission fixtures | FR-41, FR-43, FR-45, NFR-28 |
| WEB-FR-25 | Probes shall use the server's health path; PodDisruptionBudget, spread, requests and limits inside the platform estimate; default-deny network policy with ingress only from the edge and observability, DNS egress only. | Render tests | FR-29, FR-43, NFR-19 |
| WEB-FR-26 | HTTPRoutes shall serve the apex and `www` (and test twins) and one parallel host for the cutover. The test environment shall answer `X-Robots-Tag: noindex` as an HTTP response header on HTML and non-HTML responses, set by a chart filter or a server header rule. | Route render test; header test on a page and an asset | FR-22 |
| WEB-FR-27 | The pod shall expose Prometheus metrics or the chart shall document the edge-derived series, so the standard error-ratio and p95 recording rules work. | Metric series present in a k3d run | FR-50, NFR-26 |
| WEB-FR-28 | A Tilt fragment shall build the `production` stage and port-forward to `website.localhost`. | `tilt ci` in the local platform | FR-55 |
| WEB-FR-29 | The scheduled uptime check shall stay an out-of-cluster workflow with the alert issue; a failing probe shall raise the alert. | `tests/bats/uptime_workflow.bats` plus a failing-probe case | FR-54 |

### F. Flags (S28.3-W, S19.8a, S19.8b)

| Id | Requirement | Acceptance | Org |
| --- | --- | --- | --- |
| WEB-FR-30 | The site shall evaluate flags with the OpenFeature web SDK and the GO Feature Flag web provider at the flags endpoint from runtime config. The flags endpoint is a build-time variable in S19.8a and moves to the runtime config in S19.8b. The code default of every flag is off; an unreachable relay shall not block render. | Jest and Playwright with the relay down | FR-52, FR-75 |
| WEB-FR-31 | The sign-up path shall call the Kubernetes user API only when `user-service.k8s-exposure` is on for the session. Off means route disabled: under A1-true the existing unavailable state; under A1-false the optional legacy GraphQL endpoint (a build-time variable in S19.8a, the runtime config from S19.8b). | Playwright for on and off, per A1 outcome | FR-75 |
| WEB-FR-32 | `deploy/flags/test.yaml` and `prod.yaml` shall exist and pass `flags-lint`. | Lint | FR-52 |

### G. Cutover and retirement (S19.6, S19.9, S20.2)

| Id | Requirement | Acceptance | Org |
| --- | --- | --- | --- |
| WEB-FR-33 | Before the switch an asset check shall confirm every hashed asset referenced by the CloudFront `index.html` returns 200 from the in-cluster origin, and that the `_next/static` assets of the S3 releases still inside the retention window, with which the first image is seeded (WEB-FR-10, ADR W-2), also return 200 through the new path. The expected S3 releases and their sets come from a source outside the image that does not rely on the current bucket contents alone: the `_next/static` set of each S3 release recorded at deploy time (an S3 release manifest written by the last S3 deploys), plus a one-off reconstruction for earlier releases from the deploy history and the retained build artifacts, filtered by the window. They are compared with the image retention manifest (release entries), the image listing (chunks) and the served assets; an in-window S3 release without its manifest entry, or a chunk of it missing from the image listing or the served assets, blocks the switch, as does any missing asset. | Asset check run, including the negative cases of an in-window S3 release left out of the image and of a chunk absent from the bucket listing but recorded for its release | FR-74 |
| WEB-FR-34 | The probe set (every route of `config/routes.json` except the recorded exemption `/offline`, which probes as `/offline.html`; one request per minute in prod) shall exist as a k6 scenario kept in the repository. | k6 run | FR-54, FR-74 |
| WEB-FR-35 | The sandbox workflows go per D3. `deploy.yml` is disabled at the switch (the rollback re-enables it) and removed, with the CloudFront function files, only after a human confirms the frozen stack is destroyed. Each removal updates every gate and test that names the removed file, in a code-owner-reviewed PR. | Grep evidence; guardrail, `secrets_scanning.bats`, `apply_branch_ruleset.bats` runs | FR-71, FR-74, FR-76 |
| WEB-FR-37 | Every Dockerfile base (dev, build, production) shall come from a registry other than ECR and Docker Hub, digest-pinned; the ECR mirror script and ADR 0014 shall be updated or retired accordingly. | `lint-docker-policy`; CI image builds | FR-40 |
| WEB-FR-36 | The ui-toolkit tarball shall be signature- and provenance-verified before install in CI. | Tampered tarball fails | FR-62 |

## Non-functional requirements

| Id | Requirement | Measure | Org |
| --- | --- | --- | --- |
| WEB-NFR-1 | No downtime at the switch or on release, and no 404 for a hashed asset of an earlier release still open in a browser. Accepted residual risk (R-16): during a canary step a page of the new release may get 404 for a new chunk from a replica of the previous release, and a controller revert to an older digest lacks the chunks of the newer release; a release rollback is a roll-forward | Probe record; rollout with `maxUnavailable` 0; rollout asset test in k3d (earlier-release pages must pass; the forward and revert cases are recorded, not gated) | NFR-5 |
| WEB-NFR-2 | Behavioural parity: no response property listed in research 3.2 may regress | Parity table | NFR-5 |
| WEB-NFR-3 | Supply chain: 100 percent of image references by digest, signed, admitted | Admission fixtures | NFR-11 |
| WEB-NFR-4 | Hardening: non-root, read-only root, Pod Security restricted, default-deny network | Render and admission tests | NFR-13, NFR-14 |
| WEB-NFR-5 | Memory: two replicas fit about 0.12 GB of the platform estimate | Measured under k6 load | NFR-19 |
| WEB-NFR-6 | Portability: no AWS dependency in the image or chart | Grep gate; kind install | NFR-24 |
| WEB-NFR-7 | Multi-arch: amd64 and arm64 smoke | Matrix | NFR-25 |
| WEB-NFR-8 | Observability: metrics, JSON access logs on stdout | k3d run | NFR-26 |
| WEB-NFR-9 | Maintainability: layout identical to other deployable repos; one source for the server configuration | Layout lint | NFR-28 |
| WEB-NFR-10 | Governance: protected files changed only through code-owner review; agents never edit a gate to pass | CODEOWNERS | NFR-17 |
| WEB-NFR-11 | Licences: server and added libraries OSI-licensed | Licence list in S19.7 | NFR-31 |
| WEB-NFR-12 | Quality floors unchanged: 100 percent coverage, mutation MSI 100 for the curated scope, zero ESLint, tsc and dependency-cruiser findings, Lighthouse floors (A-5 records the helper-language deviation from NFR-29) | `.claude/react-sdlc.yml` untouched | NFR-29 |
| WEB-NFR-13 | Accessibility: the 404 body keeps its contrast (16.8:1) and the a11y gate stays green | `make test-a11y` | project |
| WEB-NFR-14 | Rollback: the frozen stack is usable for 14 days after the switch, so its inputs (both function files, `deploy.yml`) stay on `main`, and each release promoted in that window also uploads its `_next/static` set additively to the frozen S3 bucket (immutable hashed paths, HTML untouched) so a rollback still serves the chunks of pages opened on the new releases (residual R-18) | Checklist in S19.9; S19.7 upload acceptance (additive upload present, HTML untouched, failure reported) | FR-74, FR-76 |

## Assumptions and open questions

| Id | Statement |
| --- | --- |
| A-1 | A new `config/serving-policy.json` is acceptable as the third generator source. |
| A-2 | The parallel host is `web-k8s` on the apex domain (bootstrap decides). |
| A-3 | Test indexing is blocked by a response header; canonical artifacts stay unchanged. |
| A-4 | Under A1-true, exposure off equals the existing unavailable state; under A1-false it selects the legacy GraphQL endpoint (a build-time variable in S19.8a, runtime config from S19.8b). |
| A-5 | Helper scripts follow this repository's conventions (mjs and bash), not new Python, because repository rules win over the org default. |
| OQ-1 | HTTPRoute filters and probe path overrides in `vilna-service` (E7). |
| OQ-2 | Whether bootstrap provides one shared asset-check helper. |
| OQ-3 | Whether `www` redirects to the apex today. |
| OQ-4 | Digest refresh rule for ui-toolkit bump pull requests (ADR W-8). |
| OQ-5 | A1 outcome per backend decides the meaning of exposure off (A-4). |

## Traceability to the org

Complete: every org item named in the Org column of the requirement tables appears here.

| Org item | Repo requirements |
| --- | --- |
| FR-22 | WEB-FR-26 |
| FR-29 | WEB-FR-25 |
| FR-35, FR-36, FR-46 | WEB-FR-23 |
| FR-39 | WEB-FR-21 |
| FR-40 | WEB-FR-21, 37 |
| FR-41, FR-45 | WEB-FR-24 |
| FR-43 | WEB-FR-24, 25 |
| FR-50 | WEB-FR-27 |
| FR-52 | WEB-FR-30, 32 |
| FR-54 | WEB-FR-20, 29, 34 |
| FR-55 | WEB-FR-6, 28 |
| FR-61 | WEB-FR-1 to 14, 16 to 19 |
| FR-62 | WEB-FR-36 |
| FR-71 | WEB-FR-35 |
| FR-74 | WEB-FR-33, 34, 35, WEB-NFR-14 |
| FR-75 | WEB-FR-30, 31 |
| FR-76 | WEB-FR-18, 35, WEB-NFR-14 |
| NFR-5 | WEB-NFR-1, 2 |
| NFR-11 | WEB-NFR-3 |
| NFR-13 | WEB-NFR-4 |
| NFR-14 | WEB-FR-3, 10, 13, 21, WEB-NFR-4 |
| NFR-17 | WEB-NFR-10 |
| NFR-19 | WEB-FR-25, WEB-NFR-5 |
| NFR-24 | WEB-NFR-6 |
| NFR-25 | WEB-FR-21, 22, WEB-NFR-7 |
| NFR-26 | WEB-FR-27, WEB-NFR-8 |
| NFR-28 | WEB-FR-24, WEB-NFR-9 |
| NFR-29 | WEB-NFR-12 |
| NFR-31 | WEB-NFR-11 |
| project gates (Lighthouse, a11y) | WEB-FR-15, WEB-NFR-13 |
