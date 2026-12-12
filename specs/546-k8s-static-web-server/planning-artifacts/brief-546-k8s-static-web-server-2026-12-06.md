---
stepsCompleted:
  - step-01-init
  - step-02-vision
  - step-03-scope
inputDocuments:
  - ./research-546-k8s-static-web-server-2026-12-06.md
  - specs/issue-307-k8s-native-platform/product-brief.md (VilnaCRM-Org/bootstrap-infrastructure#311)
workflowType: product-brief
status: Final
---

# Product brief - website on Kubernetes with static-web-server (E19, website#546)

Predecessor: [research](./research-546-k8s-static-web-server-2026-12-06.md).

**Amended on 2026-12-12 (website first).** The product owner decided that the website is the first
service on the new k3s cluster, on test and on prod (org decision WF-1, ADR-51, milestone M-WEB).
The live site is served for the first time by the cluster, with no old origin, no alias move and no
parallel host; S19.1, S19.3, S19.5, S19.6 and S19.7 are in P2, and the hardening stories follow the
first serve. The origin switch wording below records the earlier design.

## Problem

The marketing site is served from S3 and CloudFront and delivered by a CodePipeline that lives
in another repository. The product owner approved a Kubernetes-native platform (strategy v1.0,
2026-12-06) in which the website is a container image served in the cluster by
static-web-server, and the live site moves by an origin switch (decision D2, ADR-15 as amended by
ADR-27): a DNS switch where CloudFront is off, and in VilnaCRM prod a CloudFront origin switch to
the cluster edge. On 2026-12-07 the owner added a requirement: the site on Kubernetes shall give
the same or better capabilities than today's `website-infrastructure` (org NFR-33).

Five things make this more than repackaging a folder:

1. The security-relevant request behaviour of the site (fail-closed routing, the 404 shape,
   six security headers, cache classes) exists only as two CloudFront functions and in
   infrastructure settings outside this repository. It has to be re-expressed as server
   configuration without losing a property that a production incident once taught.
2. A dozen gates, tests and docs are written against CloudFront and CodePipeline. They must
   be re-pointed without being weakened, and in an order that keeps the rollback path alive.
3. One image digest has to run in test and prod, so environment-specific values move from
   build time to start time.
4. Today's AWS delivery does more than serve files: it runs unit, mutation and lint on the released
   commit, checks the deployed routes, filters traffic with a WAF, a rate limit and a geo block,
   caches and absorbs load at a CDN, builds a preview per pull request, keeps logs for 365 days,
   alerts to Slack and has dashboards. The first plan kept none of these for the website. They
   are now owned or integrated here (requirements WEB-FR-38 to 55).
5. On 2026-12-08 the owner added five principles: run as much as possible on GitHub CI (P1); test
   every release in shadow on the real test and prod pods and roll back by itself when a test fails
   (P2); support A/B tests with rollback (P3); give QA agents the hooks to test the real environments
   in shadow, disable an experiment, open an issue and fix it (P4); and make the website as fast as
   possible from one routing source (P5). The org plan owns the platform pieces (epic E37, approved on 2026-12-08); the website
   describes its consumer side (requirements WEB-FR-56 to 68, WEB-NFR-19 to 21).

## Goal

By the end of P4 the website runs as a signed, multi-arch, digest-pinned image behind the
platform edge, with the same observable behaviour as today (routes, 404, headers, caching),
the same or stronger gates, every capability of today's pipeline and edge kept or improved, except
the accepted exceptions signed by the owner (the replica-bucket failover and the DNS failover of
the one-node origin, org parity rows PM-167 and PM-114 under P-D7, ADR-33, recorded in S36.44; and, only on the log-loss path of WEB-FR-52 and only once the org parity matrix admits it, the logging row WEB-P-28 and 39; parity requirement WEB-NFR-18, org NFR-33). The tests of the release
path run on GitHub-hosted runners against the deployed test origin, behind a shadow canary that
rolls back by itself, previews exist, the edge filters traffic, and logs and
alerts have successors. The goal also includes, after the first serve (M-WEB), a rehearsed CloudFront origin
switch with the frozen Terraform stack and the old distribution as rollback; the first serve has neither.

## Users and what each needs

| User                              | Need                                                                                                                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visitor                           | The same pages, the same 404, no downtime at the switch, no regression in Lighthouse budgets                                                                                                                        |
| Website developer                 | One command to run the site locally on `website.localhost`; a generator instead of hand-edited edge tables; gates that still explain what they protect                                                              |
| Release manager and product owner | Evidence before the first serve (asset check, k6 probes; a parallel host only for a later origin switch), a rollback that is the same change in reverse                                                                                                   |
| Platform maintainer               | A repository shaped like every other deployable repository (chart, values, release file, Tilt fragment, publish workflow and the org promotion)                                                                     |
| Reviewer of a pull request        | A clickable preview with its URL in a comment, as the S3 sandbox gives today                                                                                                                                        |
| SRE and on-call                   | Alerts for 5xx, latency, flood and traffic drop, Slack notices, dashboards, runbooks, an availability target, and logs that go back 365 days                                                                        |
| Product owner                     | Evidence that nothing was lost (the parity table), the open trade-offs (one-node origin, no replica bucket) written down and signed                                                                                 |
| Security reviewer                 | No weaker header, routing or supply-chain posture; no gate edited to turn green                                                                                                                                     |
| QA agents (the team-lead plugin)  | Hooks, not logic: a shadow route with a token, a synthetic marker, the list of experiments with their variants, a read-only content check, a kill dispatch and an issue workflow; the website is read-only for them |
| Visitor and product owner (speed) | A site that is as fast as possible: pre-compressed responses, HTTP/3, TTFB and real-user Web Vitals targets, budgets that only rise                                                                                 |

## Scope

In scope (website repository only):

- E19 stories S19.1 to S19.6 as the org defines them (S19.6 is now the origin switch), the four
  stories the org adopted from this bundle (S19.7 image and delivery workflows, S19.8a and S19.8b
  OpenFeature web seam and ladder, S19.9 retirement of the AWS delivery path and re-pointing of the
  guardrails) and the four parity stories: S19.10 deployed-origin suite, S19.11 publish quality
  target, S19.12 live header snapshot and baseline, S19.13 runbooks and availability objective.
- The website side of E36: the website declares its deployed verification (a GitHub run that the Rollout analysis dispatches), probes, previews and
  alerts, and tests that the edge protections, CloudFront switch, log archive, Slack, dashboards and
  cost line work for its hosts (S36.1, S36.2, S36.4 to S36.6, S36.7 to S36.12, S36.15, S36.17 to S36.20,
  S36.40, S36.44).
- E28 slice: the web-provider proof (S28.3-W) and the production use (S19.8a, S19.8b).
- E20 slice: the consumer verification step (S20.2).
- Round 15, the website's consumer side of the owner principles: the rewrite of S19.10 for GitHub, S19.14
  shadow canary and mirroring, S19.15 experiments, kill and QA-agent hooks, S19.16 speed (one routing
  source, pre-compression, HTTP/3, TTFB, Web Vitals). These three stories are proposed to the org plan.

Out of scope: the platform pieces of the owner principles (the shadow route plugin and token, `deployed-verify.yml`, `flag-kill.yml`, `qa-finding.yml`, the `qa-agents` environment, GET mirroring, the version-level A/B route (S37.14), the experiment exporter and registry: org stories S37.1 to S37.22 of the approved org epic E37), the agent logic of the team-lead plugin in the plugins repository, any change to the infrastructure repositories, Route53 and the Pulumi switch
itself (bootstrap-infrastructure, S3.11), the CloudFront component (S36.12), the Coraza edge,
rate limit, GeoIP and port 80 redirect (S36.7 to S36.9), the log archive and Vector sinks (S36.13,
S36.15), the Slack receivers (S36.17), the dashboard add-on (S36.18), the preview
generator (S36.20), the library chart and edge routes (E7, S3.10), the relay proxy (E9, E28),
signed release of ui-toolkit (S20.1, S20.3, S20.4), any UI or copy change, any quality threshold
change. This pull request contains planning artifacts only.

## Success measures

| Measure                   | Target                                                                                                                                                                                                                                                                                                                                                                          | How observed                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Behavioural parity        | Every case of the CloudFront edge tests has a named counterpart: a generator test, a live-server test, or a documented not-applicable reason (for example the fail-open catch)                                                                                                                                                                                                  | Parity table in S19.4 reviewed by a maintainer                                                                  |
| One digest                | The same digest serves test and prod with different runtime configuration                                                                                                                                                                                                                                                                                                       | Image test with two configurations; CI check that `out/` carries no environment value                           |
| Headers on every response | Six headers on 200, 304 and 404, GET and HEAD                                                                                                                                                                                                                                                                                                                                   | `make lint-headers-live` against the running image (`make lint-headers` stays the CloudFront check until S19.9) |
| Switch quality            | Zero failed k6 probe requests during the switch; every hashed asset of the CloudFront `index.html` returns 200 from the cluster                                                                                                                                                                                                                                                 | Asset check output; probe record                                                                                |
| No weaker gate            | Quality floors in `.claude/react-sdlc.yml` unchanged; no guardrail assertion removed without an equal replacement                                                                                                                                                                                                                                                               | Diff review by the code owner                                                                                   |
| Size                      | Resident memory per replica inside the platform estimate for the site (about 0.12 GB for two replicas)                                                                                                                                                                                                                                                                          | Measured in S19.7                                                                                               |
| Release gate              | A release reaches `deploy/prod` only after the quality target, and after Playwright e2e and visual, Lighthouse desktop and mobile, memlab, the k6 smoke and the content check pass on GitHub-hosted runners against the deployed test origin, dispatched by the Rollout analysis; each suite blocks on its own and an unreachable GitHub pauses the Rollout and never passes it | Seeded failure of each suite turns `deploy/verify` red (S19.10)                                                 |
| Shadow canary             | In test and prod a canary replica is tested through a header route on the presence of `x-vilna-shadow`, whose guard answers 403 to an invalid token, before any user weight, then 5, 25 and 50 percent, each with analysis, and 100 percent; any failure aborts and the stable ReplicaSet serves                                                                                | k3d run with seeded failures at every step (S19.14)                                                             |
| Kill latency              | A killed experiment is back on the control at most 2 minutes after the dispatch, plus 30 seconds for an open page                                                                                                                                                                                                                                                               | Kill drill with timestamps (S19.15)                                                                             |
| Speed                     | Pre-compressed responses, HTTP/3 at CloudFront, edge TTFB p75 at most 100 ms on a hit and 300 ms on an origin hit, real-user LCP and INP targets signed by the owner, Lighthouse budgets only raised                                                                                                                                                                            | Probe record, Web Vitals record, budget record (S19.16)                                                         |
| Parity                    | All 61 audited capabilities (WEB-P-1 to 61) are better, at parity, covered by a merged story, or an accepted exception signed by the owner                                                                                                                                                                                                                                      | Parity table in the PRD; org matrix rows PM-5 and others                                                        |
| Previews                  | A pull request that changes the site gets a URL in a comment (kept 7 days from the last push, as today, with a cap measured from the last 90 days and a queue as the overflow; org ADR-28 says 72 hours and a cap of 3 shared, readiness open item 11)                                                                                                                          | S19.5 values and S36.20 run                                                                                     |
| Emergency rollback        | A maintainer restores the previous digest on 100 percent of the pods within one Argo sync plus the rollout, at most 10 minutes, through the org's `service-rollback.yml` and without the verify suite, as today's origin swap restores the previous build in minutes                                                                                                            | Timed drill record on the prod Application before the switch (T19.13.5)                                         |
| Headers                   | No live header is dropped without a recorded reason, and the sign-up call is allowed by the final CSP                                                                                                                                                                                                                                                                           | Snapshot diff and Playwright spec (S19.12)                                                                      |
| Switch gate               | The first serve (S19.6) needs only the stories of M-WEB (website first, 2026-12-12); S36.7, S36.8, S36.10 to S36.12, S19.10 to S19.13 and S36.44 follow it, and the log record is a runbook checklist item (R-24)                                                                                                                                                               | S19.6 acceptance                                                                                                |

## Constraints

- Planning only in this PR. Implementation PRs later touch protected paths (`config/`,
  `scripts/`, `Makefile`, `Dockerfile`, `.github/`), each needing code-owner review.
- Production source has no comments and no inline styles (ADR 0005); rationale lives in
  `docs/` and the ADRs.
- Gates run through make targets; none is made green by an ignore, a disable or a lowered
  threshold.
- Docker Hub bases are forbidden by `lint-docker-policy`; every base is digest-pinned.
- Only where a later CloudFront origin switch happens (after M-WEB): the old pipeline keeps
  feeding S3 until that switch, and the CloudFront function files stay on `main` until the
  frozen stack is destroyed. The greenfield first serve has no old pipeline to keep.
- The first serve is not blocked by the edge protection, header, suite and availability stories
  of the parity amendment (website first, 2026-12-12); they follow it, and S36.9 is in M-WEB.
- No AWS WAF resource is used (ADR-27); no capability is dropped without the owner's signed
  record (P-D7).
- Backend exposure is a caller-side flag evaluated by this site, defaulting to off.

## Assumptions made without a human (recorded, each also in the PRD)

> Assumption: the server configuration is generated from three sources, the two the org names
> plus a new `config/serving-policy.json` holding the allow-lists, cache classes and 404
> parameters, because the allow-lists have no JSON home today.
>
> Assumption: the test environment is kept out of search indexes by a response header, not by
> rewriting the committed robots, sitemap and security files, which pin the canonical origin.
>
> Assumption: under A1-true, while the exposure flag is off for a session, the sign-up form shows its
> existing service-unavailable state; no new UI is added. Under A1-false the flag chooses between a
> legacy and a Kubernetes GraphQL endpoint (optional second endpoint in runtime config).
>
> Assumption: static-web-server capabilities listed as Q1 to Q10 in the research are proven in
> the first task of S19.3; a failed check selects the recorded fallback, not a weaker gate.
>
> Assumption: the website's quality target for publish is a new `make ci-quality` (lint, unit and
> mutation tests, as the old first batch ran) and not `make ci`, because the prod-side suites of
> `make ci` run in the `deployed-verify` run on the deployed origin.
>
> Assumption: the platform pieces of the owner principles are delivered by the approved org epic E37 (S37.1 to
> S37.22, bootstrap-infrastructure commit 708a20c); the three new website stories (S19.14 to S19.16) are not org
> stories and stay proposals of this bundle, which the org tracks through the adoption issue of S37.22 (PRD A-9).
>
> Assumption: only the k6 smoke runs on GitHub; the average, stress and spike k6 profiles stay an in-cluster k6
> Job in test only, the one suite that does not run on GitHub, because stress and spike exceed the per-IP edge
> limit (ADR W-17, OQ-18).
>
> Assumption: the preview of a pull request is the website image of that pull request with test
> runtime configuration, on a host `pr-<n>` under the test domain, behind the same edge protections.
>
> Assumption: the availability target the owner is asked to sign for the site is 99.5 percent a
> month, the figure the org plan gives for the API; the owner may choose another value.

