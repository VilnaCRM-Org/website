# Deployment and rollback runbook

How a change reaches `https://vilnacrm.com`, how to check the site, and how to go back.

## How a production deploy works

1. **Publish.** A push to `main` starts `publish.yml`. It runs the quality gate, builds the image,
   signs it and tests the published image ([`serving.md`](serving.md#publish-and-promote)).
2. **Release.** The org App opens a pull request that changes only `deploy/chart/release.yaml`. When
   it is merged, test (`https://vilnacrmtest.com`) gets the release.
3. **Promotion.** `promote.yml` in `bootstrap-infrastructure` takes the release to prod, after it
   was healthy in test. Prod starts with a small share of the requests and stops a bad release by
   its metrics ([`helm-chart.md`](helm-chart.md#rollout)).

Steps 2 and 3 belong to `bootstrap-infrastructure`. This repository has no credentials for the
clusters. The very first serve has its own page, [First serve](runbooks/first-serve.md).

To see which commit the site runs, read `https://vilnacrm.com/version.json`.

## Smoke test

`make smoke-prod SITE_URL=https://vilnacrm.com` checks the public site by hand (issues #329, #331).
It always reports all its parts, so one red line never hides another. Nothing in it changes the
site.

- **An unknown path**, through
  `scripts/ci/smoke-response-shape.sh --require-branded --strict --expect-indexable` (issue #363).
  It fails unless:
  - the status is `404`, not `500` (#226, #229), the body is not empty (#249) and `content-type` is
    `text/html` (without it Safari _downloads_ the page, #235);
  - the page is ours: it contains `Page not found - VilnaCRM`, part of the title of
    `config/serving/404.html` (`SMOKE_404_MARKER` overrides the text);
  - all six security headers are there, by name;
  - `/` and one hashed asset that it names have the `cache-control` of their
    [class](cdn-cache-strategy.md);
  - `/` does not ask the search engines to leave it out (`noindex` or `none`).
- **`/` and `/swagger`**, through `scripts/ci/uptime-check.sh`. Each must answer `200` with
  `text/html` and a body that has the marker of the page: `__next` or `<title` for the home page,
  `swagger` for `/swagger`.

A part that could not be checked counts as failed under `--strict`. The **values** of the headers
are not compared here: `make lint-headers-live` does that before a release, and the commands in [the
security-headers guide](security-headers.md#verifying-by-hand) do it on the public site.

Each check repeats, because a rollout may still be running: 24 times for `/` and `/swagger`
(`SMOKE_PROD_ATTEMPTS`, `SMOKE_PROD_DELAY`) and 12 times for the rest (`SMOKE_ATTEMPTS`,
`SMOKE_DELAY`), 15 seconds apart.

The scheduled uptime check runs the same two scripts with the same flags every 30 minutes, and files
an incident issue when one fails. `make check-served-assets` is the wider check: every page and
every file that the pages name ([First serve](runbooks/first-serve.md#check-the-pages-and-files)).

### Diagnosing a red negative-path probe

One line names every gap of one answer, so read all of it. When the status is wrong, the line
`answered by:` below it tells whether Cloudflare or the server answered
([monitoring](runbooks/monitoring.md#how-our-checks-name-themselves)).

- `expected 404, got 200`: something answers unknown paths. Look for a changed route at the gateway
  or in Cloudflare. The server itself cannot do this, because the file is not in its image.
- `expected 404, got 403` with `cf-mitigated: challenge`: the bot protection of Cloudflare stopped
  the check. The site may be well.
- `expected 404, got 5xx`: the gateway or Cloudflare reached no healthy pod.
- `expected a non-empty 404 page` or `content-type: expected text/html`: the answer is not the one
  of our server. `make lint-headers-live` proves both on every pull request.
- `expected the branded 404`: a correct 404, but not our page. The gateway answers in place of the
  website, for example because the route is gone, or the holding page is back.
- A missing security header: compare `deploy/chart/values.yaml` with `config/security-headers.json`,
  and look for a Cloudflare rule that removes it.
- A missing `cache-control` directive: a Cloudflare rule or setting changed it, or the image has
  another configuration. Compare with a request to test.

A red line for `/` or `/swagger` means the same as in the uptime check. `expected a match for` means
that the path answered with a page that is not its own. The marker of the home page is loose, so a
parked page with a `<title>` passes it.

Repeat a failure once, without the waiting:
`SMOKE_PROD_ATTEMPTS=1 SMOKE_ATTEMPTS=1 make smoke-prod SITE_URL=https://vilnacrm.com`.

## Rollback procedure

**During its canary** a bad release is stopped by the cluster, and the old one serves again. Nobody
has to act.

**After its canary**, use the rollback of the platform. It is the quick way, and it needs no build:

1. Start the workflow **Service rollback** in `bootstrap-infrastructure`, on `main`. Without a tag
   it takes the release before the current one. Only the people on its list may start it.
2. A newer release is still promoted afterwards. If it must not be, open an issue with the label
   `hold-prod` in this repository first.
3. Run `make smoke-prod` and `make check-served-assets`, and compare `/version.json`.

[Releases and rollbacks](runbooks/release.md#roll-back) has all steps and the expected time.

**Then repair `main`.** Revert the bad commit in a pull request, so that the next release does not
bring it back. Never edit `deploy/chart/release.yaml` by hand; a check refuses it.

To find the last good release, list the releases of this repository, newest first:

```bash
git log --format='%h %cs %s' -- deploy/chart/release.yaml
```

`make rollback-info` does not help here. It reads the deployments that GitHub recorded for the old
delivery path, which ended on 2026-12-11.

Test has no rollback: revert on `main` and release again. A rollback of prod has not been exercised
yet. Record the first one here with date, trigger, commits and time to recovery (#329). The recovery
targets are in [`availability.md`](availability.md).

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
is served at `/version.json` (`config/serving-policy.json` lists it for that reason).
`builtAt` is read from the wall clock at build time — deliberately, since this site has a live
incident class where production keeps serving a months-old build, and knowing when a bundle was
built is diagnostic information the commit alone does not give. That also makes two builds of the
same commit produce different `version.json` bytes, so the build is provenance-tracked, not
byte-reproducible. Separately,
[`.github/workflows/release-provenance.yml`](../.github/workflows/release-provenance.yml) rebuilds
`out/` on every push to `main` and attests it with `actions/attest-build-provenance`:

```bash
gh attestation verify website-out-<sha>.tar.gz --owner VilnaCRM-Org --repo website
```

This proves GitHub Actions built that specific archive from that commit — **not** that the build is
byte-reproducible, and **not** that it is what `vilnacrm.com` serves. Production runs the image of
`publish.yml`, which has its own signature and provenance
([`serving.md`](serving.md#publish-and-promote)).
[ADR 0010](adr/0010-build-and-release-provenance.md) has the scope of the archive.

## Manual verification

To check production by hand at any time:

```bash
curl -fsSI https://vilnacrm.com/ | head -n 1
curl -fsS https://vilnacrm.com/swagger | grep -i swagger
curl -fsSI https://vilnacrm.com/ | grep -Ei 'frame-options|frame-ancestors'

# The RFC 9116 policy must be published, and a path outside the allow-list
# must give the 404 of the site.
curl -fsS https://vilnacrm.com/.well-known/security.txt | head -n 3
curl -s -o /dev/null -w '%{http_code}\n' https://vilnacrm.com/secret.json

# Ties the live site to the commit and version that built it.
curl -fsS https://vilnacrm.com/version.json
```
