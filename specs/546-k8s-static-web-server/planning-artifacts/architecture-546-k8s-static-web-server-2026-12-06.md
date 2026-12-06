---
stepsCompleted:
  - step-01-init
  - step-02-context
  - step-03-decisions
  - step-04-validation
inputDocuments:
  - ./research-546-k8s-static-web-server-2026-12-06.md
  - ./prd-546-k8s-static-web-server-2026-12-06.md
  - specs/issue-307-k8s-native-platform/architecture.md (VilnaCRM-Org/bootstrap-infrastructure#311)
workflowType: architecture
status: Final
---

# Architecture - website on Kubernetes with static-web-server

Predecessors: [PRD](./prd-546-k8s-static-web-server-2026-12-06.md),
[research](./research-546-k8s-static-web-server-2026-12-06.md).

## 1. Current and target

```text
CURRENT                                         TARGET
push main -> deploy.yml (AWS role)              push main -> publish.yml -> service-publish.yml
  -> CodePipeline -> S3                           -> ghcr image by digest, cosign, SBOM
  -> CloudFront                                   -> release.yaml (org App) -> deploy/prod
       viewer-request  routing fn                 -> Argo CD, Rollout (2 replicas)
       viewer-response headers fn                 -> edge HTTPRoute -> static-web-server pod
CI tests: serve@14 on :3001 (not what prod runs)  CI tests: the same image that prod runs
```

| Aspect | Current | Target |
| --- | --- | --- |
| Artifact | `out/` in S3; Dockerfile `production` = node plus `serve` for tests | One image: static-web-server, filtered `out/`, generated configuration |
| Routing and 404 | CloudFront viewer-request function, tables inside the function | Generated server configuration, allow-list enforced by what the image contains |
| Headers | viewer-response function (target state, not on 4xx) | Server configuration, all response classes |
| Cache classes | Infrastructure repository | Server configuration |
| Environment values | Inlined at build | Init step renders an inline JSON block |
| Deploy | Push triggers CodePipeline | Digest in `release.yaml`, `deploy/prod` promotion, Rollout canary |
| Preview | S3 sandbox per pull request | None (decision D3); local k3d and Tilt, test cluster |
| Probes | Scheduled uptime workflow, post-deploy smoke | Uptime workflow kept, k6 CronJob probes, Route53 checks, Rollout analysis |
| Flags | none | OpenFeature web SDK, caller-side ladder |

## 2. Runtime view of one pod

```text
init container  (same image, shell variant)
   reads env -> validates -> copies served root into emptyDir
   rewrites the runtime block in each *.html
   fails non-zero on missing or invalid value
main container  (static-web-server, non-root, read-only root, port 8080)
   root = emptyDir, config = /etc/sws/config.toml (generated, read-only)
   health path for probes, metrics path or edge-derived series
edge (platform) terminates TLS; HTTPRoute apex, www, parallel host
```

The served root is an emptyDir because the init step must change every document. If the
measured size or start time is bad (task T19.1.5), the fallback is rendering at image build
for a fixed environment pair, which loses the one-digest property and is not preferred.

## 3. Architecture decisions

### ADR W-1 Data-driven server configuration, no request-time code

- Decision: replace the two CloudFront functions with a generated static-web-server
  configuration. The routing and header rules are data produced from three committed
  sources; nothing executes per request.
- Consequences: the "fails open on handler error" trade-off of ADR 0001 disappears; a bad
  configuration stops the server and the pod is not ready. The 10 KB quota disappears
  (assertion D retires). Allow-list semantics must be enforced differently (W-2).
- Rejected: an nginx or Caddy sidecar with request logic (new language and attack surface);
  keeping a CloudFront-style function in a Node server (runtime to patch, ADR 0001's reason
  for static hosting).

### ADR W-2 Fail-closed by construction, not by request-time test

- Decision: a static server serves whatever is in its root, the opposite of the function's
  default-deny. So the image build copies only the allow-listed set (directory plus
  extension, plus exact root files) from `out/` into the served root, and a test compares
  the image listing with the allow-list. The configuration adds rewrites, headers and the
  404 only.
- Consequences: `.map`, stray JSON and dotfiles cannot be served because they are not there.
  A new exported path that is not allow-listed disappears from the image, and
  `verify-edge-allowlist` (completeness over `out/`) fails the build, as it does today.
- Rejected: shipping all of `out/` and blocking by rules (default-allow, regresses #383).

### ADR W-3 Three sources, one generator, committed output

- Decision: `config/routes.json` (exists, generated from `pages/`), `config/security-headers.json`
  (exists) and new `config/serving-policy.json` feed `scripts/ci/generate-serving-config.mjs`
  (same style as `generate-route-manifest.mjs`), which writes the configuration and the
  branded 404 document. `make generate-serving-config` writes; `SERVING_CONFIG_CHECK=1`
  verifies, as `generate-routes` does with `ROUTE_MANIFEST_CHECK`.
- The 404 body is generated from the same constant text as today (marker, inline styles,
  colours of `darkPrimary`), so the smoke marker and the contrast stay.
- Consequences: new files under protected paths, so every implementation PR needs the code
  owner. `security-headers.json.appliedBy` is updated to name the generator.

### ADR W-4 Runtime config as an inline JSON block, rendered by an init step

- Decision: follow the crm precedent. `pages/_document.tsx` carries a data block with
  neutral defaults; the init step substitutes validated values in every document. A new
  module under `src/config/runtime` reads the block lazily and memoised; `src/config/env.ts`
  keeps only build-time values; `pages/_app.tsx` reads Sentry, analytics and the api origin
  (trace targets) from the runtime module, and the Apollo link reads the GraphQL endpoint
  (`NEXT_PUBLIC_GRAPHQL_API_URL` today) from it.
- Serialisation: the init step writes the block with an HTML-safe JSON serialiser that escapes
  `<`, `>`, `&`, U+2028 and U+2029 as unicode escapes, so a value such as `</script>` cannot
  end the data block; the schema validation runs before the write.
- Consequences: no extra request, no blocking script, CSP unaffected (data block). Tests of
  `env.ts` split in two. `NEXT_PUBLIC_*` for runtime values disappear from `.env` and from
  the build.
- Rejected: a fetched `runtime-config.json` (extra round trip on the critical path); a
  blocking `runtime-config.js` (LCP cost).

### ADR W-5 Parallel run, then retire; function files outlive the switch

- Decision: new gates and the generated configuration are added beside the CloudFront ones.
  Old gates B and D, the two function files and `deploy.yml` (disabled at the switch, because
  the rollback re-enables the old deploy action) stay until org S11.3 destroys the frozen
  stack. Sandbox workflows go with D3, together with every gate that names them.
- Consequences: for one phase the repository carries both; a maintainer deletes the old set
  in S19.9 task T19.9.6 after human confirmation of the destroy.
- Rejected: deleting the functions at S19.3 (breaks a Terraform plan fetching them from
  `main` during rollback).

### ADR W-6 Test what you ship

- Decision: the `production` Dockerfile stage becomes the shipped image; compose `prod`,
  Lighthouse, visual, a11y, memory-leak, load and e2e run against it (health command
  adapted: the server image may have no curl).
- Consequences: finds real header and routing issues before deploy; visual baselines are
  unchanged because HTML is unchanged; Lighthouse and load numbers may move slightly with
  compression, and any floor change is raise-only.

### ADR W-7 Headers in two layers if the server skips error responses

- Decision: server configuration is layer one. If check Q1 shows error responses lack
  headers, the HTTPRoute `ResponseHeaderModifier` of the website chart is layer two and the
  test asserts the pair; if both are needed the gate asserts through the edge in k3d.
- Consequences: depends on OQ-1 (chart filters).

### ADR W-8 ui-toolkit verification and bump rule

- Decision: `make lint-ui-toolkit` gains a signature and provenance check of the tarball
  (the verification identity is the ui-toolkit release workflow). A bump pull request may
  refresh `config/ui-toolkit-checksums.json` only after that check passes, by a dedicated
  workflow, never by hand to clear red.
- Consequences: changes the trust root from "a maintainer re-reviewed the release" to "the
  signed release workflow"; needs maintainer approval because the gate lives in protected
  paths. If refused, bump pull requests stay manual.

### ADR W-9 Flags in the browser

- Decision: OpenFeature web SDK with the GO Feature Flag web provider (OFREP) in
  `src/config/flags`, initialised after first paint; evaluation context is a stable
  anonymous session key; every flag defaults off. The provider choice follows the E28 record
  (S28.5); this plan is valid for the web provider.
- Consequences: relay outage leaves features dark; the sign-up submit consults the
  `user-service.k8s-exposure` flag only. Off means route disabled (A1-true: existing
  unavailable state; A1-false: optional legacy GraphQL endpoint from runtime config, OQ-5).

## 4. Mapping of CloudFront behaviour to server configuration

| CloudFront today | Target | Check |
| --- | --- | --- |
| ROUTE_MAP rewrite | `advanced.rewrites` generated from the `config/routes.json` entries except `/offline` (excluded from the rewrite sources, so `/offline` returns the 404 shape and `/offline.html` is served), plus trailing-slash variants | live GET; live `/offline` is 404 |
| ALLOWED_DIRS, FILES, EXTENSIONS | image root content (W-2) | listing test |
| Unsafe URI rejection | server path normalisation, proven by table (Q3) | hostile URI table |
| Synthetic 404 builder | error page generated from one constant (including the `noindex` meta), kept outside the served root so it is not a 200 page at its own URL (Q5) | shape test |
| `max-age=60` on the 404 | header rule on the error page | live header |
| Six headers inline on the 404 and on responses | header rules `**` plus layer two if needed | `lint-headers` |
| Fail-open `catch` | none (data only) | config parse failure test |
| 10 KB quota | none | assertion D retired later |
| S3 error document `404.html` | `/404.html` stays a normal 200 document | route test |

## 5. Gates after migration

| Gate | Phase 1 (additive, S19.3 to S19.5) | Phase 2 (after S11.3, S19.9) |
| --- | --- | --- |
| `lint-headers` | CloudFront check kept; new `lint-headers-live` runs on the image or pinned binary (page, asset, 404, HEAD, conditional GET returning 304) | CloudFront half removed |
| `verify-edge-allowlist` | runs on generated configuration plus image | file renamed only if the Makefile and bats follow |
| `lint-prod-guardrails` | add B2 (generated config present, deterministic, coverage pinned) and D2 (generator output size and drift) | remove B, D, edge Jest layer pin replaced by generator layer pin; G inverted; E and F unchanged |
| `test-unit-edge` | keeps CloudFront cases and `public/sw.js` | CloudFront cases removed after parity table |
| `smoke-prod` | advisories blocking for in-cluster hosts; warnings stay on the production origin until the switch; `--expect-noindex` targets the test host | blocking on the production origin |
| `lint-docker-policy` | covers the new base | unchanged |
| `lint-placeholders` | unchanged | unchanged |

## 6. Delivery and platform contract

- Repository layout (strategy 4.2): `deploy/chart` (Chart.yaml with the library dependency,
  values, schema, local, test, prod, `release.yaml`, thin templates, tests), `deploy/flags`,
  `deploy/Tiltfile`, workflows `ci.yml`, `publish.yml`, `promote.yml`. The existing
  per-check workflows stay.
- No application secrets: the site has none (the DSN is public by design), so there is no
  `sealed/` content; the directory exists only if the layout lint requires it.
- Namespace `website`, label `vilna.io/tier=service`, policy-controller included.
- Network: ingress from `edge` and `observability` only; egress DNS only. Browsers, not the
  pod, call the flags host.
- Cutover (strategy 5.5): website image reachable on the parallel host; asset check; TTL
  drop; one Pulumi change replaces the CloudFront alias with the edge records and disables
  the old deploy action; rollback is the reverse; 14-day frozen stack. Human-only.

## 7. Risks

See research section 10 (R-1 to R-9). Additional design risks:

| Id | Risk | Mitigation |
| --- | --- | --- |
| R-10 | Server image has no shell, so the init step cannot run in it | Use the variant with a shell, or a separate init image digest-pinned; decided in T19.1.5 |
| R-11 | Init copies the site on every start; slow start under Spot interruption | Measure; startup probe budget sized from the measurement |
| R-12 | `/en` rewrite versus directory | Q2 first; regression spec named after #333 |
| R-13 | Compression changes Lighthouse numbers | Raise-only floors; measure before and after |
| R-14 | Two parallel gate sets drift | Phase 1 parity table; one story owns removal |
| R-15 | Flag provider choice may change in S28.5 | Web code behind one module; tests mock the provider interface |