## Open questions for the org plan owners and product owner

1. Answered: S19.7 to S19.9 are in org epic E19 (added from this bundle), and S19.10 to S19.13 were
   added by the parity amendment; E19 is 14 stories and 32 days.
2. Name of the parallel host for the website (the crm uses `app-k8s`); proposed `web-k8s`; needed only after M-WEB, because the first serve has no parallel host.
3. Answered by the parity audit: `www` is a CNAME to the apex, both are aliases of the CloudFront
   distribution, and there is no redirect today. The plan serves both and adds no redirect
   (WEB-FR-50); a redirect would be a separate owner decision.
4. Does the library chart expose HTTPRoute filters and per-service probe paths?
5. Who owns the asset-check helper, bootstrap or each frontend?
6. How does the edge learn the real client address behind CloudFront, so that the rate limit, the
   GeoIP block and the WAF logs see the visitor? Neither S36.8 nor S36.12 says (PRD OQ-7).
7. Who keeps the CloudFront access logs for 365 days once the origin sees only cache misses (PRD OQ-8)? The origin switch is blocked until this is decided, or until the owner signs an acceptance of the loss once the org plan owners add it to the accepted exceptions of the org parity matrix (today limited to P-D7, ADR-33; OQ-8).
8. Which maintained IP-reputation feed replaces today's managed IP reputation list at the edge (PRD OQ-12)? The org story S36.7 picks it.
9. Does the org `service-rollback.yml` skip the canary steps (for example `promote --full` or the Rollout `rollbackWindow`) and trigger an Argo CD refresh, so that a rollback of prod completes within 10 minutes (PRD OQ-13)? If no fast path holds, WEB-P-18 stays weaker as an accepted exception for the owner.
10. Do the plugin steps, the ext-auth guard on the plugin-created route and the CloudFront cache rules work as the approved org plan assumes (the shadow route plugin and token S37.1 and S37.5, `deployed-verify.yml` S37.3, `flag-kill.yml` S37.13, `qa-finding.yml` S37.19, the `qa-agents` environment S37.2, GET mirroring S37.9, version-level A/B S37.14; PRD OQ-14 to OQ-19)? The org ids are final since round 16.
