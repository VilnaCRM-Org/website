---
stepsCompleted:
  - step-01-init
  - step-02-context
  - step-03-decisions
  - step-04-validation
  - step-05-parity-amendment
inputDocuments:
  - ./research-546-k8s-static-web-server-2026-12-06.md
  - ./prd-546-k8s-static-web-server-2026-12-06.md
  - specs/issue-307-k8s-native-platform/architecture.md (VilnaCRM-Org/bootstrap-infrastructure#311), ADR-15 and ADR-27 to ADR-36
workflowType: architecture
status: Final
---

# Architecture - website on Kubernetes with static-web-server

Predecessors: [PRD](./prd-546-k8s-static-web-server-2026-12-06.md),
[research](./research-546-k8s-static-web-server-2026-12-06.md).

Amended on 2026-12-07 for same-or-better capability: ADRs W-10 to W-15 and risks R-19 to R-26 are
new; sections 1, 5 and 6 and ADR W-5 are corrected (previews now exist, the cutover is an origin
switch, and WAF and a CDN are used).

Amended again on 2026-12-08 (round 14, parity audit against website-infrastructure): ADR W-16 and
risks R-27 and R-28 are new; ADRs W-2, W-10, W-11 and W-13, risk R-16 and R-20, sections 1, 4 and 5
and the alarm successor table of section 4 are extended.

Amended a third time on 2026-12-08 (round 15, owner principles P1 to P5): ADRs W-17 to W-22 and
risks R-29 to R-36 are new; ADR W-10 (layers 2 and 3), W-2 (shadow canary and Experiment rules),
W-3 (the sources), W-9 (variants and kill), W-12 (compression and HTTP/3) and W-16 are amended;
risk R-20 is rewritten; sections 1, 4, 5 and 6 are extended. The platform pieces belong to the org
plan under provisional story ids (S36.45 to S36.50, S28.6, S28.7); this file describes the website's
consumer side only.

## 1. Current and target

```text
CURRENT                                         TARGET
push main -> deploy.yml (AWS role)              push main -> publish.yml -> service-publish.yml
  -> CodePipeline: unit+mutation+lint             -> quality target (make ci-quality) on the commit
     deploy to staging, healthcheck,              -> ghcr image by digest, cosign, SBOM
     Lighthouse+leak, e2e+k6 (local               -> release.yaml (org App) -> test: Argo CD, Rollout
     containers), release                         -> test: shadow canary, deployed-verify on GitHub
  -> S3 -> CloudFront (WAF, geo, limit)           -> deploy/verify -> deploy/prod -> Rollout canary
       viewer-request  routing fn                 -> edge (Coraza, limit, GeoIP) -> pod
       viewer-response headers fn                 -> prod: CloudFront (switch) -> edge -> pod
PR: S3 sandbox + comment                        PR: pr-<n> namespace in test + comment
CI tests: serve@14 on :3001 (not what prod runs)  CI tests: the same image that prod runs
```

| Aspect                    | Current                                                                                                                   | Target                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artifact                  | `out/` in S3; Dockerfile `production` = node plus `serve` for tests                                                       | One image: static-web-server, filtered `out/`, generated configuration                                                                                                                                                    |
| Routing and 404           | CloudFront viewer-request function, tables inside the function                                                            | Generated server configuration, allow-list enforced by what the image contains                                                                                                                                            |
| Headers                   | viewer-response function (target state, not on 4xx)                                                                       | Server configuration, all response classes                                                                                                                                                                                |
| Cache classes             | Infrastructure repository                                                                                                 | Server configuration                                                                                                                                                                                                      |
| Environment values        | Inlined at build                                                                                                          | Init step renders an inline JSON block                                                                                                                                                                                    |
| Deploy                    | Push triggers CodePipeline                                                                                                | Digest in `release.yaml`, `deploy/prod` promotion, Rollout canary                                                                                                                                                         |
| Rollback                  | Emergency swap of the CloudFront origins to the previous build in minutes, no rebuild (`rollback.tf`, `origin_change.py`) | Roll-forward through the pipeline; the org's `service-rollback.yml` restores the previous digest within one Argo sync plus the rollout, at most 10 minutes, no deployed-verify run (W-16)                                 |
| Test gates                | Unit, mutation and lint on the commit; the other suites on local containers (memlab skipped in CodeBuild)                 | Quality target on the commit (W-10); shadow canary with the `deployed-verify` run on GitHub-hosted runners against the deployed origin (W-17, W-18); nightly full suites on GitHub, stress and spike in cluster           |
| Preview                   | S3 sandbox per pull request                                                                                               | `pr-<n>` namespace in the test cluster, comment with the URL (W-11, decision D3 is (b))                                                                                                                                   |
| Probes                    | Scheduled uptime workflow, post-deploy smoke (off unless a variable is set), CloudWatch canary every 8 hours              | Uptime workflow kept, one probe a minute with content markers, an in-cluster smoke metric at every canary step, Route53 checks, Rollout analysis with probe fallback                                                      |
| Edge security             | AWS WAF (managed rules including the IP reputation list, rate limit 10000, RU geo block); GET and HEAD only               | Coraza with the OWASP Core Rule Set, an IP-reputation feed, rate limit, GeoIP block in the cluster edge; GET and HEAD only, other methods 405 with `Allow` (W-13)                                                         |
| CDN                       | CloudFront (cache, Shield Standard, TLS 1.2, redirect)                                                                    | CloudFront as a Pulumi switch in prod, off on-prem (W-12)                                                                                                                                                                 |
| Logs, notices, dashboards | CloudFront logs 365 days; Chatbot to Slack; CloudWatch dashboard                                                          | Locked archive 365 days; Alertmanager and Argo CD Notifications to Slack; Perses dashboards as code (W-13)                                                                                                                |
| Flags                     | none                                                                                                                      | OpenFeature web SDK, caller-side ladder                                                                                                                                                                                   |
| Canary and abort          | Staging distribution reached by a header, release swaps the origins; no automatic abort                                   | Shadow canary in test and prod: one canary replica, a token-guarded header route, the GitHub suite against it, then weights 5, 25 and 50 with metric analysis; any failure aborts and the stable ReplicaSet serves (W-18) |
| A/B and kill              | none                                                                                                                      | Feature-level experiments in the flags with a forced-variant header and a kill that reverts to control in at most 2 minutes; optional version-level Experiment (W-19)                                                     |
| QA agents                 | none                                                                                                                      | Hooks only: synthetic marker, registry, read-only content script, kill dispatch (W-20); the agent logic is in the team-lead plugin                                                                                        |
| Routing source            | `ROUTE_MAP` in a function, `routes.json` for the manifest, tables elsewhere                                               | `config/routes.json` is the single routing source and a lint proves every consumer agrees (W-21)                                                                                                                          |
| Compression               | CloudFront brotli at the edge                                                                                             | Pre-compressed brotli and gzip siblings served as is, no request-time compression (W-21)                                                                                                                                  |
| Protocol and speed        | HTTP/2 at CloudFront; no TTFB or real-user record                                                                         | HTTP/3 at CloudFront, TTFB targets measured by the probes, real-user Web Vitals with consent, raise-only budgets (W-22)                                                                                                   |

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
  the hashed `_next/static` files of earlier releases. The build copies them from the image at the lineage head (the digest in `release.yaml` on `main`) into the new one and records one entry per retained release in a
  retention manifest inside the image: the release, its release date, the moment it stopped
  serving pages and its chunk index, the sorted list of the hashed `_next/static` paths that the
  release references. The image listing holds only the combined set, so it cannot say which
  release owns which path; the chunk index of each entry is the durable per-release record that
  the pruning below relies on. That moment is
  no earlier than the last response from the replicas of the release, which is the completion
  of the rollout of its successor (all replicas of the old release gone, Argo Rollouts status
  Healthy at 100%), not the promotion of the successor: the canary runs after promotion and
  old replicas keep answering during it. A step that watches the rollout (T19.7.3) records the
  completion time; the next build writes it into the manifest as the end-of-service moment of
  the release (except the last S3 release, which stays open-ended until the origin switch; see
  limit (2) below). After a rollback of prod by `service-rollback.yml` the watcher records the end of service of the rolled-back release at the completion of the rollback rollout, and resets the end of service of the restored release to the completion of the later roll-forward rollout, because the restored release serves again in between and its earlier record is superseded. Sets whose release stopped serving pages more than 14 days ago
  are dropped with their entries, but only the paths that no current or retained release references (a
  content-hashed file shared with a retained release stays): the build takes the union of the chunk
  indexes of the current build and of every retained entry and deletes only the paths of an expired
  index that lie outside that union, unless the release is one of the two most recent previous releases. The window
  is therefore measured from the end of service of a release, not from its release date, and
  is never fewer than the two previous releases; it covers the supported client lifetime (a
  browser tab left open). Hashed names do not collide across releases, and
  the allow-list filter applies to the retained files like any other, and the listing test compares
  the image listing with the allow-listed current files plus that union plus the `.br` and `.gz` siblings of those paths (any other unindexed path, an indexed path that is missing and a sibling without its original all fail). A replica of any release
  therefore answers 200 for the chunks of every earlier release in the window, during and
  after a rollout. `maxUnavailable: 0` alone does not give this.
- Promotion is a compare-and-swap on the lineage head, the digest in `release.yaml` on `main`. Two builds can copy from the same predecessor, and the later promotion would then drop the chunks that the earlier one added. So each build records the predecessor digest it copied from, and promotion fails when the digest in `release.yaml` on `main` differs from that record; the build must then re-run from the new lineage head. The lineage head, and not the digest that prod currently serves, is the predecessor and the retention source: after a rollback of prod by `service-rollback.yml` (W-16) prod serves an older digest and `deploy/prod` points at an earlier commit, while `main` still holds the newest image with the chunks of every retained release, so the next build copies from it.
  Promotion also runs in a single serialised concurrency group (no cancellation of a running
  promotion), so the comparison and the swap cannot interleave.
- Limits of retention. (1) It is backward only. The deploy is an Argo Rollouts canary (section
  1), so while it runs a page served by a new replica can request a chunk of the new release
  from a replica of the previous one, which does not hold it. This forward window lasts for
  the canary steps only; it is recorded as an accepted residual risk (R-16) and not removed,
  because the platform rollout uses a canary (section 1) and this plan does not replace it.
  (2) The first image has no promoted predecessor, so it is seeded: it holds the `_next/static`
  sets of the S3 releases still inside the window (taken from the S3 release inventory, the deploy-time record plus the one-off reconstruction of T19.3.9, as the expected list below defines), one manifest entry each with its chunk index and its end-of-service moment (the successor is the next release that reached visitors (with staged CloudFront origins, the default, its `release` action succeeded; with staging off, its upload completed, because the upload replaces the live files), and with staged origins an execution that uploaded but failed before `release` never served and is never a successor, its end time is never a bound, and the rule moves on to the next release that reached visitors: the completion of that successor's `release` action; where that time is unavailable, the end time of that successor's CodePipeline execution, which is never earlier than its `release` action; where no upper bound is known either, the release is not pruned by the time window until a bound is recorded by the reconciliation or a backfill, and the successor's deploy start time is never used), and it is built from the same commit as the last S3 release. The last S3
  release still serves through CloudFront until the origin switch, so its entry is open-ended in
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
  image retention manifest (release entries, each with its chunk index), the image listing
  (the combined chunk set) and the assets served through the new path; the switch is blocked when an
  in-window S3 release has no entry in the image retention manifest or any chunk of its recorded set is
  missing from the chunk index of its entry, the image listing or the served assets, whether or not the bucket still lists it. The old
  deploy action still pushes S3 releases until the switch, so the runbook freezes it before the final
  check (T19.6.3): the S3 trigger is paused and in-flight runs drain, so no S3 release can reach visitors between the
  passing check and the alias move. After the freeze the image is rebuilt by the seed import (T19.3.5) so that it holds every in-window S3 inventory entry, and the inventory is reconciled against the pipeline execution history before the seed and before the final check (T19.3.9): a deployed release without an entry blocks until it is backfilled. (3) An ordinary rollback is a roll-forward: the
  earlier commit is rebuilt on top of the lineage head (the image in `release.yaml` on `main`), so the newer chunks stay in
  the retained sets. Redeploying an older digest is not used for a release rollback; if the
  controller reverts a canary to the older digest, that digest lacks the newer chunks, pages of
  the newer release get 404 for them, and this is recorded as part of R-16. The one sanctioned redeploy of an older digest is the rollback of prod by the org's `service-rollback.yml` (ADR W-16), which accepts that residual until the roll-forward lands. The rollback of
  the switch (frozen S3 stack) is covered separately: during the rollback window each promoted
  release also uploads its `_next/static` set additively to the frozen S3 bucket (immutable
  hashed paths only, no delete, `index.html` and every other HTML document untouched), so a
  rollback to S3 still serves the chunks of pages opened on the new releases; a failed upload
  is the residual risk R-18. (4) `verify-edge-allowlist` completeness over
  `out/` does not cover retained sets, so the listing test of T19.3.5 is their gate. The
  predecessor digest is recorded in the image provenance, the build needs read access to the
  promoted image in the registry, and the image size measurement includes retained-set growth.
- Shadow canary and Experiment (round 15, W-18, W-19). The canary replica serves the new release only to requests that carry the shadow token while users keep getting the stable one, so no user page of the new release exists before the 5 percent step. A release aborted before any user weight gets the abort completion as its end of service, harmless because only shadow traffic opened its pages, and never counts toward the two-release minimum; the end of service of the stable release does not change, and its chunks stay in the lineage head (the digest in `release.yaml` on `main`) like those of any promoted release, so the next build still holds them. A release aborted at 5, 25 or 50 percent served pages for that step, and its end of service is the completion of the abort, recorded by the rollout watcher of T19.7.3 as it records a rollback. During a version-level Experiment the new image already holds the stable release's chunks through the lineage head; the stable variant is the unchanged stable ReplicaSet and does not hold the new chunks, which is safe because the cookie-sticky route sends a variant's pages and chunks to the same ReplicaSet; each variant has its own manifest entry and end of service, and a variant that loses ends by the roll-forward of limit (3), whose image holds both, so its end of service is the completion of that rollout; the only exposure is the guardrail-breach end (R-34). The rules of this paragraph add no new way to drop a chunk: the pruning still deletes only paths outside the union of every retained index.
- Pre-compressed siblings (round 15, W-21). A retained file keeps its `.br` and `.gz` siblings, the chunk index lists the original paths only, and the listing test expects the siblings of every compressible original and no sibling without one.
- Rejected: shipping all of `out/` and blocking by rules (default-allow, regresses #383); a
  shared asset store (a new stateful dependency that the fail-closed image listing cannot
  check).

### ADR W-3 Three sources, one generator, committed output

- Decision: `config/routes.json` (exists, generated from `pages/`, and since round 15 the single routing source, W-21), `config/security-headers.json`
  (exists) and new `config/serving-policy.json` (the non-routing policy: no route, W-21) feed `scripts/ci/generate-serving-config.mjs`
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
- Until the origin switch the production site is still the `out/` export published to S3 by
  CodePipeline, and that path never runs the pod init step. So the init script has a build
  mode that renders the production values into `out/` for the S3 artifact (same schema, same
  serialiser). The build mode reads the production values from `.env.production`, which keeps
  them, and only for this mode, until S19.9 removes the mode; the values are not inlined into
  the bundle. It runs after `lint-runtime-config` has checked the plain `out/`. The build mode
  is removed with the CloudFront path in S19.9. S19.1 can then land before the switch without shipping neutral
  defaults to the live site.
- Rejected: a fetched `runtime-config.json` (extra round trip on the critical path); a
  blocking `runtime-config.js` (LCP cost).

### ADR W-5 Parallel run, then retire; function files outlive the origin switch

- Decision: new gates and the generated configuration are added beside the CloudFront ones.
  Old gates B and D, the two function files and `deploy.yml` (disabled at the switch, because
  the rollback re-enables the old deploy action) stay until org S11.3 destroys the frozen
  stack. Sandbox workflows go together with every gate that names them, but only once the
  previews of ADR W-11 work, because decision D3 is now (b) and a removal before that loses
  the per-pull-request URL.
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
- Round 15 (W-19, W-20): the same module evaluates multi-variant experiment flags (`experiment: true`) with the control as the code default, honours the forced-variant header without storing the variant, re-evaluates every 30 seconds while the tab is visible so that a kill reaches an open page, and sends the synthetic marker in the evaluation context. A static export has no server runtime, so a variant is applied after hydration; an experiment may not shift the layout above the fold (R-33).
- Consequences: relay outage leaves features dark; the sign-up submit consults the
  `user-service.k8s-exposure` flag only. Off means route disabled (A1-true: existing
  unavailable state; A1-false: optional legacy GraphQL endpoint, OQ-5). In S19.8a (P3) the legacy endpoint is a
  build-time variable like the flags endpoint; S19.8b moves both to runtime config.

### ADR W-10 Three test-gate layers for the website (ADR-32)

- Decision: (1) `publish.yml` passes the quality target `make ci-quality` (a new aggregate of
  `ci-lint`, `ci-test` and `ci-mutation`, the three checks of today's `batch_unit_mutation_lint.sh`)
  to the org `service-publish.yml`, which runs it on the exact commit and refuses to publish on
  failure or on a missing key. `make ci` is not used: its prod-side half would run twice. (2) The website declares its deployed verification in the `verify:` block of the chart, which
  renders a Rollout AnalysisTemplate (a metric provider plugin of org S36.46, because the Job provider cannot return Inconclusive) that dispatches the org
  workflow `deployed-verify.yml` on GitHub-hosted runners: Playwright e2e and visual, the accessibility
  route scans, Lighthouse desktop and mobile, memlab, a k6 smoke and the content check
  `scripts/ci/check-deployed-content.mjs` run there and not in the cluster (round 15, W-17). The suites
  read their target from an environment variable or a workflow input (the Playwright base URL, the lhci
  url list, the k6 host, the memlab base URL) so the pull-request defaults (`http://prod:3001`) stay.
  Any red or timed-out run makes the `deploy/verify` status failure, aborts the Rollout and blocks
  `deploy/prod`. (3) In test and in prod the Rollout is a shadow canary (W-18) whose analysis also holds
  a read-only in-cluster smoke (`make smoke-prod` plus the content check) as a second metric, and one
  probe a minute (the k6 probe set, status and marker) runs through the public path; a failing probe
  during a canary aborts it. Nightly, a scheduled GitHub workflow runs the full suites against test, and
  the stress and spike k6 profiles stay an in-cluster Job addressed to the Service because they exceed
  the per-IP edge limit (W-17).
- Consequences: the runner images are pinned by digest in the GitHub workflow and not in
  `values-test.yaml`, which carries no test-only digest (round 15 drops the earlier plan to pin them
  there); their bases must satisfy `lint-docker-policy` like the main image (WEB-FR-37). The visual
  baselines are valid because the Playwright image is the one the pull-request checks use. Releases take
  longer by the run time (WEB-NFR-17), which is why the rollback by the org's `service-rollback.yml`,
  which runs no deployed-verify run, is the emergency path (W-16). The content check is the one script
  reused by the deployed-verify run, the smoke metric, the probes, the preview comment, the asset check
  and the QA agents (W-20), so there is one definition of "the site is correct": status 200, `<html lang>`,
  `__NEXT_DATA__.page` and a non-default runtime block, derived from `config/routes.json`.
- Rejected: running `make ci` on publish (duplicates the prod-side suites); an in-cluster verify Job with browsers (superseded by W-17); running the suites only
  on pull requests (today's weakness); one monolithic image with every browser and tool (size and
  patching); retrying a failed memlab run until green.

### ADR W-11 Previews in the test cluster replace the S3 sandboxes (ADR-28)

- Decision: the website chart has `values-preview.yaml` (one replica, test runtime configuration,
  noindex header rule, no secrets). The Argo CD ApplicationSet pull-request generator of S36.20
  renders it into `pr-<n>` namespaces (7 days from the last push with the timer reset on every push, recreated on the next push after expiry, deleted on close, at most the configured cap) from the image the
  pull request published; the generator posts the comment, and the content check result is added to
  it. The sandbox workflows and everything that names them are removed only after a preview has
  run end to end (T19.9.1). The cap is a value, not a constant, and the org generator owns it: this ADR proposes the 95th percentile, over the last 90 days, of the number of same-repository pull requests that had a push in the trailing 7 days, sampled hourly (measured by T19.5.11), and a first-in-first-out queue holds the pull requests over it. The 7-day lifetime and the measured per-repository cap differ from org ADR-28 and S36.20, which set 72 hours and a cap of 3 shared by crm and website; the org decides the TTL, the shared or per-repository cap and the node budget (readiness open item 11).
- Consequences: the org plan budgets about 0.5 GB more memory on the test node for both frontends together at its cap of 3 (ADR-28); the website's own figure is one replica per slot, about 0.06 GB (WEB-NFR-5 gives about 0.12 GB for two replicas, measured under k6 by T19.7.5), so its previews take about 0.06 GB times the configured cap, crm's slots are the org's to add, and a cap above 3 is checked against the node budget (WEB-NFR-17) before it is proposed;
  previews pass the same edge protections, so a preview host needs rate limit headroom for the
  Lighthouse and e2e runs of its own pull request; there is no demo-login seam to carry (the site
  has no login).
- Rejected: keeping the S3 sandboxes (AWS-bound); no previews (loses the clickable URL); a fixed cap of 3
  with a 72 hour TTL (weaker than today's sandbox, which lives 7 days from its last push and has no cap).

### ADR W-12 Origin switch behind CloudFront; the origin contract (ADR-15 amended, ADR-27)

- Decision: in VilnaCRM prod the website is served through CloudFront (a Pulumi values switch,
  `cloudfront.enabled`) whose origin is the cluster edge, and the cutover moves the aliases of apex and
  `www` to the new distribution while the old one stays as the rollback. Where the switch is off the
  cutover is the DNS change of the earlier plan. The website contract with the distribution is: the
  origin accepts the origin host name the distribution sends, in addition to the public hosts, with
  an HTTPRoute for it; cache directives stay as the three classes of the research (class 2 revalidates, so
  no invalidation is run on release); a stale-if-error allowance is added at the distribution cache
  policy (the window is recorded in `docs/serving.md`); the origin serves pre-compressed brotli and gzip files
  (W-21) and the distribution passes that encoding through and never encodes it again; HTTP/3 is on at the
  distribution (W-22); the visitor address arrives in a header that the edge
  trusts only from the CloudFront ranges.
- Consequences: the asset check of WEB-FR-33 runs against the new distribution on the test-zone host
  as well as the parallel host; the old pipeline stays alive for the 14-day rollback; the ADR
  W-2 retention window is unchanged because CloudFront may hold an old HTML page for a short
  time (class 2) and its chunks must still be served.
- Rejected: AWS WAF on CloudFront (ADR-27); importing the old distribution; a plain DNS switch in
  prod (loses cache, DDoS cover and origin-outage cover).

### ADR W-13 Edge protection, logs, notices and dashboards are integrated, not rebuilt (ADR-27, 29 to 31)

- Decision: the website does not run its own WAF, limiter, log shipper or dashboard. It owns the
  tests that prove the platform pieces work for its hosts: the false-positive set (WEB-FR-47)
  that must pass in detection and in blocking mode; a limit test with the k6 smoke and average
  profiles under the 10000 per 5 minutes limit and the stress profile in cluster; a reputation-feed test (a listed test address gets 403, a `deployed-verify` run carrying a valid shadow token and the probes are never blocked by the reputation block or the rate limit, the exemption being by token and never by address (WEB-FR-47, W-20), the loaded feed has its bogon ranges removed and the block applies only to the resolved client address, and a failed refresh keeps the last good list; the feed is the org's pick, OQ-12); a method test (a POST, PUT, PATCH, DELETE, OPTIONS and TRACE each get 405 or 403 and never 200 through the edge, with `Allow` asserted only on a server-generated 405, from an explicit method rule that S36.7 is asked for (every method routed to the server, OPTIONS denied by the Core Rule Set rule), because the Core Rule Set default `tx.allowed_methods` is `GET HEAD POST OPTIONS`; the six headers on those answers come from the layer that generates them, the gateway response-header filter, or CloudFront's response headers policy when CloudFront is on, and are dropped from the row where a layer cannot add them); an HTTP to HTTPS and
  TLS scan of every public host; the log line check (host, status, trace id, no body or token) and
  the archive count; the alert rule table with the old alarm names; the chart switches that enable
  the per-service dashboard and the Slack subscriptions. The 404 and header behaviour of the server
  stays as in W-1 and W-7.
- Consequences: a platform change that breaks the website shows up as a website test failure; a
  WAF rule update or a change of the reputation feed needs the false-positive set re-run.
- Rejected: a second WAF in the website pod; website-specific exemptions by IP.

### ADR W-14 Header baseline from a live snapshot, and `www` served beside the apex

- Decision: before the origin switch a human takes the snapshot of the live headers and the
  distribution's response headers policy (the AWS read needs credentials an agent never holds),
  stores them in `docs/`, and the diff against `config/security-headers.json` is decided row by row.
  Headers that are kept are added to the JSON policy, the generator and the `lint-headers` baseline
  (tighten-only); headers dropped carry a reason. A Playwright spec asserts that the sign-up call to
  the API host and the analytics script are not blocked by the final CSP. `www` and the apex serve the same
  content with no redirect, as today, and both are routed and both are CloudFront aliases.
- Consequences: the six-header policy may grow; COEP and CORP values are decided with the
  cross-origin resources in mind; a redirect from `www` stays an owner decision.
- Rejected: copying the Terraform policy without a snapshot (it may not be live and its CSP may block
  the sign-up call); adding a `www` redirect silently.

### ADR W-15 Availability record for a one-node origin (ADR-33)

- Decision: the origin runs as two website pod replicas (prod values, T19.5.2) on the platform's
  one k3s node. A pod loss is covered by the second replica; a node loss is not. One node is the
  owner's budget decision P-D7 (ADR-33, accepted; adding nodes is rejected in this budget), and its
  signature in S36.44 is the open item; this record is written for that one-node case. What it gives up (the replica
  bucket and failover on 500 and 502) is written next to what it gets (stale-if-error at the
  distribution, DNS failover, two replicas on one node, the rollback path), with the RTO and RPO and the
  monthly availability figure, in the record of S36.44, and `docs/availability.md` is corrected. The
  owner signs before any flag above 5 percent.
- Consequences: no silent acceptance; a page that is not in the CloudFront cache is unavailable during an
  origin outage until DNS failover completes (about 2 minutes by the org estimate).
- Rejected: keeping the S3 replica for the website only (cloud-bound, a second delivery path).

### ADR W-16 Emergency rollback on the org rollback path (NFR-33)

- Decision: besides the roll-forward of W-2, a maintainer can restore the previously promoted digest with the org's `service-rollback.yml` (org FR-47, S8.8), so that 100 percent of the pods serve it within one Argo sync plus the rollout, at most 10 minutes from the decision (WEB-FR-55). Today the project `ci-cd-website-prod-rollback` (`rollback.tf`, `origin_change.py` with `ROLLBACK=true`) does the same in minutes for the origins of the distribution. The website adds no workflow of its own and no writer of `release.yaml`: a maintainer dispatches `service-rollback.yml` with a previous `prod/*` tag, the org App resets `deploy/prod` to that tag, Argo CD syncs the earlier `release.yaml` (under 3 minutes in the org plan), the App sets `deploy/prod=failure` on the rolled-back commit and opens a `hold-prod` issue. The older digest passed the shadow canary and the deployed-verify run when it was promoted, so no run happens. `release.yaml` on `main` is untouched, so it stays the lineage head that the compare-and-swap of W-2 compares with, and the roll-forward builds on the image that holds the chunks of the rolled-back release. The bound holds only if the rollout of the older digest does not walk the canary steps and their analysis again; whether `service-rollback.yml` skips them (for example `promote --full`, or the Rollout `rollbackWindow`) and triggers an Argo CD refresh is OQ-13 on the org plan. An Argo Rollouts abort holds the stable ReplicaSet only while a canary runs and changes no spec; an undo changes the spec, but Argo CD self-heal reverts it while `release.yaml` at the ref names the failed digest. So neither is a rollback of a completed release, and neither is used.
- Follow-up: the `hold-prod` issue and `deploy/prod=failure` on the bad commit block promotion until a human closes the hold; the roll-forward is a fix or revert commit through the full pipeline, built on the lineage head. The rollout watcher of W-2 records the end of service of the rolled-back release at the completion of the rollback rollout and resets the end of service of the restored release to the completion of the later roll-forward rollout. The release runbook has the entry, and a drill on the prod Application before the origin switch (T19.13.5) records the time from the decision to 100 percent of the pods serving the previous digest.
- Consequences: the older digest lacks the chunks of the newer release, so a page of the newer release that is still open can get 404 for a new chunk until it is reloaded; this is the residual R-16 and it lasts until the roll-forward is promoted (R-27). With CloudFront on, class 2 documents revalidate, so the distribution serves the previous HTML after the rollout without an invalidation. If no fast org path holds, WEB-P-18 stays weaker and is listed as an accepted exception for the owner.
- Rejected: a roll-forward only (the shadow canary and the deployed-verify run of about 30 minutes, slower than today's minutes); a website dispatch of `promote.yml` with an emergency flag (a second writer path next to the org rollback, while the org App is the only writer of `release.yaml`); an Argo Rollouts abort or undo (above); a human commit to `release.yaml` (only the org App writes it).

### ADR W-17 GitHub-first deployed verification (P1)

- Decision: every browser and load suite of the website runs on GitHub-hosted runners, on pull requests, on publish, as the deployed verification and nightly. The cluster runs no browser and no load suite, with one exception below. The `verify:` block of the chart renders a Rollout AnalysisTemplate whose metric is a provider plugin (owned by org S36.46, provisional; the Job provider cannot express Inconclusive, because a provider error becomes Error and aborts the Rollout) that dispatches the org workflow `deployed-verify.yml` through the org App (`workflow_dispatch`) with the target host, a reference to the shadow token secret, the image digest, the Rollout name and the profile (`test` or `prod`), polls the run, and records the run URL as the measurement: Running while the run is in progress, Successful on `conclusion=success`, Failed on `failure`, `cancelled`, `timed_out` or a missed deadline, and Inconclusive when GitHub is unreachable, the dispatch is refused or a poll errors (`inconclusiveLimit: 0`), which pauses the Rollout and never passes it. A second metric, the in-cluster smoke (content check and headers, no browser; it may stay on the Job provider), must also pass, so a GitHub outage cannot promote anything. The website supplies the `@deployed` and `@prod-safe` spec tags, the two profile files (suites and deadlines for `test`, `prod` and `nightly`), and the runner images (`Playwright.Dockerfile`, `MemoryLeak.Dockerfile`, `src/test/load/Dockerfile`, the Lighthouse step), built by its own `ci.yml` and pinned by digest in its call of `deployed-verify.yml`, not in the chart. The run links its reports in the commit status and in the Argo CD Notifications message. The runner minutes are a line of the cost ledger of S36.40.
- Nightly: a scheduled workflow calls `deployed-verify.yml` with profile `nightly` against test and runs everything except stress and spike; a red run opens or updates one issue.
- Stress and spike stay an in-cluster Job, and this is the one exception. Why: (1) they exceed the per-IP limit of the edge (10000 requests in 5 minutes, WEB-FR-47), so a GitHub-hosted runner would get 429, and its address range is shared and changes, so an exemption is not acceptable (no IP exemption without an owner decision); (2) their purpose is the capacity of the pods, and sending a spike through CloudFront and the Coraza edge would load the shared edge and the WAF log for nothing; (3) they are nightly and never in the release path, so a GitHub outage does not touch them. The Job is a CronJob of the `verify.nightly` profile in the `website` test namespace: its own service account, a network policy that allows only the Service of the namespace, a k6 image built by `ci.yml` from `src/test/load/Dockerfile` (the same image as the workflow) and pinned by digest in `deploy/verify/nightly.yaml`, one profile at a time under a deadline, and the report posted by the org status step. OQ-18 asks the org to confirm it; a standing in-cluster runner was rejected because it is a standing second trust boundary.
- Consequences: the website depends on GitHub for promotion (R-29), bounded by the Inconclusive rule and the second metric; the emergency rollback of W-16 does not use GitHub for a verification. Browser memory leaves the test node, which shrinks R-20. The suites become workflow inputs, so the pull-request defaults stay.
- Rejected: keeping the in-cluster verify Job with browsers (memory on the test node, a second reporting path, and the P1 principle); a self-hosted runner in the cluster; treating Inconclusive as a pass or as an abort (the owner's rule is that it pauses).

### ADR W-18 Shadow canary with automatic abort (P2)

- Decision: the website Rollout uses the Argo Rollouts Gateway API traffic-router plugin in test and in prod, with these steps in order: `setCanaryScale` to one replica with no user weight; `setHeaderRoute` (the route declared in `trafficRouting.managedRoutes`) for the internal header `x-vilna-shadow-verified: 1`, which the gateway sets only after it validates the token, to the canary only; the analysis of W-17 against the canary through the public edge with the shadow header (test: the `@deployed` specs; prod: the read-only `@prod-safe` subset) plus the in-cluster smoke; `setCanaryScale` with `matchTrafficWeight: true`; `setWeight` 5, 25 and 50, each with metric analysis (error ratio, p95, the probe fallback under low traffic) and the smoke; then 100 percent. A failure of any analysis aborts the Rollout and the stable ReplicaSet keeps serving, which is the automatic rollback, and sets the `deploy/*` status to failure, notifies Slack and opens a GitHub issue; in prod the abort follows org FR-47: the App resets `deploy/prod` to the previous `prod/*` tag, so the Rollout spec returns to the stable digest, then sets `deploy/prod=failure` on the aborted commit and opens the `hold-prod` issue, and `release.yaml` on `main` stays the lineage head (WEB-FR-10, 55). Until the origin switch (S19.6) the prod shadow analysis targets the parallel host. The prod smoke Job of WEB-FR-41 and T19.10.7 becomes the smoke metric of every step. The step list is the same in test, and prod promotion still needs `deploy/verify` from test.
- Shadow token: the gateway validates `x-vilna-shadow` against the Secret (ext-auth or a Coraza rule, org S36.45) and always strips any client-supplied `x-vilna-shadow` and `x-vilna-shadow-verified`; on a valid token it sets `x-vilna-shadow-verified: 1`, and the header route matches only that internal header, so a rotation changes no spec. The token is a rotating secret held in the cluster and in the GitHub environment secrets, rotated at least every 30 days by the org (S36.45). A request without the token, with a wrong one, or with a client-sent internal header and no valid token is routed as user traffic. The shadow, synthetic and variant headers are added only to requests for the website hosts (the variant header also to the relay host) by a host-scoped request fixture; Lighthouse and memlab cannot scope headers, so they run through a runner-local forward proxy in the workflow that adds the shadow, synthetic and variant headers only to requests for the website hosts (plus the relay host for the variant header); the runs also set `vilna_synthetic=qa-agent`, and the cross-origin check asserts that no third-party request carries `x-vilna-shadow`, not that no cross-origin request happens. The website holds a reference only; the access log of the server records no request header; no report, probe or log line holds the value. Shadow responses are never stored by a shared cache: the header is in the CloudFront cache key or the route bypasses the cache (OQ-15), so a shadow request cannot be answered with a user's cached page, which would be a false pass, and a canary page cannot reach users.
- Capability check: that the plugin supports the steps is proven first (T19.14.1, OQ-14), with the fallback of a chart HTTPRoute that matches the internal header `x-vilna-shadow-verified` and points at the canary Service.
- Optional GET mirroring (S36.49): where `RequestMirror` and `setMirrorRoute` are supported, a share of real GET and HEAD requests is mirrored to the canary and its 5xx ratio is an extra signal before any user weight; responses are discarded. It suits this static site and is never used for services with writes. If the check fails there is no mirroring and no gap, because the header-route tests remain.
- Retention interplay: see W-2, "Shadow canary and Experiment". The old-chunk rules hold: the canary serves the new release only to shadow requests, an abort before user weight gets the abort completion as its end of service and never counts toward the two-release minimum, and an abort at a weight step ends service at its completion. The residual R-16 for the weight steps is unchanged.
- Consequences: one more replica (about 0.06 GB) runs in test and prod during a rollout; a rollout takes longer by the shadow analysis; a flaky `@deployed` spec now blocks a release, so the flake gate of the pull-request lane applies to it.
- Rejected: manual blue and green; weight steps alone (real users are then the test); mirroring for services with writes; a static shadow header with no token.

### ADR W-19 Experiments with a kill (P3)

- Decision: feature-level A/B uses GO Feature Flag multi-variant flags marked `experiment: true` (W-9, amended), each with its metadata in git and the control as the code default. A kill sets the flag's default to the control variant, by the guardrail alert's `flag-kill` PR, by the `flag-kill.yml` dispatch (org S28.7) that the org App makes for the QA agents or a maintainer makes, or by a human; the target is at most 2 minutes from the dispatch to the relay serving control (the App auto-merges after `flags-lint`, the relay polls at most every 30 seconds), measured by a drill, plus at most 30 seconds for an open page, which re-evaluates while visible. Version-level A/B is optional: an Argo Rollouts Experiment step runs the stable and the new ReplicaSet with cookie-sticky header routes, a guardrail analysis and an automatic end. The new image already holds the stable release's chunks through the lineage head (W-2), and the stable variant does not hold the new chunks, which is safe because the cookie-sticky route keeps a variant's pages and chunks on one ReplicaSet; a winner completes the rollout, a loser ends by the roll-forward of W-2 limit (3), and a guardrail breach ends the Experiment at once with the residual R-34.
- Forced variant: the gateway in front of the relay validates the token as for the shadow route and strips `x-vilna-variant` otherwise; a relay extension or a targeting rule maps the validated header into the evaluation context (org S28.6, OQ-19).
- Consequences: variants appear after hydration, so every experiment is reviewed for layout shift (R-33); the version-level path needs the cache rule of OQ-15 and the chunk-superset check of T19.15.5, so it is built only when an experiment needs it (OQ-16).
- Rejected: a client-only cookie test with no relay (no kill, no audit); a server-rendered variant (this site has no server runtime); an Experiment that ends by an abort alone (its pages would lose the variant's chunks).

### ADR W-20 Hooks for the QA agents; the website is read-only for them (P4)

- Decision: the agent logic belongs to the team-lead plugin of the plugins repository. The website gives hooks only. (1) A synthetic marker: the agents' browser contexts send `x-vilna-synthetic: qa-agent` and set the first-party cookie `vilna_synthetic=qa-agent`; a static page cannot read request headers, and the cookie grants nothing (A-10). With it the page loads no analytics, collects no Web Vitals, tags Sentry events and sends `synthetic: true` in the flag context. (2) The registry: the generated `experiments.json` is consumed by a spec that runs every variant through the forced-variant header. (3) The content check script is standalone and read-only. (4) Agents hold the shadow token and the synthetic read-only accounts of the `qa-agents` environment (S36.47) and are on the rate-limit allowlist by token; they hold the `flag-kill.yml` dispatch and no right to promote or roll back. (5) `qa-finding.yml` (S36.48) opens issues with the fingerprint, the experiment key, the environment, the digest and the reproduction; the fix runs through the ordinary SDLC flow.
- Consequences: no agent API on the site; the only write the browser can make is the sign-up call to the API host, and `@prod-safe` specs never make it; a guard fixture fails any prod-profile request other than GET or HEAD (R-35).
- Rejected: an agent identity by IP address; an agent endpoint on the website; a synthetic flag in the page source.

### ADR W-21 One routing source and pre-compression (P5)

- Decision: `config/routes.json` is the single routing source. The export page list, `public/sitemap.xml`, the server rewrites and the page part of the allow-list, the content-check expectations (path, language, `__NEXT_DATA__.page`), the probe set and the Lighthouse URL list are generated from it, `config/serving-policy.json` holds no route (only the structural allow-list, cache classes, 404 and compression settings); everything that names a route is generated from `config/routes.json`, and `make lint-routing-source` proves both. The manifest generator adds the fields it needs (locale, exemption with its reason, sitemap and Lighthouse flags). `config/serving-policy.json` is kept as the non-routing policy (structural allow-list, cache classes, 404 parameters, compression settings) because `config/routes.json` is itself generated from `pages/`, and a hand-kept allow-list inside a generated file would make two writers. This derives the earlier second source from the first and bounds it by a lint, instead of merging them.
- Pre-compression is the primary design and replaces the Q8 fallback. The image build writes `.br` and `.gz` siblings of every compressible file and static-web-server serves them as they are (`compression-static`) with no compression at request time. The init step rewrites the runtime block in each HTML document, so it also regenerates the siblings of those documents (a few small files; the cost is measured in T19.1.5), and a test proves that each sibling decodes to the served bytes. The S36.12 cache policy sets `EnableAcceptEncodingBrotli` and `EnableAcceptEncodingGzip`, so the origin's sibling is fetched and cached per encoding.
- Consequences: the image holds about three times the text bytes of the site and of every retained set (measured in T19.3.5); the start time grows by the HTML compression; Lighthouse transfer numbers are measured before and after and the floors stay raise-only.
- Rejected: request-time compression (CPU per request, a non-deterministic body); merging `config/serving-policy.json` into `config/routes.json`; pre-compressing HTML at build only (the init rewrite would leave stale siblings).

### ADR W-22 HTTP/3, TTFB and real-user Web Vitals (P5)

- Decision: HTTP/3 is on at CloudFront where CloudFront is on (`cloudfront.http3`, a values switch of S36.12, default true), asserted by a test; where CloudFront is off the in-cluster edge is unchanged. TTFB targets of at most 100 ms p75 on a cache hit and 300 ms p75 on an origin hit are measured by the one-minute probes, which run outside the cluster, from the three regions of T19.6.5, through the public alias (k6 speaks HTTP/2, so HTTP/3 is checked separately by a pinned curl) and labelled by `x-cache`. The Lighthouse floors and script-size assertions are kept or tightened. Real-user LCP, INP and CLS are reported through the runtime analytics value only with consent and never from a synthetic visit; the LCP and INP p75 targets are proposed at 2.0 s and 150 ms on mobile and signed by the owner (OQ-17). The critical path has no blocking third-party script, defers analytics, keeps the inline runtime config and preloads subset fonts.
- Consequences: a rule alerts when the one-hour TTFB p75 exceeds a target; the real-user series feed the website dashboard; the earlier statement that HTTP/3 stays off is withdrawn.
- Rejected: leaving HTTP/3 off to match today; measuring TTFB from inside the cluster (it would miss the edge).

## 4. Mapping of CloudFront behaviour to server configuration

| CloudFront today                                                                   | Target                                                                                                                                                                                                                                                                                                                                                                             | Check                                             |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| ROUTE_MAP rewrite                                                                  | `advanced.rewrites` generated from the `config/routes.json` entries except `/offline` (excluded from the rewrite sources, so `/offline` returns the 404 shape and `/offline.html` is served), plus trailing-slash variants                                                                                                                                                         | live GET; live `/offline` is 404                  |
| ALLOWED_DIRS, FILES, EXTENSIONS                                                    | image root content (W-2)                                                                                                                                                                                                                                                                                                                                                           | listing test                                      |
| Unsafe URI rejection                                                               | server path normalisation, proven by table (Q3)                                                                                                                                                                                                                                                                                                                                    | hostile URI table                                 |
| Synthetic 404 builder                                                              | error page generated from one constant (including the `noindex` meta), kept outside the served root so it is not a 200 page at its own URL (Q5)                                                                                                                                                                                                                                    | shape test                                        |
| `max-age=60` on the 404                                                            | header rule on the error page                                                                                                                                                                                                                                                                                                                                                      | live header                                       |
| Six headers inline on the 404 and on responses                                     | header rules `**` plus layer two if needed                                                                                                                                                                                                                                                                                                                                         | `lint-headers`                                    |
| Fail-open `catch`                                                                  | none (data only)                                                                                                                                                                                                                                                                                                                                                                   | config parse failure test                         |
| 10 KB quota                                                                        | none                                                                                                                                                                                                                                                                                                                                                                               | assertion D retired later                         |
| S3 error document `404.html`                                                       | `/404.html` stays a normal 200 document                                                                                                                                                                                                                                                                                                                                            | route test                                        |
| Response headers policy of the distribution (CSP, COOP, COEP, CORP, HSTS one year) | Snapshot, decision per header, kept in `config/security-headers.json` (W-14)                                                                                                                                                                                                                                                                                                       | snapshot diff, sign-up spec                       |
| Cache policy and `/*` invalidation on release                                      | Class 2 revalidates; distribution honours origin directives; no invalidation (W-12)                                                                                                                                                                                                                                                                                                | release visible at the distribution               |
| Distribution `redirect-to-https`, `TLSv1.2_2019`, geo `RU`, WAF, rate limit        | Edge port 80 redirect, TLS 1.2, GeoIP, Coraza, limiter (W-13)                                                                                                                                                                                                                                                                                                                      | TLS scan, false-positive set, limit test          |
| Origin group failover to the replica bucket                                        | stale-if-error and DNS failover (W-15)                                                                                                                                                                                                                                                                                                                                             | origin outage drill                               |
| Allowed methods GET and HEAD (`allowed_methods`)                                   | an explicit method rule on the website hosts: every method is routed to the server, which answers 405, and the Core Rule Set method rule `tx.allowed_methods=GET HEAD` denies OPTIONS (no HTTPRoute method match, an unmatched method gets 404); through the edge 405 or 403 and never 200, `Allow` asserted only on a server-generated 405; OPTIONS at the server 405 or 204 (Q9) | hostile table method rows; `lint-headers-live`    |
| AWS managed IP reputation list (rule 2 of the web ACL)                             | IP-reputation feed at the edge, refreshed daily, 403 for listed addresses (W-13, OQ-12)                                                                                                                                                                                                                                                                                            | feed test in T19.5.10                             |
| Rollback by swapping the CloudFront origins (`rollback.tf`, `origin_change.py`)    | rollback of the previous digest by the org's `service-rollback.yml` within one Argo sync plus the rollout, at most 10 minutes (W-16)                                                                                                                                                                                                                                               | timed drill (T19.13.5)                            |
| Staging distribution reached by the `aws-cf-cd-staging` header                     | Shadow canary: one canary replica reached only with the token-guarded header route (W-18)                                                                                                                                                                                                                                                                                          | `deployed-verify` against the canary; token tests |
| CloudFront brotli at the edge                                                      | Pre-compressed brotli and gzip siblings served as is; the S36.12 cache policy sets `EnableAcceptEncodingBrotli` and `EnableAcceptEncodingGzip`, so the origin's sibling is fetched and cached per encoding (W-21)                                                                                                                                                                  | live encoding tests; listing test                 |
| HTTP/2 only at the distribution                                                    | HTTP/3 on (`http2and3`, W-22)                                                                                                                                                                                                                                                                                                                                                      | `alt-svc` and pinned curl test                    |

### Old alarm to successor (WEB-FR-53)

The table of `docs/runbooks/monitoring.md` follows this list, and T19.13.1 checks that no old alarm is
missing. A "retired" row names its reason.

| Old alarm or notification (website-infrastructure)                                                                         | Successor                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cloudfront-5xx-errors-alarm`                                                                                              | 5xx ratio over 1 percent for a minute                                                                                                                 |
| `cloudfront-origin-latency-alarm`                                                                                          | origin latency over 200 ms                                                                                                                            |
| `cloudfront-requests-flood-alarm`                                                                                          | request flood at or above 1000 a minute                                                                                                               |
| `cloudfront-requests-anomaly-detection`                                                                                    | traffic below a quarter of the same hour a week ago, and the flood rule                                                                               |
| `wafv2-country-blocked-requests`                                                                                           | country-block spike                                                                                                                                   |
| `wafv2-high-rate-blocked-requests`, `wafv2-scanning-alarm`, `wafv2-bots-alarm`, `wafv2-blocked-requests-anomaly-detection` | WAF block-spike rule (blocks by the rate limit, the Core Rule Set and the reputation feed)                                                            |
| `heartbeat-canary-2xx`                                                                                                     | failing probe                                                                                                                                         |
| S3 `s3:ObjectRemoved:*` and `s3:ObjectAcl:Put` notifications (`s3/website/sns.tf`)                                         | Argo CD OutOfSync or Degraded alert (the served state differs from the release record) and admission-denial alert for an unsigned or unadmitted image |
| `s3-objects-anomaly-detection`, `s3-requests-anomaly-detection`, `s3-4xx-errors-anomaly-detection`                         | the same two alerts for object changes, and the flood and traffic-drop rules for request volume                                                       |
| `cloudfront-staging-5xx-errors-alarm`, `cloudfront-staging-origin-latency-alarm`                                           | retired with the staging distribution; the canary analysis (WEB-FR-43) and the deployed-verify run are the successors                                 |
| `lambda-s3-*` alarms of the S3 notification Lambda and the `lambda-reports-*` alarms of the pipeline                       | retired with the Lambdas and the pipeline                                                                                                             |
| (new, no old alarm) IP-reputation list older than 48 hours                                                                 | list age alert (WEB-FR-47)                                                                                                                            |
| (new, no old alarm) Rollout paused as Inconclusive for more than 30 minutes                                                | paused-rollout alert (WEB-FR-56)                                                                                                                      |
| (new, no old alarm) probe TTFB p75 above the targets                                                                       | TTFB rule (WEB-NFR-19)                                                                                                                                |

## 5. Gates after migration

| Gate                         | Phase 1 (additive, S19.3 to S19.5)                                                                                                                                                             | Phase 2 (after S11.3, S19.9)                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `lint-headers`               | CloudFront check kept; new `lint-headers-live` runs on the image or pinned binary (page, asset, 404, HEAD, a POST answered 405, an OPTIONS answered 405 or 204, conditional GET returning 304) | CloudFront half removed                                                                         |
| `verify-edge-allowlist`      | runs on generated configuration plus image                                                                                                                                                     | file renamed only if the Makefile and bats follow                                               |
| `lint-prod-guardrails`       | add B2 (generated config present, deterministic, coverage pinned) and D2 (generator output size and drift)                                                                                     | remove B, D, edge Jest layer pin replaced by generator layer pin; G inverted; E and F unchanged |
| `test-unit-edge`             | keeps CloudFront cases and `public/sw.js`                                                                                                                                                      | CloudFront cases removed after parity table                                                     |
| `smoke-prod`                 | advisories blocking for in-cluster hosts; warnings stay on the production origin until the switch; `--expect-noindex` targets the test host                                                    | blocking on the production origin                                                               |
| `lint-docker-policy`         | covers the new base                                                                                                                                                                            | unchanged                                                                                       |
| `lint-placeholders`          | unchanged                                                                                                                                                                                      | unchanged                                                                                       |
| `ci-quality` (new aggregate) | declared as the quality target of `publish.yml`; Bats row for the new make target                                                                                                              | unchanged                                                                                       |
| verify Job suites            | run on GitHub-hosted runners against the deployed origin, dispatched by the Rollout analysis (`deployed-verify.yml`); the same suites keep running on pull requests against the local image    | unchanged; the batch scripts retire with the pipeline (S19.9)                                   |
| deployed-content check       | one script, six callers: the `deployed-verify` run, the smoke metric, the probes, the preview comment, the asset check and the QA agents (W-10, W-20)                                          | unchanged                                                                                       |
| `lint-routing-source` (new)  | added with S19.16: every consumer of `config/routes.json` agrees; the policy file lists no route                                                                                               | unchanged                                                                                       |
| compression siblings (new)   | the listing test of T19.3.5 expects `.br` and `.gz` of every compressible file; live encoding tests                                                                                            | unchanged                                                                                       |

## 6. Delivery and platform contract

- Repository layout (strategy 4.2): `deploy/chart` (Chart.yaml with the library dependency,
  values, schema, local, test, prod, `release.yaml`, thin templates, tests), `deploy/flags`,
  `deploy/Tiltfile`, workflows `ci.yml`, `publish.yml`, `promote.yml`. The existing
  per-check workflows stay.
- No application secrets: the site has none (the DSN is public by design), so there is no
  `sealed/` content; the directory exists only if the layout lint requires it.
- Namespace `website`, label `vilna.io/tier=service`, policy-controller included.
- Network: ingress from `edge` and `observability` only; egress DNS only. Browsers, not the
  pod, call the flags host. The analysis, smoke and stress and spike Jobs run under their own service account
  and a separate network policy: DNS and the deployed origin through the edge (and, for the
  stress profiles, the Service of the same namespace), nothing else; the website pod policy is not
  widened for them.
- Cutover (strategy 5.5, ADR-15 amended): website image reachable on the parallel host; asset
  check; TTL drop; freeze of the S3 trigger, then a final asset check; in VilnaCRM prod one Pulumi change moves the aliases of apex and `www` to the
  CloudFront distribution whose origin is the cluster edge (S36.12) and disables the old deploy
  action, and where CloudFront is off it replaces the CloudFront alias with the edge records; the
  rollback is the reverse change, and the old distribution stays unchanged; 14-day frozen stack,
  which the promote workflow keeps current with the additive `_next/static` upload of each
  promoted release (W-2, R-18). The switch waits for S36.7 to S36.12, S19.10 to S19.13 and
  S36.44, and for the log-delivery record of R-24: either a decided delivery target for the CloudFront
  standard logs with its 365-day retention evidence, or the owner's signed acceptance of the loss for requests served from the cache, once the org plan owners add it to the accepted exceptions of the org parity matrix (today limited to P-D7, ADR-33; OQ-8). Human-only.

## 7. Risks

See research section 10 (R-1 to R-9). Additional design risks:

| Id   | Risk                                                                                                                                                                                                                                                                                                                | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-10 | Server image has no shell, so the init step cannot run in it                                                                                                                                                                                                                                                        | Use the variant with a shell, or a separate init image digest-pinned; decided in T19.1.5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| R-11 | Init copies the site on every start; slow start under Spot interruption                                                                                                                                                                                                                                             | Measure; startup probe budget sized from the measurement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| R-12 | `/en` rewrite versus directory                                                                                                                                                                                                                                                                                      | Q2 first; regression spec named after #333                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| R-13 | Compression changes Lighthouse numbers                                                                                                                                                                                                                                                                              | Raise-only floors; measure before and after                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| R-14 | Two parallel gate sets drift                                                                                                                                                                                                                                                                                        | Phase 1 parity table; one story owns removal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| R-15 | Flag provider choice may change in S28.5                                                                                                                                                                                                                                                                            | Web code behind one module; tests mock the provider interface                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| R-16 | An older open page requests hashed chunks that a new image no longer holds, so a new replica answers 404                                                                                                                                                                                                            | Retention of prior release assets (W-2); listing and rollout tests (T19.3.5, T19.5.2). Residual, accepted: during the canary a page of the new release can request a new chunk from a replica of the previous release, and a revert to an older digest lacks the newer chunks; the canary steps are short, a failed chunk fails only that load, and an ordinary release rollback is a roll-forward (the rollback of W-16 by `service-rollback.yml` accepts the revert case for a bounded time)                                                                                                                                                                             |
| R-17 | S19.1 lands before the switch and the S3 build ships neutral runtime defaults to the live site                                                                                                                                                                                                                      | Build mode of the init script renders production values into `out/` (W-4, T19.1.5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| R-18 | During the rollback window the additive `_next/static` upload of a promoted release to the frozen S3 bucket fails, so a rollback of the origin switch to S3 answers 404 for the chunks of pages opened on that release                                                                                              | The upload is a step of the promote workflow that fails visibly and is retried; it is idempotent (immutable hashed paths); the rollback runbook checks the upload record of every release since the switch. Residual, accepted: a release whose upload cannot be completed leaves a short 404 window for its open pages after a rollback                                                                                                                                                                                                                                                                                                                                   |
| R-19 | Behind CloudFront the in-cluster edge sees CloudFront addresses, so the per-IP rate limit (10000 per 5 minutes) would count a whole point of presence as one client and the GeoIP block, the IP-reputation block and the WAF logs would act on CloudFront                                                           | The origin contract of W-12 (client address header trusted only from the CloudFront ranges); a limit test through the test-zone distribution; raised to the org plan because S36.8 and S36.12 do not define it (OQ-7)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| R-20 | The in-cluster Jobs (the smoke metric and the stress and spike Job) and the canary replica compete with the previews for the test node; the Chromium suites that this risk first named (Lighthouse, Playwright, memlab, skipped in CodeBuild for Chrome and CDP problems) now run on GitHub-hosted runners (W-17)   | Requests and deadlines from the first measured runs (WEB-NFR-17), the stress and spike Job nightly and one profile at a time, node sizing checked with the configured cap of previews and the canary replica running; memlab launch retried once on GitHub with the retry recorded                                                                                                                                                                                                                                                                                                                                                                                         |
| R-21 | Headers of the final policy differ from the live ones in a way that blocks the sign-up call or a third-party script (CSP `connect-src`, COEP `require-corp`)                                                                                                                                                        | Snapshot first, row-by-row decision, a Playwright CSP spec (W-14)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| R-22 | Coraza rules block a legitimate website request (a script, a JSON file, a user agent of a verify suite)                                                                                                                                                                                                             | The false-positive set run in detection mode for 7 days in test before blocking (S36.7), re-run after each rule update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| R-23 | CloudFront serves a stale HTML page after a release, or `must-revalidate` stops it serving stale during an outage                                                                                                                                                                                                   | Class 2 directives and the distribution cache policy tested after a release; origin outage drill records the stale-if-error behaviour (OQ-10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| R-24 | Forensic gap: requests served from the CloudFront cache never reach the origin logs, so the 365-day edge archive undercounts                                                                                                                                                                                        | CloudFront standard logs kept 365 days (WEB-FR-52); S36.12 lists no log delivery, raised to the org plan (OQ-8). Until it is settled the origin switch is blocked: S19.6 requires the log-delivery decision with its retention evidence, or the owner's signed acceptance of the loss, once the org plan owners add it to the accepted exceptions of the org parity matrix (today limited to P-D7, ADR-33; OQ-8), before the switch (T19.6.3); on the loss path the logging row of the parity trace (WEB-P-28 and 39) is a permitted exception only after the org matrix admits it (T19.13.4)                                                                              |
| R-25 | The k6 stress and spike profiles exceed the per-IP edge limit and get 429                                                                                                                                                                                                                                           | Smoke and average profiles through the edge, stress and spike in cluster (WEB-FR-42, W-17)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| R-26 | Sandboxes are removed before the previews work, so reviewers lose the clickable URL                                                                                                                                                                                                                                 | T19.9.1 depends on a preview that ran end to end (S36.20)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| R-27 | A rollback by the org's `service-rollback.yml` serves a digest that lacks the chunks of the newer release, so a page of the newer release that is open can get 404 for a new chunk until it is reloaded (the residual of R-16), or the rollback rollout walks the canary steps again and misses the 10 minute bound | A maintainer decision with the `hold-prod` issue and `deploy/prod=failure` that the org workflow creates, and a runbook entry; the bound is one Argo sync plus the rollout, at most 10 minutes, which needs the canary skip and the Argo CD refresh of OQ-13; the roll-forward through the full pipeline follows on the lineage head, which the rollback does not move (`release.yaml` on `main` is untouched); the drill of T19.13.5 records the time and the 404 count; if no fast org path holds, WEB-P-18 stays weaker and is an accepted exception for the owner                                                                                                      |
| R-28 | The IP-reputation feed blocks a legitimate visitor or a job of the verify suites and probes (shared or recycled addresses), a bogon range of the feed (RFC 1918, 100.64.0.0/10, 127.0.0.0/8) blocks a cluster-internal peer, the feed is withdrawn or poisoned, or a refresh fails and the list goes stale          | The feed is loaded with the private, CGNAT and loopback ranges removed, and the block applies only to the resolved client address (WEB-FR-46 (d)), never to cluster-internal peers; the false-positive set and the sources of the jobs are checked against the list, and a `deployed-verify` run carrying a valid shadow token, and the probes, are never blocked by the reputation block or the rate limit; the exemption is by token, never by address (WEB-FR-47, W-20) (T19.5.10); the last good list is kept on a failed refresh and its age alerts above 48 hours; no IP exemption without an owner decision (WEB-FR-47); the feed is the org's pick (OQ-12)         |
| R-29 | GitHub is the dependency of every promotion: an outage, a quota limit or a slow dispatch holds a release, and a run that is lost mid-way could be read as a pass                                                                                                                                                    | Inconclusive pauses and never passes (WEB-FR-56); the in-cluster smoke is a second, independent metric; a paused Rollout over 30 minutes alerts; the emergency rollback of W-16 needs no run; runner minutes are a ledger line and the deadline is measured (WEB-NFR-17)                                                                                                                                                                                                                                                                                                                                                                                                   |
| R-30 | The shadow token leaks (a log, a report, an artifact, a cache), or the header route is bypassed, or CloudFront answers a shadow request from a user's cached page (a false pass) or caches a canary page for users                                                                                                  | Token validated at the gateway (ext-auth or Coraza), which strips client-supplied internal markers and routes to the canary only on `x-vilna-shadow-verified`, rotated at least every 30 days, a reference only in the chart and the analysis, masked in the workflow, absent from the server log (a test greps for it); a wrong token or a client-sent internal header is user traffic; headers are added only for the website hosts by a host-scoped fixture and the HAR and trace artifacts are grepped too; the header is in the cache key or the route bypasses the cache and answers `cache-control: no-store` (OQ-15); a token-rotation drill is the org's (S36.45) |
| R-31 | The canary replica adds memory to the test node while the previews run, and one canary replica under a Lighthouse or k6 run gives noisier numbers                                                                                                                                                                   | About 0.06 GB checked against the node budget with the configured cap of previews (WEB-NFR-17, T19.5.11); Lighthouse and k6 budgets stay raise-only and the retry rule of the pull-request lane applies; the weight steps use the edge series and not a single replica                                                                                                                                                                                                                                                                                                                                                                                                     |
| R-32 | The shadow canary changes the old-chunk rules: a release that never served users is aborted, or one that served 5 percent is aborted, and its end of service is mis-recorded so that a chunk is pruned too early or kept for ever                                                                                   | The rules of W-2 and WEB-FR-57: an abort before user weight gets the abort completion as its end of service and never counts toward the two-release minimum, an abort at a weight step ends service at its completion; the rollout watcher records both; the lineage head keeps the chunks either way; rollout tests for both aborts (T19.14.4)                                                                                                                                                                                                                                                                                                                            |
| R-33 | A variant is applied after hydration, so it shifts the layout (CLS), delays the largest paint or flashes; and an open page keeps a killed variant until it polls                                                                                                                                                    | The control is the code default and renders first; no variant shifts the layout above the fold (reserved space), checked by the Lighthouse CLS floor per variant; an open page re-evaluates every 30 seconds while visible (WEB-FR-60); the kill drill measures it                                                                                                                                                                                                                                                                                                                                                                                                         |
| R-34 | A version-level Experiment ends with a loser whose open pages then request chunks that the serving image lacks, or the cookie-sticky route and the CloudFront cache serve the wrong variant                                                                                                                         | The new image holds the stable chunks through the lineage head, the cookie-sticky route keeps a variant's pages and chunks on one ReplicaSet, and a loser ends by the roll-forward whose image holds both (WEB-FR-61); an automatic end on a guardrail breach is the accepted residual (open pages of the variant get a 404 for a variant-only chunk until reload, bounded by the polling and the roll-forward); HTML cache keyed on the variant cookie or bypassed (OQ-15); optional and built only when needed (OQ-16)                                                                                                                                                   |
| R-35 | Synthetic traffic is counted in analytics, SLO error budgets or the A/B analysis, a forced variant is used by a real visitor, or an agent writes in prod                                                                                                                                                            | The marker keeps analytics off and the Web Vitals unsent and tags flag events and Sentry; the forced variant and the shadow route need the token; the website has no write path, `@prod-safe` specs make no sign-up call and a guard fixture fails any prod-profile request other than GET or HEAD; agents get no promote or rollback right (W-20)                                                                                                                                                                                                                                                                                                                         |
| R-36 | Pre-compression grows the image and the retained sets, a compressible file is shipped without its sibling and is served uncompressed, or an HTML sibling goes stale after the init rewrite                                                                                                                          | Listing test for the siblings, a decode-equals-served test for every HTML sibling, the image size and start time measured (T19.3.5, T19.1.5), the transfer budgets measured before and after and kept raise-only; CloudFront never encodes twice (WEB-FR-46 (c))                                                                                                                                                                                                                                                                                                                                                                                                           |
