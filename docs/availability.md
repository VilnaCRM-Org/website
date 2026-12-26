# Availability posture

What keeps the public website up, what can take it down, how long each failure is
allowed to last, and who owns each piece (issue #329). This is the posture the runbooks
act on; it records targets, not measurements. The one availability target is
[99.5 % a month](#availability-target).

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
  the cache classes), which files the `uptime-alert` issue. GitHub starts it much more rarely
  ([below](#availability-target)).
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

## Availability target

**`https://vilnacrm.com` is up 99.5 % of a calendar month** (S19.13; the owner may change it). That
allows about 3 hours and 36 minutes of downtime in a month of 30 days.

The figure comes from the [uptime page](https://uptime.vilnacrm.com) of the platform. It asks for
the site once a minute from outside the clusters:

```bash
curl -fsS https://uptime.vilnacrm.com/api/v1/endpoints/live-services_website/uptimes/30d
```

The answer is a share: `0.995` or more meets the target. On 2026-12-26 it was `0.9937`, **below the
target**.

**Read the number with care:**

- **It covers the last 30 days, not a calendar month.** Ask on the first day of a month, in UTC, and
  write the number down: the page keeps no older one.
- **The history is short.** Prod serves the site since 2026-12-23, and the page is as new. A few failed
  checks weigh much in so few days. The first number that counts is the one of January 2027.
- **It counts only checks that ran.** When the probe itself was down, the gap is not in the number.
- **It says that the page answers, not that it is right.** For wrong headers, a wrong 404 or
  `noindex` read the `uptime-alert` issues. `uptime-check.yml` files them; GitHub starts it only 1
  to 6 times a day instead of 48, and Cloudflare can refuse it with 403 while visitors get the
  site (issue #549). So the share of its green runs is no availability figure.

## Recovery targets

- **Detection, any failure — 30 minutes by plan.** The uptime page sees an outage within minutes, but
  sends no message. The check that files an issue ran only every few hours in December 2026. The
  canary sees a bad release sooner.
- **RTO, bad release — the time of one Service rollback.** The platform estimates 11 to 22 minutes.
  Nobody has measured it on prod yet.
- **RTO, outage of the platform — owned by `bootstrap-infrastructure`.** This repository can only
  detect it and file the issue.
- **RPO — zero.** The only state is the image, and it comes from `main`. Nothing is written at
  request time.

Two values of the old AWS site have changed as well. The old ones come from its Terraform files:

- **Answers while the origin is down (`stale-if-error`) — no window.** The old files set none either;
  the old site had a second bucket in `eu-west-1`, which answered on a 500 or 502. Now Cloudflare
  stores no page, so there is nothing to answer with. The window was planned for a CloudFront
  distribution, which was never built.
- **Old versions — no time limit set.** The old production bucket kept a replaced file for 365 days,
  the test bucket for 1 day. Now every release is an image in GHCR, and neither this repository nor
  `bootstrap-infrastructure` has a rule that deletes one.

The recovery targets are commitments about the procedure, not measured service levels. No target for
the response time is defined here, and the uptime check is the only signal that this repository itself
has. The gaps — no production error telemetry until a Sentry DSN is set, one place from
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

- [Releases and rollbacks](runbooks/release.md) and the
  [deployment runbook](deployment-runbook.md) — the procedures.
- [Monitoring runbook](runbooks/monitoring.md) and
  [incident response runbook](runbooks/incident-response.md) — the alerts and the
  response.
- [ADR 0020](adr/0020-static-server-behind-the-cluster-gateway.md) — why the topology is what it is,
  and what it costs.
