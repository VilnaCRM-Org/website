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

## Problem

The marketing site is served from S3 and CloudFront and delivered by a CodePipeline that lives
in another repository. The product owner approved a Kubernetes-native platform (strategy v1.0,
2026-12-06) in which the website is a container image served in the cluster by
static-web-server, and the live site moves by a DNS switch (decision D2, ADR-15).

Three things make this more than repackaging a folder:

1. The security-relevant request behaviour of the site (fail-closed routing, the 404 shape,
   six security headers, cache classes) exists only as two CloudFront functions and in
   infrastructure settings outside this repository. It has to be re-expressed as server
   configuration without losing a property that a production incident once taught.
2. A dozen gates, tests and docs are written against CloudFront and CodePipeline. They must
   be re-pointed without being weakened, and in an order that keeps the rollback path alive.
3. One image digest has to run in test and prod, so environment-specific values move from
   build time to start time.

## Goal

By the end of P4 the website runs as a signed, multi-arch, digest-pinned image behind the
platform edge, with the same observable behaviour as today (routes, 404, headers, caching),
the same or stronger gates, and a rehearsed DNS switch with the frozen Terraform stack as
rollback.

## Users and what each needs

| User | Need |
| --- | --- |
| Visitor | The same pages, the same 404, no downtime at the switch, no regression in Lighthouse budgets |
| Website developer | One command to run the site locally on `website.localhost`; a generator instead of hand-edited edge tables; gates that still explain what they protect |
| Release manager and product owner | Evidence before the switch (asset check, parallel host, k6 probes), a rollback that is the same change in reverse |
| Platform maintainer | A repository shaped like every other deployable repository (chart, values, release file, Tilt fragment, publish and promote workflows) |
| Security reviewer | No weaker header, routing or supply-chain posture; no gate edited to turn green |

## Scope

In scope (website repository only):

- E19 stories S19.1 to S19.6 as the org defines them, plus four proposed stories the org
  epics omit: S19.7 image and delivery workflows, S19.8a and S19.8b OpenFeature web seam and ladder,
  S19.9 retirement of the AWS delivery path and re-pointing of the guardrails.
- E28 slice: the web-provider proof (S28.3-W) and the production use (S19.8a, S19.8b).
- E20 slice: the consumer verification step (S20.2).

Out of scope: any change to the infrastructure repositories, Route53 and the Pulumi switch
itself (bootstrap-infrastructure, S3.11), the library chart and edge routes (E7,
S3.10), the relay proxy (E9, E28), signed release of ui-toolkit (S20.1, S20.3, S20.4), any UI
or copy change, any quality threshold change. This pull request contains planning artifacts
only.

## Success measures

| Measure | Target | How observed |
| --- | --- | --- |
| Behavioural parity | Every case of the CloudFront edge tests has a named counterpart: a generator test, a live-server test, or a documented not-applicable reason (for example the fail-open catch) | Parity table in S19.4 reviewed by a maintainer |
| One digest | The same digest serves test and prod with different runtime configuration | Image test with two configurations; CI check that `out/` carries no environment value |
| Headers on every response | Six headers on 200, 304 and 404, GET and HEAD | `make lint-headers-live` against the running image (`make lint-headers` stays the CloudFront check until S19.9) |
| Switch quality | Zero failed k6 probe requests during the switch; every hashed asset of the CloudFront `index.html` returns 200 from the cluster | Asset check output; probe record |
| No weaker gate | Quality floors in `.claude/react-sdlc.yml` unchanged; no guardrail assertion removed without an equal replacement | Diff review by the code owner |
| Size | Resident memory per replica inside the platform estimate for the site (about 0.12 GB for two replicas) | Measured in S19.7 |

## Constraints

- Planning only in this PR. Implementation PRs later touch protected paths (`config/`,
  `scripts/`, `Makefile`, `Dockerfile`, `.github/`), each needing code-owner review.
- Production source has no comments and no inline styles (ADR 0005); rationale lives in
  `docs/` and the ADRs.
- Gates run through make targets; none is made green by an ignore, a disable or a lowered
  threshold.
- Docker Hub bases are forbidden by `lint-docker-policy`; every base is digest-pinned.
- The old pipeline keeps feeding S3 until the DNS switch, and the CloudFront function files
  stay on `main` until the frozen stack is destroyed.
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

## Open questions for the orchestrator and product owner

1. Add S19.7 to S19.9 (about 9 more planned days) to org epic E19?
2. Name of the parallel host for the website (the crm uses `app-k8s`); proposed `web-k8s`.
3. Does `www` redirect to the apex today? Inventory in P0 decides; the plan keeps both hosts
   routed and redirects `www` only if the inventory says so.
4. Does the library chart expose HTTPRoute filters and per-service probe paths?
5. Who owns the asset-check helper, bootstrap or each frontend?
