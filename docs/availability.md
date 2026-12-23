# Availability posture

What keeps the public website up, what can take it down, how long each failure is
allowed to last, and who owns each piece (issue #329). This is the posture the runbooks
act on; it records targets, not measurements — the site has no traffic-derived SLO yet,
and the detection window below is the honest ceiling on every recovery time.

## Topology

The site is a static export inside an image
([ADR 0020](adr/0020-static-server-behind-the-cluster-gateway.md)):

```text
push to main ──▶ publish.yml ──▶ GHCR ──▶ release PR ──▶ test cluster ──▶ promotion ──▶ prod cluster
                 checks, image,           (platform)                       (platform)
                 signature

viewer ──▶ Cloudflare ──▶ cluster gateway ──▶ static-web-server (prod: 2 pods)
```

- **Cloudflare** ends TLS for visitors, protects against bots and keeps files as long as their
  `cache-control` allows ([`cdn-cache-strategy.md`](cdn-cache-strategy.md)). It does not hold a full
  copy of the site: a page must be asked for again each time.
- **The cluster gateway** routes the two hosts, adds the security headers and splits the requests
  while a release rolls out ([`helm-chart.md`](helm-chart.md)).
- **The server** answers from the files of its image. It has no database, no session and no disk
  that it writes to, so every pod is equal and replaceable.
- **The sign-up form** is the one dynamic dependency: the browser sends it to the GraphQL API of the
  user service. The address comes from the runtime settings that the chart mounts
  ([`runtime-config.md`](runtime-config.md)). The pages work without that API.

### What lives outside this repository

- The clusters, the gateway, the Cloudflare zones, the release pull request, the promotion and the
  rollback: `VilnaCRM-Org/bootstrap-infrastructure`.
- The chart library `vilna-service`, also there. This repository holds only the values.
- The `main` ruleset and the repository variables are settings of the repository.

## Failure modes

Because nothing computes at request time, an outage is one of exactly three things,
plus two adjacent faults that look like one. Each entry names the check that sees it and
the runbook that handles it.

**The site does not answer** — Cloudflare, DNS, a certificate, the gateway, the cluster, or no
healthy pod.

- Detected by `uptime-check.yml` every 30 minutes (`/`, `/swagger`, the 404 with its headers, and
  the cache classes), which files the `uptime-alert` issue.
- Recovered in `bootstrap-infrastructure`; nothing in this repository can restore it.

**The release is wrong** — a page, a route or a header is broken.

- Detected before the release by the checks on the built image, and during the canary by the error
  rate, the response time and restarts. Afterwards by the uptime check for what it asks, and by
  people for the rest.
- Recovered by the [rollback procedure](deployment-runbook.md#rollback-procedure).

**The release that should have replaced it did not happen.**

- A failed `publish.yml` files a `ci-alert` issue (`ci-health-alerts.yml`). The release pull request
  and the promotion are watched in `bootstrap-infrastructure`.
- `https://vilnacrm.com/version.json` shows the commit that runs, `deploy/chart/release.yaml` the
  last release.

**The sign-up mutation fails.**

- Not monitored here: the form shows its generic error and reports to Sentry once a DSN
  is set.
- Owned by the user-service; the landing stays up without it.

A configuration that the server cannot read stops it at the start. The new pod then never becomes
ready, and the old ones go on serving.

## Recovery targets

- **Detection, any failure — at most 30 minutes** by the uptime check, sooner when the canary sees
  it.
- **RTO, bad release — the time of one Service rollback.** The platform estimates 11 to 22 minutes.
  Nobody has measured it on prod yet.
- **RTO, outage of the platform — owned by `bootstrap-infrastructure`.** This repository can only
  detect it and file the issue.
- **RPO — zero.** The only state is the image, and it comes from `main`. Nothing is written at
  request time.

The targets are commitments about the procedure, not measured service levels: no
error-rate or latency SLO is defined here, and the uptime check is the only signal that this
repository has. The gaps — no production error telemetry until a Sentry DSN is set, one place from
which the check runs — are in the [monitoring runbook](runbooks/monitoring.md#known-gaps).

## Redundancy

- **Serving:** prod runs two pods, and a release never drops below that number. There is no second
  cluster to switch to. Cloudflare may still answer for files that it holds, such as scripts, but
  not for the pages.
- **Rebuild:** every published image stays in the registry under its digest, so an earlier release
  needs no new build.
- **Release path:** there is one. When it is broken, no new release goes out, and what serves goes
  on serving. That is why "the release did not happen" is a failure mode of its own.

## Related

- [Deployment and rollback runbook](deployment-runbook.md) — the procedures.
- [Monitoring runbook](runbooks/monitoring.md) and
  [incident response runbook](runbooks/incident-response.md) — the alerts and the
  response.
- [ADR 0020](adr/0020-static-server-behind-the-cluster-gateway.md) — why the topology is what it is,
  and what it costs.
