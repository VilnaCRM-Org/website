# Availability posture

What keeps the public website up, what can take it down, how long each failure is
allowed to last, and who owns each piece (issue #329). This is the posture the runbooks
act on; it records targets, not measurements — the site has no traffic-derived SLO yet,
and the detection window below is the honest ceiling on every recovery time.

## Topology

The site is a static export ([ADR 0001](adr/0001-static-export-s3-cloudfront.md)). The
AWS accounts this topology deployed through were emptied on 2026-12-11, and this
repository's CI no longer triggers a production deployment build or publish — `deploy.yml`,
the workflow that used to do that, was retired with them. Other workflows still build the
same static export for their own purposes, each on its own trigger —
`release-provenance.yml`'s `out/version.json` attestation runs `make build-out` on every
**push to `main`**, and `build-artifact.yml`'s edge-allowlist check runs it on every
**pull request** targeting `main` — they just never publish what they build to
production:

```text
(historical, retired 2026-12-11)
push to main ──▶ deploy.yml ──▶ CodePipeline (AWS) ──▶ S3 bucket ◀── CloudFront ◀── viewer
                (triggers only)  build + publish         origin       + 2 edge functions
```

- **CloudFront** served every request from a global edge cache in front of one S3
  origin. Two CloudFront Functions committed here ran on every request:
  `scripts/cloudfront_routing.js` (route rewrites and the fail-closed allow-list that
  turns anything not exported into the synthetic 404) and
  `scripts/cloudfront_security_headers.js` (the policy in `config/security-headers.json`).
- **S3** held exactly one export at a time. There was no origin server, no runtime, no
  database, and no session state anywhere in the serving path.
- **CodePipeline**, when it existed, built the export from `main` and published it.
  `deploy.yml` only triggered the execution; the build and publish ran asynchronously in
  the AWS account. Both are retired now that the account is empty.
- **The sign-up form** is the one dynamic dependency: it posts to the user-service
  GraphQL endpoint, read from a runtime-config data block (`RUNTIME_GRAPHQL_API_URL`,
  [`docs/runtime-config.md`](runtime-config.md)) rather than webpack-inlined. The
  `production` Dockerfile image's own `CMD` always runs the init step that rewrites that
  block (issue #571 item 1, unconditionally since pass 17, defaulting an unset or empty
  `RUNTIME_GRAPHQL_API_URL` to the real `https://api.vilnacrm.com/graphql` — the same
  value the CodePipeline above used to bake into the export directly) — but this
  retired S3-and-CloudFront deploy path, described above, published the static export
  directly and ran no container at all, so nothing in it ever invoked that `CMD`: the
  published export carried the neutral `.invalid` placeholder, exactly as
  `pages/_document.tsx` always embeds it, regardless of the Docker image's own
  capability. This is also why pass 17 checked the same production value into
  `.env.production` as a `RUNTIME_GRAPHQL_API_URL` default: a future static-export
  pipeline that runs `make render-runtime-config` (which loads `.env.production` through
  this repository's own Makefile include chain) now has a working default checked in
  rather than failing outright. A pipeline that instead runs
  `node scripts/render-runtime-config.mjs` directly against an export (closer in shape to
  the retired CodePipeline than to a Docker/Compose deploy) reads only `process.env` and
  never `.env.production`, so it gets none of that default — it must export
  `RUNTIME_GRAPHQL_API_URL` itself, or the render step still fails outright
  (`docs/runtime-config.md`'s T19.1.5 section). A future deploy path that runs the
  `production` image itself (or the Kubernetes init-container + `emptyDir` shape,
  S19.3/S7.8) would pick up the real init step as shipped; the endpoint's availability
  would then be the user-service's posture, not this one's — the site renders fully
  without it either way.

### What lives outside this repository

- The distribution, bucket, pipeline, IAM roles and the association of the edge
  functions are Terraform in `VilnaCRM-Org/website-infrastructure`. That apply fetches
  the routing function from `main` at apply time, so a merged change to it is live only
  after an infra apply — [`docs/edge-routing.md`](edge-routing.md) records what that
  cost us once. It declares no resource for the headers function at all.
- The `PRODUCTION_SITE_URL` variable, which the scheduled uptime check reads, and the
  `main` ruleset are repository settings; the [deployment runbook](deployment-runbook.md)
  lists what each one unblocks.

## Failure modes

Because nothing computes at request time, an outage is one of exactly three things,
plus two adjacent faults that look like one. Each entry names the check that sees it and
the runbook that handles it.

**The CDN is not serving the export** — an S3 error document, a 5xx, an expired
certificate, DNS.

- Detected by `uptime-check.yml` every 30 minutes (`/`, `/swagger` and the 404 shape),
  which files the `uptime-alert` issue.
- Recovered by an infrastructure change in `website-infrastructure`; nothing in this
  repository can restore it.

**The export is wrong** — a bad deploy broke a page, a route or a header.

- Detected by the same check for the three probed paths, by a human report for anything
  else, and by `make smoke-prod` run by hand.
- Recovered by the [rollback procedure](deployment-runbook.md#rollback-procedure): a
  `git revert` on `main`, then a republish through whatever mechanism currently owns
  that — this repository's CI no longer does.

**The deploy that should have replaced it did not happen.**

- Not detected by anything in this repository: `ci-health-alerts.yml` no longer watches a
  deploy workflow, because there is none. `make rollback-info` shows what was last
  recorded in the GitHub Deployments API, which nothing populates since `deploy.yml` was
  retired.
- Recovered by re-running whatever mechanism currently publishes the site against the
  last successful revision.

**An edge function misbehaves.**

- Detected by `make lint-headers` and the `edge` Jest layer before merge, and by the
  negative-path probe after.
- Recovered by reverting the function; if it was never associated with the distribution,
  that is an infrastructure change.

**The sign-up mutation fails.**

- Not monitored here: the form shows its generic error and reports to Sentry once a DSN
  is set.
- Owned by the user-service; the landing stays up without it.

Both edge functions fail **open** on their own error path by design (ADR 0001): a bug
in a handler degrades to "origin behaviour, no headers", never to a site-wide 502.

## Recovery targets

- **Detection, any failure — at most 30 minutes.** The uptime check's cadence; there is no
  automated post-deploy smoke any more to close that window for the "export is wrong"
  case.
- **RTO, bad deploy — depends on whatever republishes it.** One `git revert`, then a
  republish through whichever mechanism currently owns that; there is no data to restore
  and no cache to warm. Measure the first real rollback and tighten this.
- **RTO, CDN or origin outage — owned by infrastructure.** Restoration is an apply in
  `website-infrastructure`; this repository can only detect it and file the issue.
- **RPO — zero.** The only state is the export, which is a pure function of `main`. Any
  commit can be re-published; nothing written at request time exists to lose.

The targets are commitments about the procedure, not measured service levels: no
error-rate or latency SLO is defined, and the synthetic check is the only availability
signal. The gaps that keep it that way — no automated post-deploy verification now that
`deploy.yml` is retired, no production error telemetry until a Sentry DSN is committed,
no way for a probe to tell an old build from a new one — are listed in the
[monitoring runbook](runbooks/monitoring.md#known-gaps).

## Redundancy

- **Serving** was redundant by the platform: CloudFront replicated the export to every
  edge and kept serving cached objects through a short origin outage. There was no
  second origin and no failover; the S3 bucket was the single copy in the account.
- **Rebuild** was redundant by construction: every commit on `main` was a complete input to
  the pipeline, so the bucket could be repopulated from any revision without a backup.
- **Deploy path** has no redundancy — one pipeline, one role. A broken pipeline stops
  new publishes but does not affect what is already serving, which is why "the deploy did
  not happen" is a separate failure mode from the two that take the site down.

## Related

- [Deployment and rollback runbook](deployment-runbook.md) — the procedures.
- [Monitoring runbook](runbooks/monitoring.md) and
  [incident response runbook](runbooks/incident-response.md) — the alerts and the
  response.
- [ADR 0001](adr/0001-static-export-s3-cloudfront.md) — why the topology is what it is,
  and what it costs.
