# Deployment and rollback runbook

How to smoke-test the VilnaCRM website in production and how to roll back a
bad deploy. This repository's CI no longer triggers a production deploy or a
per-PR sandbox — see the retirement note below.

## How a production deploy works

The AWS accounts this site deployed through were emptied on 2026-12-11, and
with them `.github/workflows/deploy.yml` — the `deploy` job that assumed an
AWS role through OIDC and called `aws codepipeline start-pipeline-execution`
on `ci-cd-website-prod-pipeline` — was retired along with the sandbox-creation
and sandbox-deletion workflows. This repository's CI no longer triggers a
production deploy or provisions a per-PR sandbox; the sections below that
describe environment protection for those roles and the AWS-credential
troubleshooting are gone with the workflows they covered. The smoke-test
tooling in the next section is kept for manual, out-of-band verification of
whatever is currently serving production.

## Smoke test

`make smoke-prod SITE_URL=…` probes the live site by hand (issues #329 and #331)
and fails if it does not serve valid content. It grades three documents
and always reports all three, so one red verdict never hides another:

- `HEAD /` and `HEAD /favicon.svg` against every header in
  `config/security-headers.json` — the check that can catch the
  response-headers policy, or the viewer-response function, being
  unassociated from the distribution, since the in-repo `make lint-headers`
  gate only proves the committed CloudFront functions themselves are
  correct. **This is a separate manual step, not part of `make smoke-prod`.**
  `make smoke-prod`'s own header read (`scripts/ci/smoke-response-shape.sh`)
  only probes the synthetic 404, whose response can carry headers from either
  the inline table in `scripts/cloudfront_routing.js` or, if one is
  attached, the response-headers policy — the check cannot tell which layer
  supplied a given header — and even there it only checks that each policy
  header's NAME is present, as an advisory `::warning::`, never its value;
  `scripts/ci/uptime-check.sh` (the `/` and `/swagger` leg) reads response
  headers only for its `content-type` assertion, never for any
  security-policy header. Run the per-header, per-value check in
  [the security-headers guide](security-headers.md#verifying-by-hand)
  yourself after every deploy and whenever the policy changes — passing
  `make smoke-prod`, or reviewing its advisory warnings, is not a substitute.
- `GET /smoke-nonexistent-…`, the **negative** path, through
  `scripts/ci/smoke-response-shape.sh --require-branded` (issue #363). Blocks on
  four assertions. Three are production incidents this site has already had: the
  status is exactly `404` and not `500` (#226, and again #229), the body is
  non-empty (#249), and `content-type` is `text/html` (#235 — without it Safari
  _downloads_ the 404). The fourth is the branded body (#329): the response must
  contain `Page not found - VilnaCRM`, the `<title>` of the edge document in
  `scripts/cloudfront_routing.js`, matched as a case-insensitive fixed string.
  `SMOKE_404_MARKER` overrides it. The security-header check on that same
  response emits `::warning::` rather than failing; the script states the
  condition for promoting it to blocking.
- `GET /` and `GET /swagger`, through `scripts/ci/uptime-check.sh`, the same
  script the scheduled uptime check runs. Each must answer `200`, as
  `text/html`, with a non-empty body carrying the page's marker: `__next` or
  `<title` for the homepage, `swagger` for `/swagger` (both case-insensitive).

Each probe retries to ride out a slow or still-propagating edit: the homepage
and `/swagger` get 24 attempts each, fifteen seconds apart, and each attempt
may wait up to fifteen seconds for an answer. Override it with
`SMOKE_PROD_ATTEMPTS` and `SMOKE_PROD_DELAY`. The negative path gets twelve,
overridable with `SMOKE_ATTEMPTS` and `SMOKE_DELAY`. The header check retries
on its own twelve-attempt budget.

The brand assertion blocks only in `make smoke-prod`. The scheduled uptime check — now
the only other caller of the script — leaves out `--require-branded` and gets a warning
instead. (A second caller once existed: the per-PR sandbox smoke test, retired on
2026-12-11 along with the sandbox-creation/sandbox-deletion workflows and `deploy.yml`.
While it ran, that sandbox was a bare S3 website bucket with no CloudFront function in
front of it, so it could never serve the edge document — which is why it never carried
`--require-branded` either.) The scheduled uptime check files an incident issue when it
fails, and a routing function still waiting for the infrastructure apply (see below) is
not an outage.

That ten-minute window is also the bound the cache policy has to meet: every
un-hashed object (the route documents, `sw.js`, `swagger-schema.json`) must reflect
the new build inside it, while everything under `/_next/static/` is
content-addressed and cached for a year. The classes, the `cache-control` each one
needs, and which of them the pipeline is and is not yet observed to honour are in
[`cdn-cache-strategy.md`](cdn-cache-strategy.md).

### Diagnosing a red negative-path probe

The failure line names every gap in one response, so read all of it:

- `expected 404, got 500` — the CloudFront viewer-request function is not
  associated with the distribution, or it threw. Check the function association
  before suspecting the code; `make lint-headers` and the `edge` Jest layer already
  prove the checked-in handler.
- `expected 404, got 200` — worse: the allow-list in `scripts/cloudfront_routing.js`
  has stopped fail-closing and the S3 origin is answering for unknown paths.
- `expected a non-empty 404 page` / `content-type: expected text/html` — the
  synthetic response lost its `body` or its header. Both are covered at PR time by
  the `edge` Jest layer, so a failure here means the deployed function is not the
  committed one.
- `expected the branded 404` — the response is a well-formed 404 but not the edge
  document. Either the routing function CloudFront runs predates #339, which
  branded it (publish the current one; see the next section), or something other
  than the function answered, such as an S3 error document. The bats suite checks
  at PR time that the handler's own 404 carries the default marker, so a reworded
  document cannot drift away from the probe.
- `::warning::… is not the branded 404` — the same condition, reported by the
  scheduled uptime check, which does not pass `--require-branded`: it files no
  incident but has the same two causes as the blocking line above.

A red `homepage` or `swagger page` line is the positive half, graded exactly as the
scheduled uptime check grades it; `expected a match for` there means the path
answered `200` HTML that is not its own page, such as a rewrite that points
`/swagger` at the homepage document. The homepage marker (`__next` or `<title`) is
loose, so a parked or placeholder page with a `<title>` passes it. The same line on an
`uptime-alert` incident means the same thing.
Reproduce any of these locally with the same target:
`SMOKE_PROD_ATTEMPTS=1 SMOKE_ATTEMPTS=1 make smoke-prod SITE_URL=https://vilnacrm.com`.

### How the edge functions reach CloudFront

The website pipeline deploys the **export**, not the edge functions.
`scripts/cloudfront_routing.js` is published by Terraform in the
`website-infrastructure` repository (`terraform/app/modules/aws/cloudfront/function.tf`),
which fetches it from this repository's `main` branch when the website stack is applied
against the production account. So a merged `ROUTE_MAP` change is live on the CDN only
after that apply — until then the distribution runs the previously applied function, the
new `.html` object is in the bucket, and the extensionless URL 404s. That is the exact
shape `/en` had after #470 merged: `/en.html` served, `/en` did not.

As of September 2026 that module declares **no** resource for
`scripts/cloudfront_security_headers.js`, so whether the viewer-response function is
associated at all is something only the post-deploy header probe can answer once
`PRODUCTION_SITE_URL` is set. Treat the guide's "associate both functions" as the
target state, not the observed one, until that probe is green.

To roll a routing change out:

1. Merge it to `main`; Terraform reads `main`, not a branch or tag.
2. In `website-infrastructure`, plan the website stack against production (test
   first, per that repository's README). The plan must show exactly one change —
   the `code` of `aws_cloudfront_function.routing_function`. Anything else is
   unrelated drift to understand before applying.
3. Apply. `publish = true` makes the new version live on the existing association;
   no distribution update or invalidation is required. The synthetic 404 is
   generated by the viewer-request function, before the cache, so CloudFront never
   stored it and there is nothing to invalidate — a browser may hold it for the
   sixty seconds its `cache-control` allows, no longer.
4. Fetch each changed route and expect `200`.

CloudFront rejects a function larger than 10 KB, so `make lint-prod-guardrails` holds
both files under that quota on every PR; an oversized file would fail step 3 and
leave production on the old version. The design notes for the routing function are in
[`edge-routing.md`](edge-routing.md).

### One-time setup

The smoke test needs to know the public site URL. Set a repository **variable**
named `PRODUCTION_SITE_URL` to the site origin (for example
`https://vilnacrm.com`) under _Settings → Secrets and variables → Actions →
Variables_ — the scheduled uptime check (`uptime-check.yml`) reads the same
variable, falling back to the committed canonical origin when it is unset — and
then confirm `make smoke-prod SITE_URL=…` passes every probe above.

#### Troubleshooting a red negative-path probe after a manual AWS credential change

Nothing in this repository's CI assumes an AWS role any more: `deploy.yml` and
the sandbox-creation/sandbox-deletion workflows were retired on 2026-12-11 when
the AWS accounts they deployed through were emptied. If production is later
redeployed through some other mechanism and the negative-path probe above turns
red with a CloudFront/OIDC-shaped error, that is a fact about whatever system
now owns the deploy, not about anything this repository's CI can diagnose —
start with that system's own logs.

## Rollback procedure

Production serves whatever was last published to it, so rolling back means
publishing a known-good revision again through whatever mechanism currently
owns that publish — this repository's CI no longer triggers one.

**Find the last commit that was deployed.** `make rollback-info` (host-only;
needs an authenticated `gh` and `jq`) reads the GitHub Deployments API and
prints the newest deployment whose job succeeded — commit, ref, timestamp and
the run that performed it — skipping any newer deployment whose job failed. It
is read-only by construction; its exit codes tell the cases apart (`2` no `gh`,
`3` not authenticated, `4` no successful deployment in the window, `5` API
error). Because the `deploy.yml` job that used to populate that API was
retired on 2026-12-11, it reports only deployments recorded before that date
until a replacement mechanism records new ones.

Read the output honestly: "success" historically meant the deploy **job**
succeeded, that is, the CodePipeline execution was _triggered_ (issue #329,
ADR 0001), not that the pipeline had finished or that the build was live.
Confirm what is actually serving with the
[manual verification](#manual-verification) commands before treating that commit
as the good one.

**Preferred — revert on `main`.** Identify the last known-good commit, revert
the offending commit(s), and push:

```bash
make rollback-info
git revert --no-edit <bad-commit-sha>
git push origin main
```

**Alternative — republish without a code change.** If the fix is not a code
change (for example a bad environment variable), re-run whatever mechanism
currently publishes the site against the last successful source revision —
this repository's CI retired its own publish trigger on 2026-12-11.

A rollback has not yet been exercised end to end on production; the first one
should be recorded here — date, trigger, commits, time to recovery — so the
procedure is evidence rather than intent (#329). The availability posture,
including the recovery targets a rollback has to meet, is in
[`docs/availability.md`](availability.md).

## Alerting and release audit

`release-audit.yml` records every release and every automated push to `main`,
escalating anomalies onto the `ci-alert` label — see
[the release audit trail](release-audit.md).

`make lint-prod-guardrails` fails a pull request if a privileged workflow runs
on a non-pull-request trigger without being listed in `ci-health-alerts.yml`.
Privileged means it assumes an AWS role, cuts a release, or calls a local
`./.github/actions/**` composite action — the gate cannot see inside a
composite, so it assumes the worst rather than treating it as invisible.

The scheduled synthetic check in `uptime-check.yml` watches the live site and
files an `uptime-alert` issue — see the [monitoring runbook](runbooks/monitoring.md)
and the [incident response runbook](runbooks/incident-response.md).

## Build traceability

`make build-out` writes `out/version.json` — `{"version", "commit", "builtAt"}` — so a
deployed bundle can be tied back to the commit and package version that produced it; it
is servable at `/version.json` (added to `scripts/cloudfront_routing.js`'s
`ALLOWED_FILES` for that reason). `builtAt` is read from the wall clock at build time —
deliberately, since this site has a live incident class where production keeps serving a
months-old build, and knowing when a bundle was built is diagnostic information the commit
alone does not give. That also makes two builds of the same commit produce different
`version.json` bytes, so the build is provenance-tracked, not byte-reproducible. Separately,
[`.github/workflows/release-provenance.yml`](../.github/workflows/release-provenance.yml)
rebuilds `out/` on every push to `main` and attests it with
`actions/attest-build-provenance`:

```bash
gh attestation verify website-out-<sha>.tar.gz --owner VilnaCRM-Org --repo website
```

This proves GitHub Actions built that specific archive from that commit — **not**
that the build is byte-reproducible, and **not** that it matches whatever bytes
are actually serving `vilnacrm.com`, since this repository's CI does not publish
the production artifact (see [ADR 0010](adr/0010-build-and-release-provenance.md)
for the full scope and what remains open, and why).

## Manual verification

To check production by hand at any time (replace the host with the value of
`PRODUCTION_SITE_URL`):

```bash
curl -fsSI https://vilnacrm.com/ | head -n 1
curl -fsS https://vilnacrm.com/swagger | grep -i swagger
curl -fsSI https://vilnacrm.com/ | grep -Ei 'frame-options|frame-ancestors'

# The RFC 9116 policy must be published, and a path outside the edge
# allow-list must return the site 404 rather than an S3 error document.
curl -fsS https://vilnacrm.com/.well-known/security.txt | head -n 3
curl -s -o /dev/null -w '%{http_code}\n' https://vilnacrm.com/secret.json

# Ties the live site to the commit and version that built it.
curl -fsS https://vilnacrm.com/version.json
```
