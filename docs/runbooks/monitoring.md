# Monitoring runbook

What watches the production website and the `main` branch, where each signal lands, and
— just as important — what is wired but currently inert (issue #336). Every claim below
was checked against the tree it ships in; when a section says a check "skips" or "sends
nothing", that is the current state, not a warning about a hypothetical one.

## Where alerts land

Every automated alert in this repository is a GitHub issue on a label. There is no pager,
no chat integration and no status page; watching the labels below **is** the on-call
surface. Subscribe to them, or to the repository's issues, to be told about anything.

- `uptime-alert` — filed by `uptime-check.yml`. Production is failing its synthetic
  check. Start with the [incident response runbook](incident-response.md).
- `ci-alert` — filed by `ci-health-alerts.yml`, `release-audit.yml` and
  `job-log-secrets-alert.yml`. A monitored post-merge workflow failed, `main` is red, a
  release anomaly was recorded, or a job-log secret scan of a privileged run did not
  pass. That last kind is titled after the scanned run and **nothing closes it
  automatically**: treat it as a live credential, rotate and revoke it, delete the run's
  logs, then close the issue by hand (see "Committed secrets" in `CLAUDE.md`).
- `release-audit` — the permanent ledger issue `release-audit.yml` appends to: one comment
  per release and per bot push. It is closed on purpose (#451) and still appended to, so
  look for it under **Closed**.
- `ci-canary` — `docker-build-canary.yml`. The nightly Docker build canary is red,
  usually because an Alpine package pin rotated.
- `e2e-flake` — `e2e-flake-census.yml`. Nightly census of e2e specs that pass only on a
  retry. Closed automatically by the next clean census, in which no repetition of any test
  failed; a census that did not measure the suite (no report, no test executed, or a run
  cut short) keeps it open and turns the run red.
- `dependency-cve` — `osv-scanner.yml`. Nightly census of the dependency CVE backlog.
- `ci-alert` issues for the nightly `load testing`, `memory leak testing` and `bats testing`
  workflows (`load-testing.yml`, `memory-leak-testing.yml`, `bats-testing.yml`), which no
  longer run on pull requests: a
  red nightly run files or refreshes the shared alert issue (`ci-health-alerts.yml`) and
  the next green run closes it. Mutation testing has no workflow and no tracker any more.
- `api-contract` — `openapi-drift.yml`. Breaking upstream OpenAPI or GraphQL drift
  against the pinned user-service contracts.
- `docs-release-hygiene` — `link-check.yml`. Weekly external link failures.
- `test-effectiveness` — `fuzz-testing.yml`. Nightly fuzz findings.

Only the first two labels concern production availability. The rest are engineering
hygiene: they never page anyone and never block a merge.

## Production availability

### The synthetic uptime check

[`.github/workflows/uptime-check.yml`](../../.github/workflows/uptime-check.yml) runs
every thirty minutes and on `workflow_dispatch`. It probes the origin named by the
`PRODUCTION_SITE_URL` repository variable when one is set, and otherwise the committed
canonical origin `https://vilnacrm.com` — the one
[`public/.well-known/security.txt`](../../public/.well-known/security.txt) publishes as
`Canonical`. The uptime check is live without any repository configuration; the variable is kept on
purpose, as an override. It is the only scheduled probe of production in this repository.

It is the external check that the platform plan asks for (FR-54), so it stays on GitHub and never
moves into the cluster it watches. `tests/bats/uptime_alert.bats` runs the workflow's own steps
against a failing site and proves that the alert is filed.

Two scripts run, and both always report:

- **Positive path** — [`scripts/ci/uptime-check.sh`](../../scripts/ci/uptime-check.sh).
  `GET /` and `GET /swagger` must each answer `200`, with a `content-type` of
  `text/html` (case-insensitive, every value if the header repeats) and a non-empty body
  that matches the path's marker: `__next` or `<title` for the homepage, `swagger` for
  `/swagger`, so a `/swagger` that gives the homepage document is caught. An error page of a
  layer in front of the site can also answer `200`, which is why the status alone is not
  trusted. `make smoke-prod` runs the same script by hand with a longer
  retry budget.
- **Negative path** —
  [`scripts/ci/smoke-response-shape.sh`](../../scripts/ci/smoke-response-shape.sh), the
  same script `make smoke-prod` runs. An unknown URI must produce the site's own `404`
  with a body and `text/html` — four production incidents were on that path (#226, #229, #235,
  #249). It must be our branded page, carry the six security headers by name, and `/` and one
  hashed asset must have the `cache-control` of their class. `/` must not say `noindex` or `none`,
  neither in `X-Robots-Tag` nor in its robots meta tag. Each of these fails the run and files the
  incident (`--require-branded --strict --expect-indexable`), and so does a part that could not be
  checked. The page and the asset are asked again as a pair, because during a canary they can come
  from two releases.

#### How our checks name themselves

All our own requests to the public site send `User-Agent: vilna-website-check`. The name has one
home, [`scripts/ci/site-probe.sh`](../../scripts/ci/site-probe.sh), and these scripts use it:
`uptime-check.sh`, `smoke-response-shape.sh`, `check-served-assets.sh`, `drill-check-page.sh`,
`check-edge-protection.sh`, `check-deployed-content.mjs` and `serving-release.sh`, with which
`publish.yml` asks prod for its release. The [suites on a deployed
site](../serving.md#the-suites-on-a-deployed-site) use it too. Playwright and Memlab run a real
Chrome and add the name at the end of its own user agent, so a rule must look for the name as a
part of the value, not for the whole value.

The name lets a reader of the access log, or a rule of the bot protection, tell our check from a
stranger. Anyone can send the same name, so it proves nothing and must never open anything that is
closed to the public. Never let a check imitate a browser, and never switch the bot protection off to
make a check green.

When a probe gets an unexpected status, the log also says who answered:

```text
  answered by: cf-mitigated: challenge, server: cloudflare, cf-ray: 9b2f00c1d2e3f4a5-IAD
```

- `cf-mitigated: challenge`: Cloudflare challenged the request, and it never reached our server.
  Look up the `cf-ray` value in the Cloudflare security events to find the rule.
- `cf-mitigated: <none>` with a `cf-ray`: the answer passed through Cloudflare, but it is not a
  challenge. A Cloudflare rule that blocks, or our own server, gave it. The `cf-ray` value tells
  which.
- All three `<none>`: no answer came, or it did not come through Cloudflare.

**Open since 2026-12-23 (issue #549):** on GitHub's runners every request of the check got `403`
(run 51420519213), while the same pages answered `200` elsewhere. The requests then carried curl's
default name. Cloudflare's bot protection is the likely cause, but this is **not proven**, and so it
is not known yet whether the new name helps. The next failing run prints the headers above. The next
green scheduled run closes the issue by itself.

#### Retries and the incident issue

Each script retries four times, fifteen seconds apart, so one dropped connection is not
an outage and a real outage is not hidden until the next run. On any failure the workflow
files **one** issue titled `Uptime: the production site is failing its synthetic check`
on the `uptime-alert` label, or comments on it if it is already open, and marks the run
red. The next fully green run comments `Recovered` and closes it. Dedup is by exact title
over the open issues on that label, so a renamed issue never absorbs a new outage.

The check is keyed on the probe outcomes, not on the run failing: a broken checkout or a
`gh` outage leaves the run red in the Actions tab without filing a false incident. So a
red `uptime check` run with no open `uptime-alert` issue means the workflow itself is
broken, not the site.

Run it by hand at any time from the Actions tab (`uptime check` → _Run workflow_), or
locally:

```bash
UPTIME_ATTEMPTS=1 ./scripts/ci/uptime-check.sh https://vilnacrm.com
SMOKE_ATTEMPTS=1 ./scripts/ci/smoke-response-shape.sh https://vilnacrm.com \
  --require-branded --strict --expect-indexable
```

### After a release

Nothing in this repository checks prod right after a release; the uptime check follows within 30
minutes. During the canary the cluster compares the new release with the old one and stops it when it
is worse ([Rollout](../helm-chart.md#rollout)). `make smoke-prod SITE_URL=…` is the check by hand
([deployment runbook](../deployment-runbook.md#smoke-test)).

### The alarms of the old AWS site

What each alarm of the old delivery path became. **"Platform"** is `bootstrap-infrastructure`. Its
alert rules count in the cluster and are evaluated, but
[nobody gets a message from them yet][who-sees]. "Open" is the story that would bring the alert back.

- `cloudfront-5xx-errors-alarm`: platform, `ErrorBudgetBurnFast` and `ErrorBudgetBurnSlow`.
- `cloudfront-origin-latency-alarm`: only the canary looks at the response time. Open: S36.11.
- `cloudfront-requests-flood-alarm` and `cloudfront-requests-anomaly-detection`: none. Open: S36.11.
- `wafv2-country-blocked-requests`: none, because no country is blocked. Open: S36.8, S36.11.
- `wafv2-high-rate-blocked-requests`, `wafv2-scanning-alarm`, `wafv2-bots-alarm` and
  `wafv2-blocked-requests-anomaly-detection`: none. Cloudflare blocks by its own rules, and nothing
  tells us about it. Open: S36.7, S36.8, S36.11.
- `heartbeat-canary-2xx`: `uptime-check.yml` with the issue `uptime-alert`.
- The S3 notices of a deleted object or a changed access list, and `s3-objects-anomaly-detection`:
  not needed. The files are inside a signed image, and nobody can change them in place.
- `s3-requests-anomaly-detection` and `s3-4xx-errors-anomaly-detection`: none, because there is no
  bucket. Open for the traffic of the site: S36.11.
- `cloudfront-staging-5xx-errors-alarm` and `cloudfront-staging-origin-latency-alarm`: gone with the
  staging site. The canary of each release checks both.
- The `lambda-s3-*` and `lambda-reports-*` alarms: gone with the functions. A failed publish files a
  `ci-alert` issue.

[who-sees]: https://github.com/VilnaCRM-Org/bootstrap-infrastructure/blob/main/docs/observability.md#who-sees-an-alert

## CI health and the release ledger

### `ci-health-alerts.yml`

Listens through `workflow_run` to the release, CodeQL, secrets-scan, dev-container and
`publish` workflows, files or refreshes a `ci-alert` issue when one of them fails on `main`,
closes it on recovery, and sweeps `main` daily at 06:00 UTC for a red default branch.
`make lint-prod-guardrails` fails a pull request if a privileged workflow runs on a
non-pull-request trigger without being listed there.

Until issue #325 it had never delivered: the workflow had no checkout step and set no
`GH_REPO`, so every `gh issue list` in it failed with
`failed to run git: fatal: not a git repository` (93 of its last 100 runs red, no
`ci-alert` ever filed), and the release lane had been red on every push since 2026-08-27
with nobody told. The alert logic now lives in `scripts/ci/ci-health-alert.sh`, which
exports `GH_REPO` once and is also set at job level in the workflow; the script is
checked out sparsely with `persist-credentials: false`. `tests/bats/ci_health_alerts.bats`
drives every path against a stubbed `gh` — filing, refreshing by exact title, the
stale-success guard, the red-main sweep, the digest — and `security_workflows.bats` reads
the job-level env back with js-yaml, so the repository context cannot silently drop out
again. A `workflow_dispatch` trigger with a `dry_run` input (default `true`) exercises the
real API path from any branch without writing anything; set `dry_run=false` only to file
a real alert on purpose.

### `release-audit.yml`

Records every published release and every push to `main`, including the autorelease
bot's, as one comment each on the permanent `Release and bot-push audit log` issue
(label `release-audit`, #451 — closed on purpose and still appended to), and escalates
anomalies — a deleted release, an unexpected bot, a force-push — onto `ci-alert`. Read
[what the ledger cannot prove](../release-audit.md#what-the-ledger-cannot-prove) before
treating a record as evidence.

## Application telemetry — wired, currently sending nothing

The browser bundle carries the instrumentation; by default, no container sets the
`RUNTIME_*` values it would need to send anything.

Since S19.1 ([`docs/runtime-config.md`](../runtime-config.md)) the Sentry DSN/sample-rate,
the GA measurement id, and the Sentry trace-propagation targets are **runtime config**,
not build-time `NEXT_PUBLIC_*` variables baked into the static export — they are read once
at module load via `readRuntimeConfig()` (`src/config/runtime/source.ts`) from the single
inline data block `scripts/render-runtime-config.mjs` rewrites from `RUNTIME_*` when a
container starts, so the same built image serves every environment.

- **Sentry.** [`pages/_app.tsx`](../../pages/_app.tsx) calls `Sentry.init` from
  `@sentry/react` with `dsn: runtimeConfig.sentryDsn` (default `''`),
  `enabled: Boolean(runtimeConfig.sentryDsn)` so an empty DSN switches the SDK off
  explicitly rather than by the SDK's implicit no-DSN behaviour, `sendDefaultPii: false`,
  session replay pinned to mask all inputs, text and media, trace propagation only to the
  configured API origins (`runtimeConfig.tracePropagationTargets`), `release`/`environment`
  sourced from [`src/config/app-version.ts`](../../src/config/app-version.ts) (the
  `package.json` version and `isProductionBuild()`), and sampling of
  `replaysSessionSampleRate: 0.1` and `replaysOnErrorSampleRate: 1.0`. `tracesSampleRate`
  comes from `RUNTIME_SENTRY_TRACES_SAMPLE_RATE`, a number from 0 to 1 validated by
  `validateRuntimeConfig` (`src/config/runtime/schema.ts`) when the container starts (a
  value outside that range, or not a number, fails that init step, naming the field).
  Leaving it unset selects the default in
  [`src/lib/telemetry/traces-sample-rate.ts`](../../src/lib/telemetry/traces-sample-rate.ts):
  **`0.1` in a production build**, `1.0` in development. To change the production rate, set
  `RUNTIME_SENTRY_TRACES_SAMPLE_RATE` in the container's environment and restart it; `0`
  switches tracing off. Errors are never sampled.
  No container sets `RUNTIME_SENTRY_DSN` today. The `production` Dockerfile stage's own
  `CMD` always runs the init step that rewrites the document (issue #571 item 1,
  unconditionally since pass 17, `docs/runtime-config.md`), since the render step
  validates and writes every `RUNTIME_*` field in a single pass — but
  `RUNTIME_GRAPHQL_API_URL` (the schema's one required field) is the only one of the five
  that now has a checked-in default (the real production GraphQL endpoint, when unset or
  empty); `RUNTIME_SENTRY_DSN` has none, so it still renders as the empty string unless an
  operator sets it explicitly. Nothing in this repository's CI or deploy tooling sets
  `RUNTIME_SENTRY_DSN` on a deployed container yet, and the Kubernetes init-container +
  `emptyDir` wiring (S19.3/S7.8) remains a separate, deferred concern — so in practice the
  rendered document still carries an empty `sentryDsn` everywhere today (it is no longer
  `NEUTRAL_RUNTIME_CONFIG`'s placeholder once a container actually runs the `CMD`, since
  that now always renders, but the rendered `sentryDsn` field is itself empty by default),
  and the SDK builds with `enabled: false` and sends nothing.
  Handled errors — the sign-up path, a caught Apollo GraphQL/network error
  (`src/features/landing/api/graphql/apollo.ts`'s `ErrorLink`, which
  only reports and never retries) and an uncaught render crash — carry the same static
  `feature`/`action` tag shape, plus a `route` tag holding the pathname of the page the
  visitor was on (never its query string or fragment), which the `beforeSend` scrubber
  derives from the scrubbed request URL. The sign-up path and the Apollo `ErrorLink` report through
  the single sink [`src/lib/telemetry/report-error.ts`](../../src/lib/telemetry/report-error.ts).
  A render crash inside a page is caught by the `Sentry.ErrorBoundary` wrapped around
  `<Component />` (not around the header or footer, so both stay usable): the boundary
  captures the event itself, so `pages/_app.tsx` tags that single capture via
  `beforeCapture` (`{ feature: 'app', action: 'render-crash' }`) instead of adding a second
  `captureException` call, and shows
  [`src/components/error-fallback`](../../src/components/error-fallback), a localized,
  `role="alert"` apology with a retry control and a link home. A successful retry moves
  keyboard focus to the `#skip-target` anchor at the start of the page content, since the
  focused retry button unmounts. The boundary works whether or not the SDK is enabled. See
  [ADR 0009](../adr/0009-consolidated-error-boundary-and-observability.md) for the design
  this consolidates.
  Every event and breadcrumb passes through the `beforeSend` / `beforeBreadcrumb`
  scrubbers in [`src/lib/telemetry/`](../../src/lib/telemetry/) before it leaves the
  browser: request bodies, cookies and GraphQL variables are dropped; the query string
  is stripped from the request URL, from `fetch`/`xhr` and navigation breadcrumb URLs
  and from absolute URLs inside `extra`/`contexts`; network breadcrumbs keep only
  method, status and URL, and console breadcrumbs drop their raw arguments; and
  email-shaped text is replaced with `[email]` while the rest of each message is kept.
- **Core Web Vitals.** `reportWebVitals` in `pages/_app.tsx` delegates to
  [`src/lib/web-vitals/report-web-vitals.ts`](../../src/lib/web-vitals/report-web-vitals.ts),
  which forwards only field vitals (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`), only in a
  production build, at a 10% sample, as `name`/`id`/`value` to GA4 and
  `Sentry.setMeasurement`. It runs in production today and reaches nobody, for the two
  reasons above and below.
- **Google Analytics.** `<GoogleAnalytics>` renders only when
  `runtimeConfig.analyticsId` (from `RUNTIME_ANALYTICS_ID`) is non-empty; no container sets
  it today.
- **Console.** `compiler.removeConsole` in [`next.config.js`](../../next.config.js) strips
  `console.log`/`debug` from the production bundle but keeps `console.error` and
  `console.warn`, so the browser console is still a diagnostic channel on a live page.

What unblocks each: a maintainer sets `RUNTIME_SENTRY_DSN` and `RUNTIME_ANALYTICS_ID` in
the deployed container's environment at start time — the `production` Dockerfile image's
`CMD` already runs the render step itself unconditionally (issue #571 item 1, always
since pass 17), so neither one needs `RUNTIME_GRAPHQL_API_URL` to be set deliberately any
more: that variable now defaults to the real production GraphQL endpoint on its own when
left unset, which is exactly what let the render step start running unconditionally
(`docs/runtime-config.md`'s "Pass 17" section). What is still missing is any CI or deploy
tooling in this repository that actually sets `RUNTIME_SENTRY_DSN` / `RUNTIME_ANALYTICS_ID`
on a deployed container, and the Kubernetes init-container + `emptyDir` wiring a future
orchestrated deployment would use (S19.3/S7.8) remains deferred. Both `RUNTIME_SENTRY_DSN`
and `RUNTIME_ANALYTICS_ID` are public client-side keys; unlike the old `NEXT_PUBLIC_*`
shape, they are never baked into the static export, and no **non-empty** value for either
is committed to an `.env*` file — `.env` and `.env.example` declare both empty —
`RUNTIME_GRAPHQL_API_URL` is the one exception, now checked into `.env.production` as its
production default for exactly the reason above — see
[`docs/runtime-config.md`](../runtime-config.md).
`make lint-runtime-config`
scans a built `out/` for the current build environment's VALUE of each of the six migrated
`NEXT_PUBLIC_*` names (skipping any left unset, the normal case now that nothing sets
them), so it catches a value actually left in the bundle — not, by itself, an
application-code read of `process.env.NEXT_PUBLIC_*` that a build leaving the variable
unset would give it nothing to find. It only checks a variable's VALUE when that value is
shaped like a URL/host or is at least 8 characters long; a short scalar such as
`NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=0.1` is below that floor and is not detectable by
this gate (`docs/runtime-config.md`, T19.1.6).

## Known gaps

- **The uptime page sends no message.** <https://uptime.vilnacrm.com> belongs to the platform. It asks
  the site once a minute, but it holds no text about an incident. The `uptime-alert` issue is the only
  record.
- **One vantage point.** The uptime check of this repository runs on a GitHub-hosted runner. A
  regional CDN fault it cannot see, a GitHub Actions outage, or a delayed schedule (GitHub does
  not guarantee cron timing under load) each read as silence rather than as an alert.
- **The schedule is not kept.** It asks for a run every 30 minutes; in December 2026 GitHub started
  1 to 6 a day ([what that means for the target](../availability.md#availability-target)). And no
  check of prod starts from here right after a release: run `make smoke-prod` by hand.
- **The values of the security headers are not checked on the public site.** The uptime check reads
  their names on the 404. The values are compared on the built image before a release
  (`make lint-headers-live`), and by hand on the public site with
  [the security-headers guide](../security-headers.md#verifying-by-hand).
- **No production error telemetry** until the Sentry DSN is committed. The error
  boundary, the Apollo `ErrorLink` and the PII scrubbers are wired and tested, but they
  report nowhere without it.
- **CI health alerting is only as good as the run that fires it.** `ci-health-alerts.yml`
  files on a failed `workflow_run` and on the daily red-main sweep; a workflow that is
  cancelled, skipped, or never listed there fails silently. `make lint-prod-guardrails`
  guards the list, not the outcome.
- **Old build or new build?** A probe cannot tell whether the document it received is the
  one the last deploy published; the ledger records what was pushed, not what is served.
