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
- Retention of prior release assets: a visitor can keep an older page open across a release,
  and that page still requests the hashed chunks of its own build. So the image root also holds
  the hashed `_next/static` files of earlier releases. The build copies them from the
  previously promoted image into the new one and records one entry per retained release in a
  manifest inside the image (the release, its release date and the moment it stopped serving
  pages; the retained chunks themselves are in the image listing). That moment is
  no earlier than the last response from the replicas of the release, which is the completion
  of the rollout of its successor (all replicas of the old release gone, Argo Rollouts status
  Healthy at 100%), not the promotion of the successor: the canary runs after promotion and
  old replicas keep answering during it. A step that watches the rollout (T19.7.3) records the
  completion time; the next build writes it into the manifest as the end-of-service moment of
  the release (except the last S3 release, which stays open-ended until the DNS switch; see
  limit (2) below). Sets whose release stopped serving pages more than 14 days ago
  are dropped, but only the paths that no current or retained release references (a
  content-hashed file shared with a retained release stays), unless the release is one of the two most recent previous releases. The window
  is therefore measured from the end of service of a release, not from its release date, and
  is never fewer than the two previous releases; it covers the supported client lifetime (a
  browser tab left open). Hashed names do not collide across releases, and
  the allow-list filter applies to the retained files like any other. A replica of any release
  therefore answers 200 for the chunks of every earlier release in the window, during and
  after a rollout. `maxUnavailable: 0` alone does not give this.
- Promotion is a compare-and-swap. Two builds can copy from the same promoted predecessor,
  and the later promotion would then drop the chunks that the earlier one added. So each build
  records the predecessor digest it copied from, and promotion fails when the current promoted
  digest differs from that record; the build must then re-run from the new promoted image.
  Promotion also runs in a single serialised concurrency group (no cancellation of a running
  promotion), so the comparison and the swap cannot interleave.
- Limits of retention. (1) It is backward only. The deploy is an Argo Rollouts canary (section
  1), so while it runs a page served by a new replica can request a chunk of the new release
  from a replica of the previous one, which does not hold it. This forward window lasts for
  the canary steps only; it is recorded as an accepted residual risk (R-16) and not removed,
  because the platform rollout uses a canary (section 1) and this plan does not replace it.
  (2) The first image has no promoted predecessor, so it is seeded: it holds the `_next/static`
  sets of the S3 releases still inside the window (taken from the S3 bucket or the retained
  artifacts of earlier builds, as the expected list below defines), one manifest entry each with its end-of-service moment (the S3 deployment of its
  successor), and it is built from the same commit as the last S3 release. The last S3
  release still serves through CloudFront until the DNS switch, so its entry is open-ended in
  the first image; the cutover records the switch moment, and the first build after the switch
  writes it into the manifest as that release's end of service, so its 14 days start at the
  switch. The pre-switch check (WEB-FR-33)
  proves that the assets of that release (current CloudFront `index.html`) and the seeded
  assets of the earlier S3 releases answer 200 through the new path. The expected list of S3
  releases and their `_next/static` sets does not come from the image and does not depend on
  the current bucket contents alone. Each S3 deploy records its release's `_next/static` set at
  deploy time (an S3 release manifest written by the last S3 deploys, kept outside the
  image); for releases deployed before that recording starts, a one-off reconstruction builds
  the set from the S3 deploy history and the retained build artifacts, which are an explicit
  input. The list is filtered by the retention window, and the check compares it with the
  image retention manifest (which records release entries, not chunk sets), the image listing
  (chunks) and the assets served through the new path; the switch is blocked when an
  in-window S3 release has no entry in the image retention manifest or any of its chunks is
  missing from the image listing or the served assets, whether or not the bucket still lists it. (3) A rollback is a roll-forward: the
  earlier commit is rebuilt on top of the current promoted image, so the newer chunks stay in
  the retained sets. Redeploying an older digest is not used for a release rollback; if the
  controller reverts a canary to the older digest, that digest lacks the newer chunks, pages of
  the newer release get 404 for them, and this is recorded as part of R-16. The DNS rollback of
  the switch (frozen S3 stack) is covered separately: during the rollback window each promoted
  release also uploads its `_next/static` set additively to the frozen S3 bucket (immutable
  hashed paths only, no delete, `index.html` and every other HTML document untouched), so a
  rollback to S3 still serves the chunks of pages opened on the new releases; a failed upload
  is the residual risk R-18. (4) `verify-edge-allowlist` completeness over
  `out/` does not cover retained sets, so the listing test of T19.3.5 is their gate. The
  predecessor digest is recorded in the image provenance, the build needs read access to the
  promoted image in the registry, and the image size measurement includes retained-set growth.
- Rejected: shipping all of `out/` and blocking by rules (default-allow, regresses #383); a
  shared asset store (a new stateful dependency that the fail-closed image listing cannot
  check).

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
  the build of the image; the exceptions are the build mode below and, until S19.8b, the flags
  endpoint and the optional legacy GraphQL endpoint, which stay build-time and exempt from
  `lint-runtime-config` (W-9, T19.1.6).
- Until the DNS switch the production site is still the `out/` export published to S3 by
  CodePipeline, and that path never runs the pod init step. So the init script has a build
  mode that renders the production values into `out/` for the S3 artifact (same schema, same
  serialiser). The build mode reads the production values from `.env.production`, which keeps
  them, and only for this mode, until S19.9 removes the mode; the values are not inlined into
  the bundle. It runs after `lint-runtime-config` has checked the plain `out/`. The build mode
  is removed with the CloudFront path in S19.9. S19.1 can then land before the switch without shipping neutral
  defaults to the live site.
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
  unchanged because the rendered appearance is unchanged (the runtime block changes the HTML
  source, so the visual regression check stays); Lighthouse and load numbers may move slightly with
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
  unavailable state; A1-false: optional legacy GraphQL endpoint, OQ-5). In S19.8a (P3) the legacy endpoint is a
  build-time variable like the flags endpoint; S19.8b moves both to runtime config.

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
  the old deploy action; rollback is the reverse; 14-day frozen stack, which the promote workflow keeps current with the
  additive `_next/static` upload of each promoted release (W-2, R-18). Human-only.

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
| R-16 | An older open page requests hashed chunks that a new image no longer holds, so a new replica answers 404 | Retention of prior release assets (W-2); listing and rollout tests (T19.3.5, T19.5.2). Residual, accepted: during the canary a page of the new release can request a new chunk from a replica of the previous release, and a revert to an older digest lacks the newer chunks; the canary steps are short, a failed chunk fails only that load, and release rollback is a roll-forward |
| R-17 | S19.1 lands before the switch and the S3 build ships neutral runtime defaults to the live site | Build mode of the init script renders production values into `out/` (W-4, T19.1.5) |
| R-18 | During the rollback window the additive `_next/static` upload of a promoted release to the frozen S3 bucket fails, so a DNS rollback to S3 answers 404 for the chunks of pages opened on that release | The upload is a step of the promote workflow that fails visibly and is retried; it is idempotent (immutable hashed paths); the rollback runbook checks the upload record of every release since the switch. Residual, accepted: a release whose upload cannot be completed leaves a short 404 window for its open pages after a rollback |
